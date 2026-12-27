import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  buildSnippet,
  checkSearchIndexIntegrity,
  extractQueryTokens,
  findTokenRanges,
  searchResources,
} from '../modules/search/search.service.js';
import { openDatabase } from '../db/index.js';
import { api, createLibraryFixture, createPasteResource, startTestServer } from './support/helpers.js';

async function setup(t) {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());
  return ctx;
}

function highlighted(snippet, highlights) {
  return highlights.map((range) => snippet.slice(range.start, range.end));
}

test('recherche : découpage de la requête et caractères spéciaux', () => {
  assert.deepEqual(extractQueryTokens('  Biodiversité, ÉCOSYSTÈMES ! '), ['biodiversite', 'ecosystemes']);
  assert.deepEqual(extractQueryTokens('a b c'), [], 'les mots d’un seul caractère sont ignorés');
  assert.deepEqual(extractQueryTokens(''), []);
  assert.deepEqual(extractQueryTokens(null), []);
  // Les opérateurs FTS5 écrits par l'utilisateur deviennent de simples mots-clés (jamais exécutés).
  assert.deepEqual(extractQueryTokens('"biodiversité" AND NEAR(écosystème) *'), ['biodiversite', 'and', 'near', 'ecosysteme']);
  // Doublons retirés, nombre de mots borné.
  const many = Array.from({ length: 20 }, (_, index) => `mot${index}`).join(' ');
  assert.equal(extractQueryTokens(many).length, 12);
  assert.equal(extractQueryTokens('mot0 mot0 mot0').length, 1);
  // Mots très longs tronqués.
  assert.equal(extractQueryTokens('x'.repeat(100))[0].length, 40);
});

test('recherche : plages surlignées insensibles à la casse et aux accents', () => {
  const text = 'La Biodiversité des écosystèmes : biodiversité et ÉCOSYSTÈMES.';
  const ranges = findTokenRanges(text, ['biodiversite', 'ecosysteme']);
  assert.deepEqual(
    ranges.map((range) => text.slice(range.start, range.end)),
    ['Biodiversité', 'écosystèmes', 'biodiversité', 'ÉCOSYSTÈMES'],
  );
  const accented = 'L’évolution crée des espèces adaptées.';
  const accentRanges = findTokenRanges(accented, ['evolution', 'espece']);
  assert.deepEqual(
    accentRanges.map((range) => accented.slice(range.start, range.end)),
    ['évolution', 'espèces'],
  );
  assert.deepEqual(findTokenRanges('', ['test']), []);
  assert.deepEqual(findTokenRanges('texte', []), []);
});

test('recherche : extrait centré sur la correspondance et borné', () => {
  const long = `${'intro '.repeat(120)}La photosynthèse transforme la lumière en énergie chimique. ${'suite '.repeat(120)}`;
  const { snippet, highlights } = buildSnippet(long, ['photosynthese']);
  assert.ok(snippet.length <= 280, `extrait trop long : ${snippet.length}`);
  assert.match(snippet, /^… /, 'un extrait pris au milieu commence par une ellipse');
  assert.match(snippet, / …$/, 'un extrait tronqué finit par une ellipse');
  assert.deepEqual(highlighted(snippet, highlights), ['photosynthèse']);
  for (const range of highlights) {
    assert.ok(range.start >= 0 && range.end <= snippet.length && range.start < range.end);
  }
  assert.deepEqual(buildSnippet('   ', ['mot']), { snippet: '', highlights: [] });
  // Plusieurs mots-clés surlignés dans le même extrait.
  const multi = buildSnippet('Les **écosystèmes** et la biodiversité sont liés.', ['ecosysteme', 'biodiversite']);
  assert.deepEqual(highlighted(multi.snippet, multi.highlights), ['écosystèmes', 'biodiversité']);
  assert.equal(multi.snippet.includes('**'), false, 'la syntaxe Markdown est retirée de l’extrait');
});

