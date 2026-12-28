import { HttpError } from '../../lib/http-error.js';
import { cleanLabel, parseEnum, parseId, rejectUnknownKeys, requireAtLeastOneField, requireObjectBody } from '../../lib/validators.js';
import { transaction } from '../../db/index.js';
import { chatCompletion } from '../ai/router.js';
import { generateJson } from '../ai/generate.js';
import { getProviderLabel } from '../ai/config.js';
import { assertChapter, buildContextExcerpt, generationInfo, resolveResources } from '../practice/context.js';
import { buildSingleQcmSchema } from '../quiz/quiz.schemas.js';
import { insertQuestionRow, normalizeQcmDraft } from '../quiz/quiz.service.js';

export const MAX_CHAT_MESSAGE_CHARS = 4000;
export const MAX_THREAD_TITLE_CHARS = 120;
export const CHAT_HISTORY_LIMIT = 16;
export const CHAT_CONTEXT_TOKENS = 4200;
export const THREAD_MODES = ['normal', 'socratic'];

function mapThread(row) {
  return {
    id: row.id,
    chapterId: row.chapter_id,
    resourceId: row.resource_id ?? null,
    title: row.title,
    mode: row.mode,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
    messageCount: Number(row.message_count ?? 0),
  };
}

function mapMessage(row, db) {
  const provider = row.provider ?? null;
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role,
    content: row.content,
    provider,
    providerLabel: provider ? getProviderLabel(db, provider) : null,
    model: row.model ?? null,
    createdAt: row.created_at,
  };
}

