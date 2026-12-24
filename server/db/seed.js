import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH, ROOT_DIR, UPLOADS_DIR } from '../config.js';
import { ensureDataDirs, openDatabase, removeDatabaseFiles, transaction } from './index.js';
import { buildDefaultAiSettings } from '../modules/ai/config.js';
import { buildChunkRows } from '../modules/resources/chunking.js';

const SEED_DIR = path.join(ROOT_DIR, 'server', 'db', 'seed');

const USAGE = `Usage : node server/db/seed.js [--reset]

  --reset   supprime data/app.db (et ses fichiers WAL/SHM) puis recrée un seed propre
  --help    affiche cette aide

Sans option, le seed est idempotent : il met à jour les éléments de démonstration
sans toucher au reste de la base ni aux réglages IA existants.`;

const SEED = [
  {
    subject: 'Mathématiques',
    chapter: 'Suites et dérivation',
    resource: {
      title: 'TD — Suites et dérivation',
      type: 'exercises',
      sourceFile: 'maths-td-suites-derivation.md',
      storedFilename: 'seed-maths-td-suites-derivation.md',
    },
  },
  {
    subject: 'Histoire-Géographie',
    chapter: 'La Révolution française (1789-1799)',
    resource: {
      title: 'Cours — La Révolution française',
      type: 'course',
      sourceFile: 'histoire-cours-revolution-francaise.md',
      storedFilename: 'seed-histoire-cours-revolution-francaise.md',
    },
  },
];

function parseArgs(argv) {
  const known = new Set(['--reset', '--help', '-h']);
  const unknown = argv.filter((arg) => !known.has(arg));
  if (unknown.length > 0) {
    throw new Error(`Option inconnue : ${unknown.join(', ')}. Utilisez --help pour l'aide.`);
  }
  return {
    reset: argv.includes('--reset'),
    help: argv.includes('--help') || argv.includes('-h'),
  };
}

function seed(db) {
  const upsertSubject = db.prepare(`
    INSERT INTO subjects (name, position) VALUES (?, ?)
    ON CONFLICT (name) DO UPDATE SET name = excluded.name
    RETURNING id
  `);
  const upsertChapter = db.prepare(`
    INSERT INTO chapters (subject_id, title, position) VALUES (?, ?, ?)
    ON CONFLICT (subject_id, title) DO UPDATE SET title = excluded.title
    RETURNING id
  `);
  const upsertResource = db.prepare(`
    INSERT INTO resources (
      chapter_id, title, type, source_kind, original_filename, stored_filename,
      mime_type, file_size, content, extraction_status, position
    ) VALUES (?, ?, ?, 'seed', ?, ?, 'text/markdown', ?, ?, 'ready', ?)
    ON CONFLICT (chapter_id, title) DO UPDATE SET
      type = excluded.type,
      source_kind = 'seed',
      original_filename = excluded.original_filename,
      stored_filename = excluded.stored_filename,
      mime_type = excluded.mime_type,
      file_size = excluded.file_size,
      content = excluded.content,
      extraction_status = 'ready',
      extraction_error = NULL
    RETURNING id
  `);
  const deleteChunks = db.prepare('DELETE FROM resource_chunks WHERE resource_id = ?');
  const insertChunk = db.prepare(
    'INSERT INTO resource_chunks (resource_id, chunk_index, content, token_estimate) VALUES (?, ?, ?, ?)',
  );
  const insertSettings = db.prepare(`
    INSERT INTO settings (key, value) VALUES ('ai', ?)
    ON CONFLICT (key) DO NOTHING
  `);

  return transaction(db, () => {
    const summary = [];

    for (const [subjectIndex, entry] of SEED.entries()) {
      const subjectId = upsertSubject.get(entry.subject, subjectIndex).id;
      const chapterId = upsertChapter.get(subjectId, entry.chapter, 0).id;

      const sourcePath = path.join(SEED_DIR, entry.resource.sourceFile);
      const markdown = fs.readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n').trimEnd();
      const content = `${markdown}\n`;
      const targetPath = path.join(UPLOADS_DIR, entry.resource.storedFilename);
      fs.writeFileSync(targetPath, content, 'utf8');
      const fileSize = Buffer.byteLength(content, 'utf8');

      const resourceId = upsertResource.get(
        chapterId,
        entry.resource.title,
        entry.resource.type,
        entry.resource.sourceFile,
        entry.resource.storedFilename,
        fileSize,
        content,
        0,
      ).id;

      // Découpage pour l'ancrage documentaire (même logique que les imports).
      deleteChunks.run(resourceId);
      const chunks = buildChunkRows(content);
      for (const chunk of chunks) {
        insertChunk.run(resourceId, chunk.chunkIndex, chunk.content, chunk.tokenEstimate);
      }

      summary.push({
        subjectId,
        chapterId,
        resourceId,
        subject: entry.subject,
        chapter: entry.chapter,
        title: entry.resource.title,
        type: entry.resource.type,
        storedFilename: entry.resource.storedFilename,
        fileSize,
        chunkCount: chunks.length,
      });
    }

    insertSettings.run(JSON.stringify(buildDefaultAiSettings(), null, 2));

    return summary;
  });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }

  console.log(`Base SQLite : ${DB_PATH}`);

  if (args.reset) {
    removeDatabaseFiles();
    console.log('Base existante supprimée (app.db, WAL, SHM).');
  }

  ensureDataDirs();

  let db;
  try {
    db = openDatabase();
    const summary = seed(db);

    for (const item of summary) {
      console.log(
        `  #${item.subjectId} ${item.subject} > ${item.chapter} > ${item.title} [${item.type}] (${item.fileSize} octets, ${item.chunkCount} extraits)`,
      );
    }
    console.log(`Seed terminé : ${summary.length} matières, ${summary.length} chapitres, ${summary.length} ressources.`);
    console.log(`Fichiers sources copiés dans : ${UPLOADS_DIR}`);
    console.log("Réglages IA par défaut : présents dans la table settings (clé 'ai').");
  } finally {
    db?.close();
  }
}

try {
  main();
} catch (error) {
  console.error(`Échec du seed : ${error.message}`);
  process.exitCode = 1;
}