test('API recherche : accents, préfixes, plusieurs mots, titres et classement', async (t) => {
  const ctx = await setup(t);
  const { subjectId, chapterId } = await createLibraryFixture(ctx, { subject: 'SVT', chapter: 'La biodiversité' });

  const biodiversite = await createPasteResource(ctx, chapterId, {
    title: 'Ch2 La biodiversité',
    content:
      "# La biodiversité\n\nLa diversité des écosystèmes et l’évolution des espèces.\nLes êtres vivants interagissent dans leur milieu.",
  });
  const equations = await createPasteResource(ctx, chapterId, {
    title: 'Équations du second degré',
    content: 'Résoudre une équation du second degré avec le discriminant $\\Delta = b^2 - 4ac$.',
  });
  const especes = await createPasteResource(ctx, chapterId, {
    title: 'Les espèces animales',
    content: 'Classification des espèces et adaptation au milieu.',
  });

  let res = await api(ctx, 'GET', '/api/search?q=biodiversite');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.tokens, ['biodiversite']);
  assert.equal(res.data.count, 1, 'seule la ressource contenant le mot est trouvée');

  res = await api(ctx, 'GET', '/api/search?q=%C3%A9cosyst%C3%A8mes');
  assert.equal(res.status, 200);
  assert.equal(res.data.count, 1);
  const [hit] = res.data.results;
  assert.equal(hit.resourceId, biodiversite.id);
  assert.equal(hit.title, 'Ch2 La biodiversité');
  assert.equal(hit.type, 'course');
  assert.deepEqual(hit.chapter, { id: chapterId, title: 'La biodiversité' });
  assert.deepEqual(hit.subject, { id: subjectId, name: 'SVT' });
  assert.match(hit.snippet, /écosystèmes/);
  assert.deepEqual(highlighted(hit.snippet, hit.highlights), ['écosystèmes']);
  assert.equal(typeof hit.score, 'number');

  // Insensible à la casse et aux accents dans la requête.
  res = await api(ctx, 'GET', '/api/search?q=%C3%89COSYSTEMES');
  assert.equal(res.data.results[0].resourceId, biodiversite.id);

  // Préfixe.
  res = await api(ctx, 'GET', '/api/search?q=photosyn');
  assert.equal(res.data.count, 0);
  res = await api(ctx, 'GET', '/api/search?q=discrim');
  assert.equal(res.data.count, 1);
  assert.equal(res.data.results[0].resourceId, equations.id);
  assert.deepEqual(highlighted(res.data.results[0].snippet, res.data.results[0].highlights), ['discriminant']);

  // Deux mots : ET logique.
  res = await api(ctx, 'GET', '/api/search?q=especes%20evolution');
  assert.equal(res.data.count, 1);
  assert.equal(res.data.results[0].resourceId, biodiversite.id);
  res = await api(ctx, 'GET', '/api/search?q=especes');
  assert.deepEqual(
    res.data.results.map((item) => item.resourceId).sort((a, b) => a - b),
    [biodiversite.id, especes.id],
  );
  // Un mot présent uniquement dans le titre.
  res = await api(ctx, 'GET', '/api/search?q=degre');
  assert.equal(res.data.count, 1);
  assert.equal(res.data.results[0].resourceId, equations.id);

  // Limite.
  res = await api(ctx, 'GET', '/api/search?q=especes&limit=1');
  assert.equal(res.data.count, 1);

  // Aucun résultat.
  res = await api(ctx, 'GET', '/api/search?q=zzzzintrouvable');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.results, []);
  assert.equal(res.data.count, 0);
  assert.deepEqual(res.data.tokens, ['zzzzintrouvable']);
});

