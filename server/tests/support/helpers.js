import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import PDFDocument from 'pdfkit';
import { openDatabase } from '../../db/index.js';
import { createApp } from '../../app.js';

/**
 * Démarre une API isolée : base SQLite en mémoire + dossier uploads temporaire.
 * `autoFormat` est désactivé par défaut pour que les tests existants ne déclenchent
 * aucune mise en forme IA implicite ; les tests dédiés passent `{ autoFormat: true }`.
 */
export async function startTestServer(options = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyai-test-'));
  const uploadsDir = path.join(tempDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = openDatabase(':memory:');
  const app = createApp({
    db,
    uploadsDir,
    autoFormat: options.autoFormat === true,
    auth: options.auth === undefined ? false : options.auth,
    distDir: options.distDir,
    serveFrontend: options.serveFrontend,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    db,
    uploadsDir,
    tempDir,
    app,
    server,
    baseUrl,
    async stop() {
      server.closeIdleConnections?.();
      await new Promise((resolve) => server.close(resolve));
      try {
        db.close();
      } catch {
        // déjà fermée
      }
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

/**
 * Appelle l'API et renvoie { status, data, text, headers }.
 * `json` envoie un corps JSON ; `rawBody` envoie une chaîne telle quelle.
 */
export async function api(ctx, method, pathname, { json, rawBody, headers = {}, form } = {}) {
  const init = { method, headers: { ...headers } };
  if (form) {
    init.body = form;
  } else if (json !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(json);
  } else if (rawBody !== undefined) {
    init.body = rawBody;
  }
  const response = await fetch(`${ctx.baseUrl}${pathname}`, init);
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { status: response.status, data, text, headers: response.headers };
}

/** Construit un FormData pour l'import d'une ressource. */
export function resourceForm(fields = {}, file = null) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (file) {
    form.append('file', new Blob([file.buffer], { type: file.type ?? 'application/octet-stream' }), file.filename);
  }
  return form;
}

/** Génère un vrai PDF (texte sélectionnable) avec pdfkit. */
export function buildPdf(text) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    if (text) doc.fontSize(12).text(text);
    doc.end();
  });
}

/** Crée une matière + un chapitre et renvoie leurs identifiants. */
export async function createLibraryFixture(ctx, { subject = 'Mathématiques', chapter = 'Suites' } = {}) {
  const subjectRes = await api(ctx, 'POST', '/api/subjects', { json: { name: subject } });
  if (subjectRes.status !== 201) throw new Error(`Création matière échouée : ${subjectRes.text}`);
  const chapterRes = await api(ctx, 'POST', '/api/chapters', {
    json: { subjectId: subjectRes.data.id, title: chapter },
  });
  if (chapterRes.status !== 201) throw new Error(`Création chapitre échouée : ${chapterRes.text}`);
  return { subjectId: subjectRes.data.id, chapterId: chapterRes.data.id };
}

/** Crée une ressource texte collée dans un chapitre et renvoie son détail. */
export async function createPasteResource(ctx, chapterId, { title, type = 'course', content }) {
  const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { title, type, content },
  });
  if (res.status !== 201) throw new Error(`Création ressource échouée : ${res.text}`);
  return res.data;
}

/** PNG 1x1 valide (base64) pour tester les uploads d'images. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
