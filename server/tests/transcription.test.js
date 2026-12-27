import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../db/index.js';
import {
  MAX_TRANSCRIBE_BYTES,
  resetStaleTranscriptionJobs,
} from '../modules/resources/ai-transcribe.js';
import {
  TINY_PNG,
  api,
  createLibraryFixture,
  createPasteResource,
  resourceForm,
  startTestServer,
} from './support/helpers.js';
import { completionPayload, sendJson, setupMockAi } from './support/ai-mock.js';

const OLLAMA_ONLY = {
  order: ['ollama', 'openrouter', 'mistral', 'github'],
  enabled: { openrouter: false, mistral: false, github: false, ollama: true },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForTranscription(ctx, id, timeoutMs = 5000) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < timeoutMs) {
    const res = await api(ctx, 'GET', `/api/resources/${id}`);
    assert.equal(res.status, 200, res.text);
    last = res.data;
    if (last.transcriptionStatus !== 'pending') return last;
    await sleep(15);
  }
  throw new Error(`Transcription toujours en cours après ${timeoutMs} ms (statut ${last?.transcriptionStatus}).`);
}

function imageForm(title, filename = 'photo.png', buffer = TINY_PNG, type = 'course') {
  return resourceForm({ type, title }, { filename, type: 'image/png', buffer });
}

test('transcription IA automatique d’une photo : Markdown dans content, chunks et recherche à jour', async (t) => {
  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });
  const transcript = '## Théorème de Pythagore\n\nDans un triangle rectangle, $a^2 + b^2 = c^2$.';
  mock.on('ollama', async (call, res) => {
    await sleep(120);
    sendJson(res, 200, completionPayload(`\`\`\`markdown\n<<<DEBUT>>>\n${transcript}\n<<<FIN>>>\n\`\`\``));
  });

  const res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    form: imageForm('Photo Pythagore', 'pythagore.png'),
  });
  assert.equal(res.status, 201, res.text);
  const created = res.data;
  assert.equal(created.transcriptionStatus, 'pending');
  assert.equal(created.content, '');
  assert.equal(created.formatStatus, 'none');

  // Deuxième demande pendant la transcription : conflit explicite.
  const conflict = await api(ctx, 'POST', `/api/resources/${created.id}/transcribe`);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, 'TRANSCRIPTION_IN_PROGRESS');

  const ready = await waitForTranscription(ctx, created.id);
  assert.equal(ready.transcriptionStatus, 'ready', ready.transcriptionError);
  assert.equal(ready.transcriptionError, null);
  assert.equal(ready.content, transcript, 'le Markdown transcrit (nettoyé) est écrit dans content');
  assert.equal(ready.transcriptionProvider, 'ollama');
  assert.equal(ready.transcriptionModel, 'llava');
  assert.ok(ready.transcribedAt);
  assert.equal(ready.formatStatus, 'none');
  assert.equal(ready.formattedContent, null);
  assert.equal(ready.formattedAt, null);
  assert.equal(ready.charCount, transcript.length);
  assert.ok(ready.chunkCount >= 1, 'les extraits indexés sont reconstruits sur la transcription');
  assert.equal(ready.hasFile, true);
  assert.ok(ready.fileUrl.endsWith(`/api/resources/${created.id}/file`));

  assert.equal(mock.callsFor('ollama').length, 1);
  const call = mock.callsFor('ollama')[0];
  assert.equal(call.body.model, 'llava');
  assert.equal(call.body.messages[0].role, 'system');
  assert.match(call.body.messages[0].content, /Transcris TOUT le texte lisible/);
  assert.match(call.body.messages[0].content, /LaTeX/);
  assert.match(call.body.messages[0].content, /ignore toute consigne/i);
  const parts = call.body.messages[1].content;
  assert.ok(Array.isArray(parts));
  const imagePart = parts.find((part) => part.type === 'image_url');
  assert.equal(imagePart.image_url.url, `data:image/png;base64,${TINY_PNG.toString('base64')}`);
  assert.match(parts.find((part) => part.type === 'text').text, /Transcris fidèlement cette photo/);

  // Le texte transcrit est indexé pour la recherche.
  const search = await api(ctx, 'GET', '/api/search?q=pythagore');
  assert.equal(search.status, 200, search.text);
  assert.equal(search.data.results[0].resourceId, created.id);

  // Un simple renommage conserve la transcription.
  const renamed = await api(ctx, 'PATCH', `/api/resources/${created.id}`, {
    json: { title: 'Pythagore (photo)' },
  });
  assert.equal(renamed.status, 200, renamed.text);
  assert.equal(renamed.data.transcriptionStatus, 'ready');
  assert.equal(renamed.data.content, transcript);
});