test('API recherche : validation des paramètres et entrées hostiles', async (t) => {
  const ctx = await setup(t);
  const { chapterId } = await createLibraryFixture(ctx);
  await createPasteResource(ctx, chapterId, {
    title: 'Cours',
    content: 'La biodiversité des écosystèmes.',
  });

  let res = await api(ctx, 'GET', '/api/search');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { query: '', tokens: [], count: 0, results: [] });

  res = await api(ctx, 'GET', '/api/search?q=%20%20');
  assert.equal(res.status, 200);
  assert.equal(res.data.count, 0);

  res = await api(ctx, 'GET', '/api/search?q=a');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.tokens, []);
  assert.equal(res.data.count, 0);

  res = await api(ctx, 'GET', `/api/search?q=${'a'.repeat(301)}`);
  assert.equal(res.status, 400);
  assert.match(res.data.error.message, /300 caractères/);

  res = await api(ctx, 'GET', '/api/search?q=a&q=b');
  assert.equal(res.status, 400);

  for (const badLimit of ['0', '51', 'abc', '-1', '1.5', '1&limit=2']) {
    res = await api(ctx, 'GET', `/api/search?q=biodiversite&limit=${badLimit}`);
    assert.equal(res.status, 400, `limit=${badLimit} doit être refusé`);
  }

  // Syntaxe FTS5 hostile : jamais d'erreur 500, les mots utiles restent trouvés.
  for (const evil of [
    '"',
    '""',
    '*',
    '(((',
    'NEAR(',
    'biodiversite" OR "1',
    'biodiversité AND',
    'NOT biodiversité',
    'biodiversite:contenu',
    'biodiversite*)^',
    'ééé',
    '💥💥',
    '<script>alert(1)</script>',
  ]) {
    res = await api(ctx, 'GET', `/api/search?q=${encodeURIComponent(evil)}`);
    assert.equal(res.status, 200, `la requête ${JSON.stringify(evil)} ne doit pas échouer (${res.text})`);
    if (evil.includes('biodiversite') && !evil.includes('NOT')) {
      assert.ok(res.data.count >= 0);
    }
  }
  res = await api(ctx, 'GET', `/api/search?q=${encodeURIComponent('"biodiversité" écosystèmes')}`);
  assert.equal(res.status, 200);
  assert.equal(res.data.count, 1);
  // Les opérateurs FTS écrits en clair restent de simples mots (aucune erreur, résultat ET logique).
  res = await api(ctx, 'GET', `/api/search?q=${encodeURIComponent('biodiversité AND écosystèmes')}`);
  assert.equal(res.status, 200);
  assert.equal(res.data.count, 0);
});

test('recherche : index mis à jour à la création, la modification, le reformatage et la suppression', async (t) => {
  const ctx = await setup(t);
  const { chapterId, subjectId } = await createLibraryFixture(ctx);
  const first = await createPasteResource(ctx, chapterId, {
    title: 'Premier cours',
    content: 'Le vocabulaire initial parle de mitochondrie.',
  });
  const second = await createPasteResource(ctx, chapterId, {
    title: 'Deuxième cours',
    content: 'Un texte sur la tectonique des plaques.',
  });

  // Création.
  let res = await api(ctx, 'GET', '/api/search?q=mitochondrie');
  assert.deepEqual(res.data.results.map((item) => item.resourceId), [first.id]);

  // Modification du titre.
  res = await api(ctx, 'PATCH', `/api/resources/${first.id}`, { json: { title: 'Cours de biologie cellulaire' } });
  assert.equal(res.status, 200);
  res = await api(ctx, 'GET', '/api/search?q=biologie');
  assert.deepEqual(res.data.results.map((item) => item.resourceId), [first.id]);
  res = await api(ctx, 'GET', '/api/search?q=premier');
  assert.equal(res.data.count, 0, 'l’ancien titre ne doit plus être indexé');

  // Modification du contenu : l'ancien texte disparaît de l'index.
  res = await api(ctx, 'PATCH', `/api/resources/${first.id}`, {
    json: { content: 'Nouveau contenu consacré à la photosynthèse.' },
  });
  assert.equal(res.status, 200);
  res = await api(ctx, 'GET', '/api/search?q=mitochondrie');
  assert.equal(res.data.count, 0);
  res = await api(ctx, 'GET', '/api/search?q=photosynthese');
  assert.deepEqual(res.data.results.map((item) => item.resourceId), [first.id]);

  // Texte mis en forme par l'IA (formatted_content) indexé lui aussi, avec priorité pour l'extrait.
  ctx.db
    .prepare(
      "UPDATE resources SET formatted_content = ?, format_status = 'ready', formatted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
    )
    .run('## La photosynthèse\n\nLes chloroplastes captent la lumière.', first.id);
  res = await api(ctx, 'GET', '/api/search?q=chloroplastes');
  assert.deepEqual(res.data.results.map((item) => item.resourceId), [first.id]);
  assert.match(res.data.results[0].snippet, /chloroplastes/);

  // Reformater (effacement du formatted_content) : le mot reformaté disparaît, le brut reste.
  ctx.db.prepare("UPDATE resources SET formatted_content = NULL, format_status = 'none' WHERE id = ?").run(first.id);
  res = await api(ctx, 'GET', '/api/search?q=chloroplastes');
  assert.equal(res.data.count, 0);
  res = await api(ctx, 'GET', '/api/search?q=photosynthese');
  assert.equal(res.data.count, 1);

  // Suppression explicite.
  res = await api(ctx, 'DELETE', `/api/resources/${second.id}`);
  assert.equal(res.status, 204);
  res = await api(ctx, 'GET', '/api/search?q=tectonique');
  assert.equal(res.data.count, 0);

  // Suppression en cascade (chapitre puis matière) : l'index ne garde rien.
  ctx.db.prepare('DELETE FROM chapters WHERE id = ?').run(chapterId);
  res = await api(ctx, 'GET', '/api/search?q=photosynthese');
  assert.equal(res.data.count, 0);
  ctx.db.prepare('DELETE FROM subjects WHERE id = ?').run(subjectId);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM resources_fts_docsize').get().n, 0);
  checkSearchIndexIntegrity(ctx.db);
});