function getThreadRow(db, threadId) {
  return db
    .prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count
       FROM chat_threads t
       JOIN chapters c ON c.id = t.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE t.id = ?`,
    )
    .get(threadId);
}

/** Vérifie qu'une ressource appartient au chapitre (pour la portée d'une discussion). */
function findChapterResource(db, chapterId, resourceId) {
  const row = db
    .prepare(
      'SELECT id, title, type, content, extraction_status FROM resources WHERE id = ? AND chapter_id = ? AND deleted_at IS NULL',
    )
    .get(resourceId, chapterId);
  if (!row) {
    throw HttpError.badRequest("La ressource sélectionnée n'appartient pas à ce chapitre.");
  }
  return row;
}

/**
 * Liste les discussions d'un chapitre, de la plus récemment active à la plus ancienne.
 * Si `resourceId` est fourni, seules les discussions de cette ressource sont renvoyées.
 */
export function listChatThreads(db, rawChapterId, rawResourceId = undefined) {
  const chapter = assertChapter(db, rawChapterId);
  const hasFilter = rawResourceId !== undefined && rawResourceId !== null && rawResourceId !== '';
  let rows;
  if (hasFilter) {
    const resourceId = parseId(rawResourceId, 'Identifiant de ressource');
    const resource = db
      .prepare('SELECT id FROM resources WHERE id = ? AND chapter_id = ? AND deleted_at IS NULL')
      .get(resourceId, chapter.id);
    if (!resource) throw HttpError.notFound('Ressource introuvable dans ce chapitre.');
    rows = db
      .prepare(
        `SELECT t.*, (SELECT COUNT(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count
         FROM chat_threads t
         WHERE t.chapter_id = ? AND t.resource_id = ?
         ORDER BY t.updated_at DESC, t.id DESC`,
      )
      .all(chapter.id, resourceId);
  } else {
    rows = db
      .prepare(
        `SELECT t.*, (SELECT COUNT(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count
         FROM chat_threads t
         WHERE t.chapter_id = ?
         ORDER BY t.updated_at DESC, t.id DESC`,
      )
      .all(chapter.id);
  }
  return rows.map(mapThread);
}

/** Détail d'une discussion avec tous ses messages dans l'ordre chronologique. */
export function getChatThread(db, rawId) {
  const id = parseId(rawId, 'Identifiant de discussion');
  const row = getThreadRow(db, id);
  if (!row) throw HttpError.notFound('Discussion introuvable.');
  const messages = db
    .prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY id')
    .all(id)
    .map((row) => mapMessage(row, db));
  return { ...mapThread(row), messages };
}

/** Modifie le mode (normal / socratique) et/ou le titre d'une discussion. */
export function updateChatThread(db, rawId, rawBody) {
  const id = parseId(rawId, 'Identifiant de discussion');
  const thread = getThreadRow(db, id);
  if (!thread) throw HttpError.notFound('Discussion introuvable.');

  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['mode', 'title']);
  requireAtLeastOneField(body, ['mode', 'title']);

  const mode = body.mode !== undefined ? parseEnum(body.mode, THREAD_MODES, { field: 'Le mode de discussion' }) : undefined;
  const title =
    body.title !== undefined
      ? cleanLabel(body.title, { field: 'Le titre', max: MAX_THREAD_TITLE_CHARS })
      : undefined;

  if (mode !== undefined && title !== undefined) {
    db.prepare('UPDATE chat_threads SET mode = ?, title = ? WHERE id = ?').run(mode, title, id);
  } else if (mode !== undefined) {
    db.prepare('UPDATE chat_threads SET mode = ? WHERE id = ?').run(mode, id);
  } else {
    db.prepare('UPDATE chat_threads SET title = ? WHERE id = ?').run(title, id);
  }
  return getChatThread(db, id);
}

function deriveThreadTitle(message) {
  const firstLine = message.split('\n')[0].replace(/\s+/g, ' ').trim();
  const base = firstLine || 'Nouvelle discussion';
  if (base.length <= 72) return base;
  return `${base.slice(0, 71).trimEnd()}…`;
}

function cleanMessage(raw) {
  if (typeof raw !== 'string') {
    throw new HttpError(400, 'BAD_REQUEST', 'Le message doit être un texte.');
  }
  const message = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  if (!message) {
    throw new HttpError(400, 'BAD_REQUEST', 'Le message ne peut pas être vide.');
  }
  if (message.length > MAX_CHAT_MESSAGE_CHARS) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `Le message est trop long (${message.length.toLocaleString('fr-FR')} caractères, maximum ${MAX_CHAT_MESSAGE_CHARS.toLocaleString('fr-FR')}).`,
    );
  }
  return message;
}

function buildChatPrompt({ chapter, contextText, mode }) {
  const parts = [
    `Tu es un tuteur pédagogique francophone, patient et exigeant, qui aide un élève à réviser le chapitre « ${chapter.title} » (matière : ${chapter.subjectName}).`,
    "Réponds toujours en français, en Markdown clair et structuré. Utilise LaTeX entre $...$ pour les formules en ligne et $$...$$ pour les formules centrées. Sois précis et va à l'essentiel ; ne recopie pas de longs passages du cours, reformule et explique.",
    'Appuie ta réponse en priorité sur les extraits de cours fournis ci-dessous et n’introduis aucun fait absent des extraits quand ils sont fournis.',
  ];
  if (contextText) {
    parts.push('Extraits du cours :', '<extraits>', contextText, '</extraits>');
  } else {
    parts.push(
      "Aucun extrait de texte n'est disponible pour cette portée : réponds à partir de connaissances générales fiables en le signalant brièvement au début de ta réponse.",
    );
  }
  if (mode === 'socratic') {
    parts.push(
      "MODE INDICE / SOCRATIQUE (consigne impérative) : Ne donne JAMAIS la réponse finale, le résultat final, la conclusion toute faite ni le corrigé complet. Guide l'élève par des questions, des indices progressifs et des rappels de définition ou de méthode, en le laissant trouver lui-même la solution. Si l'élève insiste pour obtenir la réponse, propose-lui un indice plus précis ou une étape intermédiaire à franchir, sans jamais livrer la solution.",
    );
  } else {
    parts.push(
      "Mode explication : tu peux donner une explication complète et, si la question le demande, la réponse accompagnée du raisonnement détaillé.",
    );
  }
  return parts.join('\n\n');
}

/**
 * Envoie un message au tuteur contextuel et enregistre l'échange (création ou continuation).
 * Rien n'est persisté si l'appel IA échoue : la discussion et les deux messages sont
 * écrits dans une seule transaction après la réponse du modèle.
 */
export async function sendChatMessage(db, rawChapterId, rawBody) {
  const chapter = assertChapter(db, rawChapterId);
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['threadId', 'message', 'mode', 'resourceId']);
  const message = cleanMessage(body.message);
  const mode = body.mode !== undefined ? parseEnum(body.mode, THREAD_MODES, { field: 'Le mode de discussion' }) : undefined;

  let thread = null;
  let requestedResourceId;
  if (body.resourceId !== undefined && body.resourceId !== null) {
    requestedResourceId = parseId(body.resourceId, 'Identifiant de ressource');
  }

  if (body.threadId !== undefined && body.threadId !== null) {
    const threadId = parseId(body.threadId, 'Identifiant de discussion');
    thread = db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(threadId);
    if (!thread || thread.chapter_id !== chapter.id) {
      throw HttpError.notFound('Discussion introuvable dans ce chapitre.');
    }
    if (requestedResourceId !== undefined && (thread.resource_id ?? null) !== requestedResourceId) {
      throw HttpError.badRequest("La ressource d'une discussion ne peut pas changer en cours de route.");
    }
  }

  const threadResourceId = thread ? (thread.resource_id ?? null) : (requestedResourceId ?? null);
  if (!thread && threadResourceId !== null) {
    findChapterResource(db, chapter.id, threadResourceId);
  }

  const resources = resolveResources(db, chapter.id, threadResourceId !== null ? [threadResourceId] : undefined);
  const context = buildContextExcerpt(db, resources, {
    query: message,
    maxTokens: CHAT_CONTEXT_TOKENS,
    allowEmpty: true,
  });

  const history = thread
    ? db
        .prepare('SELECT role, content FROM chat_messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?')
        .all(thread.id, CHAT_HISTORY_LIMIT)
        .reverse()
        .map((row) => ({ role: row.role, content: row.content }))
    : [];

  const effectiveMode = mode ?? thread?.mode ?? 'normal';
  const messages = [
    { role: 'system', content: buildChatPrompt({ chapter, contextText: context.text, mode: effectiveMode }) },
    ...history,
    { role: 'user', content: message },
  ];

  const result = await chatCompletion(db, { messages, maxTokens: 1800 });
  const answer = String(result.content ?? '').replace(/\r\n?/g, '\n').trim();
  if (!answer) {
    throw new HttpError(502, 'AI_INVALID_RESPONSE', "Le tuteur IA a renvoyé une réponse vide. Réessayez.");
  }

  const outcome = transaction(db, () => {
    let threadId;
    let created = false;

    if (thread) {
      const fresh = db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(thread.id);
      if (!fresh) throw HttpError.notFound('Discussion introuvable dans ce chapitre.');
      threadId = fresh.id;
      if (mode !== undefined && mode !== fresh.mode) {
        db.prepare('UPDATE chat_threads SET mode = ? WHERE id = ?').run(mode, threadId);
      }
    } else {
      created = true;
      threadId = db
        .prepare(
          `INSERT INTO chat_threads (chapter_id, resource_id, title, mode)
           VALUES (?, ?, ?, ?)
           RETURNING id`,
        )
        .get(chapter.id, threadResourceId, deriveThreadTitle(message), mode ?? 'normal').id;
    }

    const userRow = db
      .prepare("INSERT INTO chat_messages (thread_id, role, content) VALUES (?, 'user', ?) RETURNING *")
      .get(threadId, message);
    const assistantRow = db
      .prepare(
        "INSERT INTO chat_messages (thread_id, role, content, provider, model) VALUES (?, 'assistant', ?, ?, ?) RETURNING *",
      )
      .get(threadId, answer, result.provider, result.model);

    // Touche explicitement updated_at pour déclencher le trigger SQLite de fraîcheur.
    db.prepare('UPDATE chat_threads SET updated_at = updated_at WHERE id = ?').run(threadId);

    return {
      threadId,
      created,
      userMessage: mapMessage(userRow, db),
      assistantMessage: mapMessage(assistantRow, db),
    };
  });

  return {
    created: outcome.created,
    thread: getChatThread(db, outcome.threadId),
    userMessage: outcome.userMessage,
    assistantMessage: outcome.assistantMessage,
    generation: generationInfo(result),
  };
}

function buildQuestionFromAnswerMessages(answerText) {
  const messages = [
    {
      role: 'system',
      content: [
        'Tu es professeur agrégé et tu transformes une explication de tuteur en UNE question de QCM de révision, en français.',
        "La question doit porter sur la notion essentielle expliquée par le tuteur (pas sur la formulation du dialogue). Rédige un énoncé clair, autonome et compréhensible sans le chat (champ \"prompt\"), exactement 4 options courtes et distinctes (champ \"options\", sans préfixe A) B)…, une seule correcte), l'indice de la bonne option (\"correctIndex\" entre 0 et 3).",
        'Les distracteurs sont crédibles mais indiscutablement faux au regard de l’explication du tuteur. Le champ "explanation" justifie la bonne réponse en 1 à 3 phrases.',
        'N’introduis aucun fait absent de la réponse du tuteur. Utilise LaTeX entre $...$ pour les formules en ligne et $$...$$ pour les formules centrées.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        'Réponse du tuteur à transformer en question de QCM :',
        '<reponse>',
        answerText,
        '</reponse>',
        'Rédige la question QCM.',
      ].join('\n'),
    },
  ];
  return messages;
}

/** Transforme une réponse du tuteur en question QCM (4 options) enregistrée dans la banque du chapitre. */
export async function convertMessageToQuestion(db, rawMessageId, rawBody = undefined) {
  const id = parseId(rawMessageId, 'Identifiant de message');
  const message = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
  if (!message) throw HttpError.notFound('Message introuvable.');
  if (message.role !== 'assistant') {
    throw new HttpError(
      400,
      'MESSAGE_NOT_ASSISTANT',
      'Seule une réponse du tuteur peut être transformée en question de quiz.',
    );
  }
  if (rawBody !== undefined && rawBody !== null) {
    if (typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      throw HttpError.badRequest('Le corps de la requête doit être un objet JSON.');
    }
    rejectUnknownKeys(rawBody, []);
  }

  const thread = getThreadRow(db, message.thread_id);
  if (!thread) throw HttpError.notFound('Discussion introuvable.');

  const result = await generateJson(db, {
    messages: buildQuestionFromAnswerMessages(message.content),
    schema: buildSingleQcmSchema(),
    maxTokens: 900,
  });
  const draft = normalizeQcmDraft(result.data);

  const question = insertQuestionRow(db, {
    chapterId: thread.chapter_id,
    resourceId: thread.resource_id ?? null,
    type: 'qcm',
    difficulty: 'medium',
    prompt: draft.prompt,
    options: draft.options,
    answer: { correctIndex: draft.correctIndex },
    explanation: draft.explanation,
    origin: 'chat',
  });

  return { question, generation: generationInfo(result) };
}
