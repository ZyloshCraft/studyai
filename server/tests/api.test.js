import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_UPLOAD_BYTES } from '../modules/resources/text-extraction.js';
import { getAiConfig } from '../modules/ai/config.js';
import {
  TINY_PNG,
  api,
  buildPdf,
  createLibraryFixture,
  resourceForm,
  startTestServer,
} from './support/helpers.js';

async function setup(t) {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  return ctx;
}

test('santé, route inconnue et JSON mal formé', async (t) => {
  const ctx = await setup(t);

  let res = await api(ctx, 'GET', '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.database, 'ok');
  assert.equal(res.headers.get('x-powered-by'), null);

  res = await api(ctx, 'GET', '/api/route-inexistante');
  assert.equal(res.status, 404);
  assert.equal(res.data.error.code, 'ROUTE_NOT_FOUND');

  res = await api(ctx, 'POST', '/api/subjects', {
    rawBody: '{"name":',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error.code, 'INVALID_JSON');

  res = await api(ctx, 'POST', '/api/subjects', {
    rawBody: '{"name":"Sans en-tête"}',
    headers: { 'Content-Type': 'text/plain' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error.code, 'BAD_REQUEST');
});

test('matières : CRUD, validation, doublons insensibles à la casse, réordonnancement', async (t) => {
  const ctx = await setup(t);

  let res = await api(ctx, 'GET', '/api/subjects');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, []);

  const maths = await api(ctx, 'POST', '/api/subjects', { json: { name: 'Mathématiques' } });
  assert.equal(maths.status, 201);
  assert.equal(maths.data.name, 'Mathématiques');
  assert.equal(maths.data.position, 0);
  assert.deepEqual(maths.data.chapters, []);
  assert.ok(maths.data.createdAt);

  const physique = await api(ctx, 'POST', '/api/subjects', { json: { name: '  Physique   Chimie  ' } });
  assert.equal(physique.status, 201);
  assert.equal(physique.data.name, 'Physique Chimie', 'les espaces superflus sont normalisés');
  assert.equal(physique.data.position, 1);

  res = await api(ctx, 'POST', '/api/subjects', { json: { name: 'mathématiques' } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'DUPLICATE');
  assert.match(res.data.error.message, /existe déjà/);

  res = await api(ctx, 'POST', '/api/subjects', { json: { name: '   ' } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'POST', '/api/subjects', { json: { name: 'x'.repeat(121) } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'POST', '/api/subjects', { json: { name: 42 } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'POST', '/api/subjects', { json: { name: 'Chimie', couleur: 'rouge' } });
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /Champ inconnu/);
  res = await api(ctx, 'POST', '/api/subjects', {});
  assert.equal(res.status, 400);

  res = await api(ctx, 'GET', '/api/subjects');
  assert.deepEqual(res.data.map((subject) => subject.name), ['Mathématiques', 'Physique Chimie']);

  res = await api(ctx, 'PATCH', `/api/subjects/${maths.data.id}`, { json: { name: 'Maths' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.name, 'Maths');

  res = await api(ctx, 'PATCH', `/api/subjects/${physique.data.id}`, { json: { name: 'maths' } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'DUPLICATE');

  res = await api(ctx, 'PATCH', '/api/subjects/99999', { json: { name: 'Fantôme' } });
  assert.equal(res.status, 404);
  res = await api(ctx, 'PATCH', '/api/subjects/abc', { json: { name: 'Fantôme' } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'PATCH', `/api/subjects/${maths.data.id}`, { json: {} });
  assert.equal(res.status, 400);

  res = await api(ctx, 'PATCH', `/api/subjects/${maths.data.id}`, { json: { name: 'Mathématiques' } });
  assert.equal(res.status, 200);

  res = await api(ctx, 'PUT', '/api/subjects/reorder', { json: { ids: [physique.data.id, maths.data.id] } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.map((subject) => subject.id), [physique.data.id, maths.data.id]);
  assert.deepEqual(res.data.map((subject) => subject.position), [0, 1]);

  res = await api(ctx, 'GET', '/api/subjects');
  assert.deepEqual(res.data.map((subject) => subject.name), ['Physique Chimie', 'Mathématiques']);

  res = await api(ctx, 'PUT', '/api/subjects/reorder', { json: { ids: [maths.data.id] } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'ORDER_CONFLICT');
  res = await api(ctx, 'PUT', '/api/subjects/reorder', { json: { ids: [maths.data.id, maths.data.id] } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'PUT', '/api/subjects/reorder', { json: {} });
  assert.equal(res.status, 400);

  res = await api(ctx, 'DELETE', `/api/subjects/${maths.data.id}`);
  assert.equal(res.status, 204);
  res = await api(ctx, 'GET', `/api/subjects/${maths.data.id}`);
  assert.equal(res.status, 404);
  res = await api(ctx, 'DELETE', `/api/subjects/${maths.data.id}`);
  assert.equal(res.status, 404);
});

test('chapitres : CRUD, déplacement entre matières, réordonnancement, conflits', async (t) => {
  const ctx = await setup(t);

  const subjectA = (await api(ctx, 'POST', '/api/subjects', { json: { name: 'Mathématiques' } })).data;
  const subjectB = (await api(ctx, 'POST', '/api/subjects', { json: { name: 'Physique' } })).data;

  const a1 = await api(ctx, 'POST', '/api/chapters', { json: { subjectId: subjectA.id, title: 'Algèbre' } });
  assert.equal(a1.status, 201);
  assert.equal(a1.data.subjectId, subjectA.id);
  assert.equal(a1.data.position, 0);
  assert.deepEqual(a1.data.resources, []);
  assert.equal(a1.data.subject.name, 'Mathématiques');

  const a2 = await api(ctx, 'POST', '/api/chapters', { json: { subjectId: subjectA.id, title: 'Analyse' } });
  assert.equal(a2.status, 201);
  assert.equal(a2.data.position, 1);
  const b1 = await api(ctx, 'POST', '/api/chapters', { json: { subjectId: subjectB.id, title: 'Ondes' } });
  assert.equal(b1.status, 201);

  // Validations.
  assert.equal((await api(ctx, 'POST', '/api/chapters', { json: { subjectId: subjectA.id } })).status, 400);
  assert.equal((await api(ctx, 'POST', '/api/chapters', { json: { title: 'Sans matière' } })).status, 400);
  let res = await api(ctx, 'POST', '/api/chapters', { json: { subjectId: 99999, title: 'Orphelin' } });
  assert.equal(res.status, 404);
  assert.equal(res.data.error.code, 'NOT_FOUND');
  res = await api(ctx, 'POST', '/api/chapters', { json: { subjectId: subjectA.id, title: 'Algèbre' } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'DUPLICATE');

  // Listes.
  res = await api(ctx, 'GET', `/api/chapters?subjectId=${subjectA.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.map((chapter) => chapter.title), ['Algèbre', 'Analyse']);
  assert.equal(res.data[0].resourceCount, 0);

  res = await api(ctx, 'GET', '/api/chapters');
  assert.deepEqual(res.data.map((chapter) => chapter.title), ['Algèbre', 'Analyse', 'Ondes']);

  res = await api(ctx, 'GET', '/api/chapters?subjectId=abc');
  assert.equal(res.status, 400);
  res = await api(ctx, 'GET', '/api/chapters?subjectId=99999');
  assert.equal(res.status, 404);

  // Renommage.
  res = await api(ctx, 'PATCH', `/api/chapters/${a1.data.id}`, { json: { title: 'Algèbre linéaire' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.title, 'Algèbre linéaire');
  res = await api(ctx, 'PATCH', `/api/chapters/${a1.data.id}`, { json: {} });
  assert.equal(res.status, 400);
  res = await api(ctx, 'PATCH', `/api/chapters/${a1.data.id}`, { json: { subjectId: 99999 } });
  assert.equal(res.status, 404);

  // Déplacement de a1 vers la matière B (placé en fin).
  res = await api(ctx, 'PATCH', `/api/chapters/${a1.data.id}`, { json: { subjectId: subjectB.id } });
  assert.equal(res.status, 200);
  assert.equal(res.data.subjectId, subjectB.id);
  assert.equal(res.data.position, 1);
  assert.equal(res.data.subject.name, 'Physique');

  res = await api(ctx, 'GET', `/api/chapters?subjectId=${subjectA.id}`);
  assert.deepEqual(res.data.map((chapter) => chapter.title), ['Analyse']);
  res = await api(ctx, 'GET', `/api/chapters?subjectId=${subjectB.id}`);
  assert.deepEqual(res.data.map((chapter) => chapter.title), ['Ondes', 'Algèbre linéaire']);

  // Conflit de titre lors d'un déplacement.
  const doublon = await api(ctx, 'POST', '/api/chapters', { json: { subjectId: subjectA.id, title: 'Algèbre linéaire' } });
  assert.equal(doublon.status, 201);
  res = await api(ctx, 'PATCH', `/api/chapters/${doublon.data.id}`, { json: { subjectId: subjectB.id } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'DUPLICATE');

  // Réordonnancement des chapitres de B.
  res = await api(ctx, 'PUT', '/api/chapters/reorder', {
    json: { subjectId: subjectB.id, ids: [a1.data.id, b1.data.id] },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.map((chapter) => chapter.id), [a1.data.id, b1.data.id]);
  assert.deepEqual(res.data.map((chapter) => chapter.position), [0, 1]);

  res = await api(ctx, 'PUT', '/api/chapters/reorder', { json: { subjectId: subjectB.id, ids: [a1.data.id] } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'ORDER_CONFLICT');
  res = await api(ctx, 'PUT', '/api/chapters/reorder', { json: { subjectId: 99999, ids: [] } });
  assert.equal(res.status, 404);

  // Suppression.
  res = await api(ctx, 'DELETE', `/api/chapters/${a2.data.id}`);
  assert.equal(res.status, 204);
  res = await api(ctx, 'GET', `/api/chapters/${a2.data.id}`);
  assert.equal(res.status, 404);
  res = await api(ctx, 'DELETE', `/api/chapters/${a2.data.id}`);
  assert.equal(res.status, 404);
});

test('ressources collées : création, arborescence, chunks, modification, réordonnancement, suppression', async (t) => {
  const ctx = await setup(t);
  const { subjectId, chapterId } = await createLibraryFixture(ctx);

  const content = '# Dérivées\n\nLa dérivée de $x^2$ est $2x$.';
  let res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', content },
  });
  assert.equal(res.status, 201);
  const first = res.data;
  assert.equal(first.title, 'Dérivées', 'titre déduit du premier titre Markdown');
  assert.equal(first.type, 'course');
  assert.equal(first.chapterId, chapterId);
  assert.equal(first.sourceKind, 'paste');
  assert.equal(first.mimeType, 'text/markdown');
  assert.equal(first.extractionStatus, 'ready');
  assert.equal(first.content, content);
  assert.equal(first.charCount, content.length);
  assert.equal(first.fileUrl, null);
  assert.equal(first.hasFile, false);
  assert.equal(first.position, 0);
  assert.ok(first.chunkCount >= 1);

  const longContent = Array.from({ length: 8 }, (_, i) => `## Partie ${i + 1}\n\n${'Contenu de révision détaillé. '.repeat(8).trim()}`).join('\n\n');
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { title: 'TD dérivées', type: 'exercises', content: longContent },
  });
  assert.equal(res.status, 201);
  const second = res.data;
  assert.equal(second.title, 'TD dérivées');
  assert.equal(second.position, 1);
  assert.ok(second.chunkCount >= 2, 'un contenu long doit produire plusieurs chunks');

  // Validations.
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, { json: { content: 'Sans type' } });
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /type de ressource est obligatoire/);
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, { json: { type: 'roman', content: 'x' } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, { json: { type: 'course' } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, { json: { type: 'course', content: '   ' } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', content: 'x', inconnu: true },
  });
  assert.equal(res.status, 400);
  res = await api(ctx, 'POST', '/api/chapters/99999/resources', { json: { type: 'course', content: 'x' } });
  assert.equal(res.status, 404);
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', content: 'a'.repeat(400_001) },
  });
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /trop volumineux/);
  res = await api(ctx, 'POST', `/api/chapters/${chapterId}/resources`, {
    json: { type: 'course', title: 'TD dérivées', content: 'Doublon' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'DUPLICATE');

  // Arborescence : résumés sans contenu, dans l'ordre.
  res = await api(ctx, 'GET', '/api/subjects');
  assert.equal(res.status, 200);
  const treeSubject = res.data.find((subject) => subject.id === subjectId);
  assert.equal(treeSubject.chapters[0].resources.length, 2);
  assert.deepEqual(treeSubject.chapters[0].resources.map((r) => r.title), ['Dérivées', 'TD dérivées']);
  assert.equal('content' in treeSubject.chapters[0].resources[0], false);
  assert.equal(treeSubject.chapters[0].resources[1].chunkCount, second.chunkCount);

  res = await api(ctx, 'GET', `/api/chapters/${chapterId}`);
  assert.equal(res.status, 200);
  assert.equal(res.data.resources.length, 2);
  assert.equal(res.data.subject.id, subjectId);
  assert.equal('content' in res.data.resources[0], false);

  // Détail + chunks en base.
  res = await api(ctx, 'GET', `/api/resources/${second.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.data.content, longContent);
  const storedChunks = ctx.db
    .prepare('SELECT chunk_index, content, token_estimate FROM resource_chunks WHERE resource_id = ? ORDER BY chunk_index')
    .all(second.id);
  assert.equal(storedChunks.length, second.chunkCount);
  assert.deepEqual(storedChunks.map((chunk) => chunk.chunk_index), storedChunks.map((_, index) => index));
  assert.ok(storedChunks.every((chunk) => chunk.token_estimate > 0 && chunk.content.length > 0));

  // Modification titre + type.
  res = await api(ctx, 'PATCH', `/api/resources/${first.id}`, {
    json: { title: 'Dérivées (cours)', type: 'method_sheet' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.title, 'Dérivées (cours)');
  assert.equal(res.data.type, 'method_sheet');
  assert.equal(res.data.content, content);
  assert.equal(res.data.chunkCount, first.chunkCount);

  res = await api(ctx, 'PATCH', `/api/resources/${first.id}`, { json: { title: 'TD dérivées' } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'DUPLICATE');
  res = await api(ctx, 'PATCH', `/api/resources/${first.id}`, { json: {} });
  assert.equal(res.status, 400);
  res = await api(ctx, 'PATCH', `/api/resources/${first.id}`, { json: { type: 'roman' } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'PATCH', '/api/resources/99999', { json: { title: 'Fantôme' } });
  assert.equal(res.status, 404);
  res = await api(ctx, 'GET', '/api/resources/abc');
  assert.equal(res.status, 400);

  // Modification du contenu : les chunks sont reconstruits.
  const newContent = '# Court\n\nNouveau contenu.';
  res = await api(ctx, 'PATCH', `/api/resources/${first.id}`, { json: { content: newContent } });
  assert.equal(res.status, 200);
  assert.equal(res.data.content, newContent);
  assert.equal(res.data.charCount, newContent.length);
  assert.equal(res.data.chunkCount, 1);
  assert.equal(
    ctx.db.prepare('SELECT COUNT(*) AS n FROM resource_chunks WHERE resource_id = ?').get(first.id).n,
    1,
  );

  // Réordonnancement des ressources.
  res = await api(ctx, 'PUT', '/api/resources/reorder', {
    json: { chapterId, ids: [second.id, first.id] },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.map((resource) => resource.id), [second.id, first.id]);
  assert.deepEqual(res.data.map((resource) => resource.position), [0, 1]);
  assert.equal('content' in res.data[0], false);

  res = await api(ctx, 'PUT', '/api/resources/reorder', { json: { chapterId, ids: [first.id] } });
  assert.equal(res.status, 409);
  assert.equal(res.data.error.code, 'ORDER_CONFLICT');
  res = await api(ctx, 'PUT', '/api/resources/reorder', { json: { chapterId: 99999, ids: [] } });
  assert.equal(res.status, 404);

  // Fichier d'une ressource collée : 404 explicite.
  res = await api(ctx, 'GET', `/api/resources/${first.id}/file`);
  assert.equal(res.status, 404);
  assert.match(res.data.error.message, /pas de fichier d'origine/);

  // Suppression : la ressource part dans la corbeille (contenu et chunks conservés).
  res = await api(ctx, 'DELETE', `/api/resources/${first.id}`);
  assert.equal(res.status, 204);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resource_chunks WHERE resource_id = ?').get(first.id).n, 1);
  res = await api(ctx, 'GET', `/api/resources/${first.id}`);
  assert.equal(res.status, 404);
  res = await api(ctx, 'DELETE', `/api/resources/${first.id}`);
  assert.equal(res.status, 404);

  res = await api(ctx, 'GET', '/api/trash');
  assert.equal(res.status, 200);
  const trashed = res.data.items.find((item) => item.type === 'resource' && item.id === first.id);
  assert.ok(trashed, 'ressource listée dans la corbeille');
  assert.equal(trashed.title, 'Dérivées (cours)');

  // Purge définitive : les chunks partent avec la ressource.
  res = await api(ctx, 'DELETE', `/api/trash/resource/${first.id}`);
  assert.equal(res.status, 204);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resource_chunks WHERE resource_id = ?').get(first.id).n, 0);
  res = await api(ctx, 'GET', '/api/trash');
  assert.equal(res.data.items.length, 0);
});

test('imports de fichiers : Markdown, TXT Windows-1252, images, PDF texte et PDF sans texte', async (t) => {
  const ctx = await setup(t);
  const { chapterId } = await createLibraryFixture(ctx, { subject: 'Physique-Chimie', chapter: 'Ondes' });
  const uploadPath = `/api/chapters/${chapterId}/resources`;
  const listUploads = () => fs.readdirSync(ctx.uploadsDir).sort();
  const expectedFiles = [];

  // 1. Markdown avec nom de fichier accentué.
  const mdBuffer = Buffer.from("# Oscillateurs\n\nL'équation est $x'' + \\omega_0^2 x = 0$.\n", 'utf8');
  let res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: "Cours d'été.md", type: 'text/markdown', buffer: mdBuffer }),
  });
  assert.equal(res.status, 201, res.text);
  const md = res.data;
  assert.equal(md.title, "Cours d'été");
  assert.equal(md.originalFilename, "Cours d'été.md");
  assert.equal(md.type, 'course');
  assert.equal(md.sourceKind, 'file');
  assert.equal(md.mimeType, 'text/markdown');
  assert.equal(md.extractionStatus, 'ready');
  assert.equal(md.fileSize, mdBuffer.length);
  assert.equal(md.content, mdBuffer.toString('utf8').trim());
  assert.equal(md.fileUrl, `/api/resources/${md.id}/file`);
  assert.ok(md.chunkCount >= 1);
  const mdFile = listUploads().find((name) => name.endsWith('.md'));
  assert.ok(mdFile, 'le fichier .md doit être stocké dans uploads');
  expectedFiles.push(mdFile);

  const fileResponse = await fetch(`${ctx.baseUrl}${md.fileUrl}`);
  assert.equal(fileResponse.status, 200);
  assert.equal(fileResponse.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.match(fileResponse.headers.get('content-disposition'), /^inline; filename\*=UTF-8''/);
  assert.ok(fileResponse.headers.get('content-disposition').includes(encodeURIComponent("Cours d'été.md")));
  assert.equal(await fileResponse.text(), mdBuffer.toString('utf8'));

  // 2. TXT encodé Windows-1252 (cas fréquent des fichiers Windows français).
  const win1252 = Buffer.from([
    0x52, 0xe9, 0x73, 0x75, 0x6d, 0xe9, 0x20, 0x3a, 0x20, 0x64, 0xe9, 0x6a, 0xe0, 0x20, 0x76, 0x75, 0x2c, 0x20,
    0xe7, 0x61, 0x20, 0x63, 0x6f, 0x6d, 0x70, 0x74, 0x65, 0x2e,
  ]);
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'method_sheet' }, { filename: 'notes-revision.txt', type: 'text/plain', buffer: win1252 }),
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.title, 'notes-revision');
  assert.equal(res.data.mimeType, 'text/plain');
  assert.equal(res.data.content, 'Résumé : déjà vu, ça compte.');
  assert.equal(res.data.originalFilename, 'notes-revision.txt');
  expectedFiles.push(listUploads().find((name) => name.endsWith('.txt')));

  // 3. Image PNG (valide) + WebP (signature RIFF/WEBP).
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'exercises' }, { filename: 'brouillon.png', type: 'image/png', buffer: TINY_PNG }),
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.title, 'brouillon');
  assert.equal(res.data.mimeType, 'image/png');
  assert.equal(res.data.content, '');
  assert.equal(res.data.charCount, 0);
  assert.equal(res.data.chunkCount, 0);
  assert.equal(res.data.extractionStatus, 'ready');
  assert.equal(res.data.fileSize, TINY_PNG.length);
  const pngFile = listUploads().find((name) => name.endsWith('.png'));
  expectedFiles.push(pngFile);
  const pngResponse = await fetch(`${ctx.baseUrl}${res.data.fileUrl}`);
  assert.equal(pngResponse.status, 200);
  assert.equal(pngResponse.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await pngResponse.arrayBuffer()), TINY_PNG);

  const webpBuffer = Buffer.concat([
    Buffer.from('RIFF', 'latin1'),
    Buffer.from([0x1a, 0x00, 0x00, 0x00]),
    Buffer.from('WEBPVP8 ', 'latin1'),
    Buffer.alloc(14, 0),
  ]);
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'exam', title: 'Schéma WebP' }, { filename: 'schema.webp', type: 'image/webp', buffer: webpBuffer }),
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.title, 'Schéma WebP');
  assert.equal(res.data.mimeType, 'image/webp');
  expectedFiles.push(listUploads().find((name) => name.endsWith('.webp')));

  // 4. PDF texte réel (généré avec pdfkit), accents français compris.
  const pdfBuffer = await buildPdf(
    "Théorème de Pythagore : dans un triangle rectangle, le carré de l'hypoténuse est égal à la somme des carrés des deux autres côtés.",
  );
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: 'cours-pythagore.pdf', type: 'application/pdf', buffer: pdfBuffer }),
  });
  assert.equal(res.status, 201, res.text);
  const pdf = res.data;
  assert.equal(pdf.title, 'cours-pythagore');
  assert.equal(pdf.mimeType, 'application/pdf');
  assert.equal(pdf.extractionStatus, 'ready');
  assert.equal(pdf.originalFilename, 'cours-pythagore.pdf');
  assert.match(pdf.content, /Pythagore/);
  assert.match(pdf.content, /hypoténuse/);
  assert.match(pdf.content, /carré/);
  assert.doesNotMatch(pdf.content, /-- 1 of 1 --/, 'les marqueurs de page par défaut de pdf-parse doivent être désactivés');
  assert.ok(pdf.chunkCount >= 1);
  const pdfFile = listUploads().find((name) => name.endsWith('.pdf'));
  expectedFiles.push(pdfFile);
  const pdfResponse = await fetch(`${ctx.baseUrl}${pdf.fileUrl}`);
  assert.equal(pdfResponse.status, 200);
  assert.equal(pdfResponse.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdfResponse.arrayBuffer()).subarray(0, 5).toString('latin1'), '%PDF-');

  // 5. PDF valide mais sans texte (scanné) : conservé avec un statut d'extraction en erreur.
  const blankPdf = await buildPdf('');
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course', title: 'Scan sans texte' }, { filename: 'scan.pdf', type: 'application/pdf', buffer: blankPdf }),
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.data.extractionStatus, 'error');
  assert.match(res.data.extractionError, /Aucun texte/);
  assert.equal(res.data.content, '');
  assert.equal(res.data.charCount, 0);
  assert.equal(res.data.chunkCount, 0);
  assert.ok(res.data.fileUrl);
  expectedFiles.push(listUploads().find((name) => name.endsWith('.pdf') && !expectedFiles.includes(name)));

  assert.deepEqual(listUploads(), [...expectedFiles].sort());
  const tree = (await api(ctx, 'GET', '/api/subjects')).data[0].chapters[0].resources;
  assert.equal(tree.length, 6);
});

test('imports refusés proprement : type, fichier vide, format, contenu incohérent, PDF corrompu, doublon fichier+texte, taille', async (t) => {
  const ctx = await setup(t);
  const { chapterId } = await createLibraryFixture(ctx);
  const uploadPath = `/api/chapters/${chapterId}/resources`;

  // Type obligatoire, même avec un fichier : aucun fichier ne doit être écrit.
  let res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({}, { filename: 'sans-type.md', type: 'text/markdown', buffer: Buffer.from('# Test') }),
  });
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /type de ressource est obligatoire/);
  assert.deepEqual(fs.readdirSync(ctx.uploadsDir), []);

  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: 'vide.txt', type: 'text/plain', buffer: Buffer.alloc(0) }),
  });
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /vide/);

  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: 'document.docx', type: 'application/msword', buffer: Buffer.from('PK\u0003\u0004') }),
  });
  assert.equal(res.status, 415);
  assert.equal(res.data.error.code, 'UNSUPPORTED_FILE_TYPE');

  // Extension mensongère : un texte nommé .pdf.
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: 'faux.pdf', type: 'application/pdf', buffer: Buffer.from('Ceci est un texte, pas un PDF.') }),
  });
  assert.equal(res.status, 422);
  assert.equal(res.data.error.code, 'FILE_CONTENT_MISMATCH');

  // Un PNG nommé .webp.
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: 'faux.webp', type: 'image/webp', buffer: TINY_PNG }),
  });
  assert.equal(res.status, 422);
  assert.equal(res.data.error.code, 'FILE_CONTENT_MISMATCH');

  // Binaire déguisé en .txt (octets nuls).
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: 'binaire.txt', type: 'text/plain', buffer: Buffer.from([0x41, 0x00, 0x42, 0x00]) }),
  });
  assert.equal(res.status, 422);
  assert.equal(res.data.error.code, 'INVALID_TEXT_FILE');

  // PDF avec en-tête valide mais corps corrompu.
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: 'corrompu.pdf', type: 'application/pdf', buffer: Buffer.from('%PDF-1.4 ceci nest pas un PDF valide') }),
  });
  assert.equal(res.status, 422);
  assert.equal(res.data.error.code, 'PDF_EXTRACTION_FAILED');
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources').get().n, 0);
  assert.deepEqual(fs.readdirSync(ctx.uploadsDir), [], 'aucun fichier orphelin ne doit rester');

  // Fichier + texte collé en même temps.
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm(
      { type: 'course', content: 'Texte collé' },
      { filename: 'cours.md', type: 'text/markdown', buffer: Buffer.from('# Cours') },
    ),
  });
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /pas les deux/);

  // Mauvais nom de champ pour le fichier.
  const badForm = new FormData();
  badForm.append('type', 'course');
  badForm.append('document', new Blob([Buffer.from('# Cours')], { type: 'text/markdown' }), 'cours.md');
  res = await api(ctx, 'POST', uploadPath, { form: badForm });
  assert.equal(res.status, 400);
  assert.equal(res.data.error.code, 'UPLOAD_FIELD_INVALID');

  // Fichier au-delà de 25 Mo.
  res = await api(ctx, 'POST', uploadPath, {
    form: resourceForm({ type: 'course' }, { filename: 'enorme.txt', type: 'text/plain', buffer: Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x61) }),
  });
  assert.equal(res.status, 413);
  assert.equal(res.data.error.code, 'FILE_TOO_LARGE');

  assert.deepEqual(fs.readdirSync(ctx.uploadsDir), []);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources').get().n, 0);
});

test('fichiers stockés : suppression avec la ressource, le chapitre ou la matière ; fichier disparu du disque', async (t) => {
  const ctx = await setup(t);
  const { subjectId, chapterId } = await createLibraryFixture(ctx);
  const uploadPath = `/api/chapters/${chapterId}/resources`;
  const uploadMd = async (name, title = undefined) => {
    const fields = { type: 'course' };
    if (title) fields.title = title;
    const res = await api(ctx, 'POST', uploadPath, {
      form: resourceForm(fields, { filename: name, type: 'text/markdown', buffer: Buffer.from(`# ${name}\n\nContenu.`) }),
    });
    assert.equal(res.status, 201, res.text);
    return res.data;
  };
  const storedName = (resource) => {
    const row = ctx.db.prepare('SELECT stored_filename FROM resources WHERE id = ?').get(resource.id);
    return row.stored_filename;
  };

  // Suppression d'une ressource : fichier conservé dans la corbeille, puis retiré à la purge.
  const r1 = await uploadMd('premier.md');
  const r2 = await uploadMd('second.md');
  const f1 = storedName(r1);
  const f2 = storedName(r2);
  assert.ok(fs.existsSync(path.join(ctx.uploadsDir, f1)));
  let res = await api(ctx, 'DELETE', `/api/resources/${r1.id}`);
  assert.equal(res.status, 204);
  assert.equal(fs.existsSync(path.join(ctx.uploadsDir, f1)), true);
  res = await api(ctx, 'DELETE', `/api/trash/resource/${r1.id}`);
  assert.equal(res.status, 204);
  assert.equal(fs.existsSync(path.join(ctx.uploadsDir, f1)), false);
  assert.equal(fs.existsSync(path.join(ctx.uploadsDir, f2)), true);

  // Fichier disparu manuellement du disque.
  fs.rmSync(path.join(ctx.uploadsDir, f2));
  res = await api(ctx, 'GET', `/api/resources/${r2.id}/file`);
  assert.equal(res.status, 404);
  assert.match(res.data.error.message, /introuvable sur le disque/);

  // Suppression du chapitre : fichiers conservés dans la corbeille jusqu'à la purge définitive.
  const r3 = await uploadMd('troisieme.md');
  const f3 = storedName(r3);
  assert.ok(fs.existsSync(path.join(ctx.uploadsDir, f3)));
  res = await api(ctx, 'DELETE', `/api/chapters/${chapterId}`);
  assert.equal(res.status, 204);
  assert.equal(fs.existsSync(path.join(ctx.uploadsDir, f3)), true);
  assert.equal((await api(ctx, 'GET', `/api/resources/${r2.id}`)).status, 404);
  assert.equal((await api(ctx, 'GET', `/api/resources/${r3.id}`)).status, 404);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources WHERE id IN (?, ?)').get(r2.id, r3.id).n, 2);
  res = await api(ctx, 'GET', '/api/trash');
  assert.equal(res.data.items.some((item) => item.type === 'chapter' && item.id === chapterId), true);
  res = await api(ctx, 'DELETE', `/api/trash/chapter/${chapterId}`);
  assert.equal(res.status, 204);
  assert.equal(fs.existsSync(path.join(ctx.uploadsDir, f3)), false);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources').get().n, 0);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resource_chunks').get().n, 0);

  // Suppression de la matière : chapitres, ressources et fichiers partent à la purge.
  const chapter2 = await api(ctx, 'POST', '/api/chapters', { json: { subjectId, title: 'Second chapitre' } });
  assert.equal(chapter2.status, 201);
  const upload2 = await api(ctx, 'POST', `/api/chapters/${chapter2.data.id}/resources`, {
    form: resourceForm({ type: 'course' }, { filename: 'matiere.md', type: 'text/markdown', buffer: Buffer.from('# Matière\n\nContenu.') }),
  });
  assert.equal(upload2.status, 201, upload2.text);
  const stored2 = ctx.db.prepare('SELECT stored_filename FROM resources WHERE id = ?').get(upload2.data.id).stored_filename;
  assert.ok(fs.existsSync(path.join(ctx.uploadsDir, stored2)));
  res = await api(ctx, 'DELETE', `/api/subjects/${subjectId}`);
  assert.equal(res.status, 204);
  assert.equal(fs.existsSync(path.join(ctx.uploadsDir, stored2)), true);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM subjects WHERE deleted_at IS NULL').get().n, 0);
  res = await api(ctx, 'DELETE', `/api/trash/subject/${subjectId}`);
  assert.equal(res.status, 204);
  assert.equal(fs.existsSync(path.join(ctx.uploadsDir, stored2)), false);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM chapters').get().n, 0);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources').get().n, 0);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resource_chunks').get().n, 0);
  assert.deepEqual(fs.readdirSync(ctx.uploadsDir), []);
});

test('paramètres IA : lecture sans secret, mise à jour validée, fusion avec .env', async (t) => {
  const ctx = await setup(t);

  let res = await api(ctx, 'GET', '/api/settings/ai');
  assert.equal(res.status, 200);
  const initial = res.data;
  // L'ordre initial vient de AI_PROVIDER_ORDER (.env ou défaut) : il doit contenir les 4 providers.
  assert.equal(Array.isArray(initial.providerOrder), true);
  assert.deepEqual([...initial.providerOrder].sort(), ['github', 'mistral', 'ollama', 'openrouter']);
  assert.equal(new Set(initial.providerOrder).size, 4);
  assert.equal(typeof initial.temperature, 'number');
  assert.equal(typeof initial.timeoutMs, 'number');
  assert.equal(typeof initial.jsonRetries, 'number');
  assert.deepEqual(Object.keys(initial.providers), initial.providerOrder);
  assert.equal(initial.providers.github.maxInputTokens, 6500);
  assert.equal(initial.providers.ollama.requiresKey, false);
  assert.equal(initial.providers.ollama.keyEnv, null);
  for (const provider of Object.values(initial.providers)) {
    assert.equal('apiKey' in provider, false, 'la clé API ne doit jamais être exposée');
    assert.equal(typeof provider.hasKey, 'boolean');
    assert.equal(typeof provider.configured, 'boolean');
    assert.equal(typeof provider.ready, 'boolean');
  }
  for (const secretName of ['OPENROUTER_API_KEY', 'MISTRAL_API_KEY', 'GITHUB_TOKEN']) {
    const secret = process.env[secretName];
    if (secret) assert.equal(res.text.includes(secret), false, `le secret ${secretName} ne doit pas fuiter`);
  }

  // Mise à jour valide.
  ctx.db.prepare("UPDATE settings SET updated_at = '2000-01-01T00:00:00.000Z' WHERE key = 'ai'").run();
  res = await api(ctx, 'PUT', '/api/settings/ai', {
    json: {
      providerOrder: ['github', 'openrouter', 'mistral', 'ollama'],
      temperature: 0.7,
      providers: {
        github: { enabled: false, model: 'gpt-4.1', visionModel: '' },
        mistral: { enabled: true, model: 'mistral-large-latest' },
      },
    },
  });
  assert.equal(res.status, 200, res.text);
  const updated = res.data;
  assert.deepEqual(updated.providerOrder, ['github', 'openrouter', 'mistral', 'ollama']);
  assert.deepEqual(Object.keys(updated.providers), updated.providerOrder);
  assert.equal(updated.temperature, 0.7);
  assert.equal(updated.providers.github.enabled, false);
  assert.equal(updated.providers.github.model, 'gpt-4.1');
  assert.equal(updated.providers.github.visionModel, '');
  assert.equal(updated.providers.github.ready, false);
  assert.equal(updated.providers.mistral.model, 'mistral-large-latest');
  assert.equal(updated.providers.openrouter.model, initial.providers.openrouter.model, 'les providers non cités restent inchangés');
  assert.equal('apiKey' in updated.providers.openrouter, false);

  const settingsRow = ctx.db.prepare("SELECT value, updated_at FROM settings WHERE key = 'ai'").get();
  const stored = JSON.parse(settingsRow.value);
  assert.equal(stored.temperature, 0.7);
  assert.equal(stored.providers.github.model, 'gpt-4.1');
  assert.ok(!settingsRow.value.includes('API_KEY') && !settingsRow.value.includes('sk-'), 'aucun secret dans SQLite');
  assert.notEqual(settingsRow.updated_at, '2000-01-01T00:00:00.000Z', 'le trigger updated_at doit rafraîchir la ligne');

  const config = getAiConfig(ctx.db);
  assert.deepEqual(config.providerOrder, ['github', 'openrouter', 'mistral', 'ollama']);
  assert.equal(config.providers.github.enabled, false);
  assert.equal(config.providers.github.model, 'gpt-4.1');
  assert.equal(config.providers.mistral.model, 'mistral-large-latest');
  assert.equal(config.temperature, 0.7);
  assert.ok(config.providers.openrouter.apiKey.length > 0 || process.env.OPENROUTER_API_KEY === undefined);

  const afterUpdate = (await api(ctx, 'GET', '/api/settings/ai')).data;

  // Validations : chaque requête invalide est refusée et ne modifie rien.
  const invalidBodies = [
    {},
    { inconnu: true },
    { temperature: 3 },
    { temperature: -0.1 },
    { temperature: 'chaud' },
    { providerOrder: ['openrouter', 'mistral', 'github'] },
    { providerOrder: ['openrouter', 'mistral', 'github', 'github'] },
    { providerOrder: ['openrouter', 'mistral', 'github', 'gemini'] },
    { providerOrder: 'openrouter,mistral,github,ollama' },
    { providers: {} },
    { providers: { gemini: { enabled: true } } },
    { providers: { openrouter: {} } },
    { providers: { openrouter: { apiKey: 'sk-fuite' } } },
    { providers: { openrouter: { model: '' } } },
    { providers: { openrouter: { model: 'x'.repeat(201) } } },
    { providers: { openrouter: { enabled: 'oui' } } },
    { providers: { openrouter: { visionModel: 42 } } },
    { providers: { openrouter: { visionModel: 'x'.repeat(201) } } },
    { providers: { openrouter: 'tout-activé' } },
  ];
  for (const body of invalidBodies) {
    res = await api(ctx, 'PUT', '/api/settings/ai', { json: body });
    assert.equal(res.status, 400, `corps invalide accepté : ${JSON.stringify(body)}`);
    assert.ok(res.data.error?.message, 'message d’erreur attendu');
  }
  assert.deepEqual((await api(ctx, 'GET', '/api/settings/ai')).data, afterUpdate);

  // Endpoint de test : provider inconnu refusé sans appel réseau.
  res = await api(ctx, 'POST', '/api/settings/ai/test', { json: { providerId: 'gemini' } });
  assert.equal(res.status, 400);
  res = await api(ctx, 'POST', '/api/settings/ai/test', { json: {} });
  assert.equal(res.status, 400);
});