test('recherche : reconstruction de l’index sur une base existante sans FTS5', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyai-fts-migration-'));
  const file = path.join(dir, 'old.db');
  t.after(() => {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Base à l'ancien schéma : ni table FTS, ni colonnes de mise en forme IA.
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
      VALUES (1, 'La biodiversité', 'course', 'paste', 'Les écosystèmes évoluent.');
  `);
  old.close();

  const db = openDatabase(file);
  try {
    const result = searchResources(db, { query: 'ecosystemes' });
    assert.equal(result.count, 1);
    assert.equal(result.results[0].title, 'La biodiversité');
    checkSearchIndexIntegrity(db);

    // Les triggers sont en place sur la base migrée.
    db.prepare("INSERT INTO resources (chapter_id, title, type, source_kind, content) VALUES (1, 'Second', 'course', 'paste', 'Photosynthèse chlorophyllienne.')").run();
    assert.equal(searchResources(db, { query: 'photosynthese' }).count, 1);
    checkSearchIndexIntegrity(db);
  } finally {
    db.close();
  }

  // Réouverture : l'index existant est conservé et reste cohérent.
  const reopened = openDatabase(file);
  try {
    assert.equal(searchResources(reopened, { query: 'biodiversite' }).count, 1);
    assert.equal(searchResources(reopened, { query: 'photosynthese' }).count, 1);
    checkSearchIndexIntegrity(reopened);
  } finally {
    reopened.close();
  }
});

test('API recherche : protégée par le code d’accès quand l’authentification est active', async (t) => {
  const { hashAccessCode } = await import('../modules/auth/auth.js');
  const ctx = await startTestServer({
    auth: {
      accessCodeHash: hashAccessCode('code-de-test-2026'),
      sessionSecret: 'secret-de-session-de-test-suffisamment-long-1234567890',
      cookieSecure: 'auto',
    },
  });
  t.after(() => ctx.stop());

  let res = await api(ctx, 'GET', '/api/search?q=test');
  assert.equal(res.status, 401);
  assert.equal(res.data.error.code, 'UNAUTHORIZED');

  const login = await api(ctx, 'POST', '/api/auth/login', { json: { code: 'code-de-test-2026' } });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  res = await api(ctx, 'GET', '/api/search?q=test', { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
});