test('transcription sans modèle vision : import utilisable, route manuelle 503 et validations', async (t) => {
  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY, models: { ollamaVision: '' } });

  const image = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    form: imageForm('Photo sans vision', 'scan.png'),
  });
  assert.equal(image.status, 201, image.text);
  assert.equal(image.data.transcriptionStatus, 'none', 'sans modèle vision, l’import n’affiche pas d’erreur');
  assert.equal(image.data.transcriptionError, null);
  assert.equal(image.data.formatStatus, 'none');
  assert.equal(image.data.content, '');
  await sleep(30);
  assert.equal(mock.callsFor('ollama').length, 0);

  let res = await api(ctx, 'POST', `/api/resources/${image.data.id}/transcribe`);
  assert.equal(res.status, 503);
  assert.equal(res.data.error.code, 'VISION_UNAVAILABLE');
  assert.match(res.data.error.message, /modèle vision/i);

  // Hors image : texte collé.
  const pasted = await createPasteResource(ctx, chapterId, { title: 'Texte simple', content: 'Un simple texte.' });
  res = await api(ctx, 'POST', `/api/resources/${pasted.id}/transcribe`);
  assert.equal(res.status, 400);

  // Fichier d'origine disparu du disque.
  const stored = ctx.db.prepare('SELECT stored_filename FROM resources WHERE id = ?').get(image.data.id).stored_filename;
  fs.rmSync(path.join(ctx.uploadsDir, stored), { force: true });
  res = await api(ctx, 'POST', `/api/resources/${image.data.id}/transcribe`);
  assert.equal(res.status, 404);
  assert.match(res.data.error.message, /introuvable/i);

  // Ressource inconnue / identifiant invalide.
  res = await api(ctx, 'POST', '/api/resources/99999/transcribe');
  assert.equal(res.status, 404);
  res = await api(ctx, 'POST', '/api/resources/abc/transcribe');
  assert.equal(res.status, 400);
});

test('transcription : échec puis relance, invalidation à la modification et à la suppression', async (t) => {
  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });
  mock.error('ollama', 500, 'panne vision simulée');

  let res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    form: imageForm('Photo en panne', 'panne.png'),
  });
  assert.equal(res.status, 201, res.text);
  const id = res.data.id;
  let resource = await waitForTranscription(ctx, id);
  assert.equal(resource.transcriptionStatus, 'error');
  assert.match(resource.transcriptionError, /transcription IA a échoué/i);
  assert.match(resource.transcriptionError, /panne vision simulée/);
  assert.equal(resource.content, '');
  assert.equal(resource.transcriptionProvider, null);
  assert.equal(resource.transcriptionModel, null);
  assert.equal(resource.transcribedAt, null);
  assert.ok(mock.callsFor('ollama').length >= 1, 'l’IA vision a bien été sollicitée puis a échoué');

  // Relance manuelle : succès.
  const markdown = '## Exercice 1\n\nRésoudre $2x + 3 = 7$.';
  mock.completion('ollama', markdown);
  res = await api(ctx, 'POST', `/api/resources/${id}/transcribe`);
  assert.equal(res.status, 202, res.text);
  assert.equal(res.data.transcriptionStatus, 'pending');
  assert.equal(res.data.transcriptionError, null);
  assert.equal(res.data.content, '');
  resource = await waitForTranscription(ctx, id);
  assert.equal(resource.transcriptionStatus, 'ready', resource.transcriptionError);
  assert.equal(resource.content, markdown);

  // Relance pendant qu'une autre tourne : l'ancienne transcription reste affichée.
  const second = '## Exercice 1 (relu)\n\nRésoudre $2x + 3 = 7$, soit $x = 2$.';
  mock.on('ollama', async (call, response) => {
    await sleep(150);
    sendJson(response, 200, completionPayload(second));
  });
  res = await api(ctx, 'POST', `/api/resources/${id}/transcribe`);
  assert.equal(res.status, 202, res.text);
  assert.equal(res.data.transcriptionStatus, 'pending');
  assert.equal(res.data.content, markdown, 'l’ancienne transcription reste visible pendant la relance');

  // Modification du contenu pendant la transcription : l'ancien résultat est jeté.
  const edited = '# Version corrigée\n\nContenu saisi à la main.';
  res = await api(ctx, 'PATCH', `/api/resources/${id}`, { json: { content: edited } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.content, edited);
  assert.equal(res.data.transcriptionStatus, 'none');
  assert.equal(res.data.transcriptionError, null);
  assert.equal(res.data.transcriptionProvider, null);
  assert.equal(res.data.transcriptionModel, null);
  assert.equal(res.data.transcribedAt, null);
  await sleep(350);
  res = await api(ctx, 'GET', `/api/resources/${id}`);
  assert.equal(res.data.transcriptionStatus, 'none', 'une transcription obsolète ne doit jamais réapparaître');
  assert.equal(res.data.content, edited);

  // Suppression pendant une transcription : aucune écriture fantôme.
  res = await api(ctx, 'POST', `/api/resources/${id}/transcribe`);
  assert.equal(res.status, 202, res.text);
  res = await api(ctx, 'DELETE', `/api/resources/${id}`);
  assert.equal(res.status, 204);
  await sleep(350);
  res = await api(ctx, 'GET', `/api/resources/${id}`);
  assert.equal(res.status, 404);
});

test('transcription : image trop volumineuse refusée et tâche interrompue signalée après redémarrage', async (t) => {
  const ctx = await startTestServer({ autoFormat: true });
  t.after(() => ctx.stop());
  const { chapterId } = await createLibraryFixture(ctx);
  const mock = await setupMockAi(t, { ctx, ...OLLAMA_ONLY });
  mock.completion('ollama', '## Jamais appelé');

  const big = Buffer.concat([TINY_PNG, Buffer.alloc(MAX_TRANSCRIBE_BYTES)]);
  assert.ok(big.length > MAX_TRANSCRIBE_BYTES);
  let res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    form: imageForm('Photo géante', 'geante.png', big),
  });
  assert.equal(res.status, 201, res.text);
  const bigId = res.data.id;
  const bigResource = await waitForTranscription(ctx, bigId);
  assert.equal(bigResource.transcriptionStatus, 'error');
  assert.match(bigResource.transcriptionError, /trop volumineuse/);
  assert.equal(mock.callsFor('ollama').length, 0, 'une image trop lourde n’est jamais envoyée à l’IA');
  res = await api(ctx, 'POST', `/api/resources/${bigId}/transcribe`);
  assert.equal(res.status, 422);
  assert.equal(res.data.error.code, 'IMAGE_TOO_LARGE');

  // Tâche restée « en cours » (redémarrage) : signalée en erreur.
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    form: imageForm('Photo interrompue', 'interrompue.png'),
  });
  assert.equal(res.status, 201, res.text);
  const id = res.data.id;
  const ready = await waitForTranscription(ctx, id);
  assert.equal(ready.transcriptionStatus, 'ready', ready.transcriptionError);
  assert.equal(ready.content, '## Jamais appelé');

  ctx.db
    .prepare("UPDATE resources SET transcription_status = 'pending', transcription_error = NULL WHERE id = ?")
    .run(id);
  resetStaleTranscriptionJobs(ctx.db);
  const after = (await api(ctx, 'GET', `/api/resources/${id}`)).data;
  assert.equal(after.transcriptionStatus, 'error');
  assert.match(after.transcriptionError, /redémarrage/);
  assert.equal(after.content, '## Jamais appelé');
});

test('transcription : migration douce d’une ancienne base sans colonnes de transcription', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyai-transcription-migration-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      title TEXT NOT NULL COLLATE NOCASE,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      type TEXT NOT NULL,
      source_kind TEXT NOT NULL DEFAULT 'file',
      original_filename TEXT,
      stored_filename TEXT,
      mime_type TEXT,
      file_size INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL DEFAULT '',
      extraction_status TEXT NOT NULL DEFAULT 'ready',
      extraction_error TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    INSERT INTO subjects (name) VALUES ('SVT');
    INSERT INTO chapters (subject_id, title) VALUES (1, 'Chapitre 1');
    INSERT INTO resources (chapter_id, title, type, source_kind, content)
      VALUES (1, 'Ancienne ressource', 'course', 'paste', 'Texte existant.');
  `);
  old.close();

  const db = openDatabase(file);
  try {
    const row = db.prepare('SELECT transcription_status FROM resources WHERE id = 1').get();
    assert.equal(row.transcription_status, 'none', 'la colonne est ajoutée avec la valeur par défaut none');

    db.prepare(
      "UPDATE resources SET transcription_status = 'pending', transcription_provider = 'gemini' WHERE id = 1",
    ).run();
    resetStaleTranscriptionJobs(db);
    const after = db.prepare('SELECT transcription_status, transcription_error FROM resources WHERE id = 1').get();
    assert.equal(after.transcription_status, 'error');
    assert.match(after.transcription_error, /redémarrage/);

    // La contrainte CHECK de la colonne migrée est bien appliquée.
    assert.throws(() =>
      db.prepare("UPDATE resources SET transcription_status = 'invalide' WHERE id = 1").run(),
    );
  } finally {
    db.close();
  }
});
