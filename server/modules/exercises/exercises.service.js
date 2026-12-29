import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../../lib/http-error.js';
import { parseEnum, parseId, rejectUnknownKeys, requireObjectBody } from '../../lib/validators.js';
import { transaction } from '../../db/index.js';
import { generateJson } from '../ai/generate.js';
import { getProviderLabel, hasVisionProvider } from '../ai/config.js';
import { XP, getGamificationSummary, grantXp } from '../gamification/gamification.service.js';
import {
  assertChapter,
  buildContextExcerpt,
  generationInfo,
  resolveResources,
} from '../practice/context.js';
import { attachExercisePassages } from '../practice/passages.js';
import { removeStoredFilesIfUnused, resolveStoredPath } from '../resources/stored-files.js';
import { detectFileKind, sanitizeOriginalFilename } from '../resources/text-extraction.js';
import { EXERCISE_GENERATION_SCHEMA, GRADING_SCHEMA } from './exercises.schemas.js';

export const MAX_ANSWER_CHARS = 12_000;
export const MAX_FOCUS_ERRORS = 10;
export const MAX_FOCUS_ERROR_CHARS = 500;

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const DIFFICULTY_LABELS = { easy: 'facile', medium: 'moyen', hard: 'difficile' };

const DIFFICULTY_GUIDANCE = {
  easy: "Niveau facile : application directe d'une notion du cours, en une à deux étapes, avec 1 à 2 questions.",
  medium: 'Niveau moyen : mobilise deux notions ou deux étapes de raisonnement, avec 2 à 3 questions.',
  hard: 'Niveau difficile : raisonnement en plusieurs étapes, cas à discuter ou rédaction, avec 3 à 4 questions.',
};

const RESOURCE_TYPE_LABELS = {
  course: 'cours',
  exercises: 'exercices',
  method_sheet: 'fiches méthode',
  exam: "sujets d'examen",
};

// ── Mapping ─────────────────────────────────────────────────────────────────

function parseGrading(text) {
  if (typeof text !== 'string' || !text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function mapSubmission(row, db, exercise = null) {
  const hasImage = Boolean(row.answer_image);
  const grading = row.grading_json ? parseGrading(row.grading_json) : null;
  let coursePassages = [];
  if (grading && exercise && Array.isArray(grading.erreurs) && grading.erreurs.length > 0) {
    coursePassages = attachExercisePassages(db, {
      chapterId: exercise.chapter_id,
      resourceId: exercise.resource_id ?? null,
      exerciseTitle: exercise.title ?? '',
      errors: grading.erreurs,
    });
  }
  return {
    id: row.id,
    exerciseId: row.exercise_id,
    answerText: row.answer_text ?? '',
    hasImage,
    imageUrl: hasImage ? `/api/exercise-submissions/${row.id}/image` : null,
    grade: row.grade ?? null,
    grading,
    coursePassages,
    provider: row.provider ?? null,
    providerLabel: row.provider ? getProviderLabel(db, row.provider) : null,
    model: row.model ?? null,
    createdAt: row.created_at,
  };
}

function mapExerciseRow(row, submissions = null) {
  const latest = submissions && submissions.length > 0 ? submissions[0] : null;
  return {
    id: row.id,
    chapterId: row.chapter_id,
    resourceId: row.resource_id ?? null,
    parentExerciseId: row.parent_exercise_id ?? null,
    title: row.title,
    statement: row.statement,
    difficulty: row.difficulty,
    origin: row.origin,
    createdAt: row.created_at,
    ...(submissions
      ? { submissionsCount: submissions.length, latestSubmission: latest ? { id: latest.id, grade: latest.grade, createdAt: latest.createdAt } : null }
      : {
          submissionsCount: row.submissions_count ?? 0,
          latestSubmission: row.latest_submission_id
            ? { id: row.latest_submission_id, grade: row.latest_submission_grade ?? null, createdAt: row.latest_submission_created_at }
            : null,
        }),
  };
}

export function getExercise(db, rawId) {
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT e.* FROM exercises e
       JOIN chapters c ON c.id = e.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE e.id = ?`,
    )
    .get(id);
  if (!row) throw HttpError.notFound('Exercice introuvable.');
  const submissions = db
    .prepare('SELECT * FROM exercise_submissions WHERE exercise_id = ? ORDER BY created_at DESC, id DESC')
    .all(id)
    .map((submissionRow) => mapSubmission(submissionRow, db, row));
  return { ...mapExerciseRow(row, submissions), submissions };
}

/** Supprime un exercice, ses copies et les photos de brouillon devenues inutiles. */
export function deleteExercise(db, uploadsDir, rawId) {
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT e.id FROM exercises e
       JOIN chapters c ON c.id = e.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE e.id = ?`,
    )
    .get(id);
  if (!row) throw HttpError.notFound('Exercice introuvable.');

  const images = db
    .prepare(
      'SELECT answer_image AS name FROM exercise_submissions WHERE exercise_id = ? AND answer_image IS NOT NULL',
    )
    .all(id)
    .map((entry) => entry.name);

  db.prepare('DELETE FROM exercises WHERE id = ?').run(id);
  removeStoredFilesIfUnused(db, uploadsDir, images);
}

export function listExercises(db, rawChapterId) {
  const chapter = assertChapter(db, rawChapterId);
  const rows = db
    .prepare(
      `SELECT e.*,
              (SELECT COUNT(*) FROM exercise_submissions s WHERE s.exercise_id = e.id) AS submissions_count,
              (SELECT s.id FROM exercise_submissions s WHERE s.exercise_id = e.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1) AS latest_submission_id,
              (SELECT s.grade FROM exercise_submissions s WHERE s.exercise_id = e.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1) AS latest_submission_grade,
              (SELECT s.created_at FROM exercise_submissions s WHERE s.exercise_id = e.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1) AS latest_submission_created_at
       FROM exercises e
       WHERE e.chapter_id = ?
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT 50`,
    )
    .all(chapter.id);
  return rows.map((row) => mapExerciseRow(row));
}

// ── Invites ─────────────────────────────────────────────────────────────────

function describeResourceMix(resources) {
  const counts = new Map();
  for (const resource of resources) {
    counts.set(resource.type, (counts.get(resource.type) ?? 0) + 1);
  }
  const total = resources.length || 1;
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const dominant = sorted[0]?.[0];
  const guidance = {
    course:
      "Les ressources sont majoritairement des cours : propose un exercice d'application directe des notions et méthodes du cours.",
    exercises:
      "Les ressources sont majoritairement des exercices : propose un exercice du même type et des mêmes méthodes que ceux des extraits, mais avec des valeurs, des données ou des objets nouveaux.",
    method_sheet:
      "Les ressources sont majoritairement des fiches méthode : propose un exercice dont la résolution mobilise explicitement la méthode décrite dans les extraits.",
    exam:
      "Les ressources sont majoritairement des sujets d'examen : propose un exercice ou une partie d'épreuve du même format et du même niveau d'exigence, avec des données nouvelles.",
  };
  if (dominant && counts.get(dominant) / total >= 0.6) return guidance[dominant];
  const present = sorted.map(([type]) => RESOURCE_TYPE_LABELS[type] ?? type).join(', ');
  return `Les ressources mélangent plusieurs types (${present}) : choisis le format d'exercice le plus fidèle aux documents fournis.`;
}

function buildExerciseGenerationMessages({ chapter, resources, difficulty, contextText }) {
  const system = [
    'Tu es professeur agrégé et tu conçois des exercices d’application en français pour un élève.',
    `À partir des extraits de cours fournis, rédige UN exercice inédit (jamais recopié mot pour mot des extraits) sur le chapitre « ${chapter.title} » (matière : ${chapter.subjectName}), de niveau ${DIFFICULTY_LABELS[difficulty]}.`,
    describeResourceMix(resources),
    DIFFICULTY_GUIDANCE[difficulty],
    "L'énoncé (champ \"statement\") doit être entièrement autoportant : toutes les données nécessaires sont fournies et aucune référence aux extraits, au cours ou à un document n'y figure. Rédige-le en Markdown avec des questions numérotées et LaTeX entre $...$ (en ligne) ou $$...$$ (centré). N'inclus ni corrigé, ni réponse, ni indication de méthode.",
    'Le titre (champ "title") est court (3 à 10 mots), précis et en français.',
    "Fonde l'exercice sur les notions réellement présentes dans les extraits ; n'introduis aucune notion absente du cours.",
  ].join('\n');

  const user = [
    `Chapitre : ${chapter.title}`,
    `Matière : ${chapter.subjectName}`,
    'Extraits du cours :',
    '<extraits>',
    contextText,
    '</extraits>',
    `Rédige maintenant l'exercice d'application inédit (niveau ${DIFFICULTY_LABELS[difficulty]}).`,
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function cleanGeneratedExercise(data) {
  const title = String(data?.title ?? '').replace(/\s+/g, ' ').trim();
  const statement = String(data?.statement ?? '').replace(/\r\n?/g, '\n').trim();
  if (!title || !statement) {
    throw new HttpError(
      502,
      'AI_INVALID_JSON',
      "L'IA a produit un exercice inexploitable (titre ou énoncé vide après nettoyage). Réessayez la génération.",
    );
  }
  return { title: title.slice(0, 160), statement };
}

// ── Génération ──────────────────────────────────────────────────────────────

/** Génère un exercice inédit adapté aux ressources sélectionnées. */
export async function createExercise(db, rawChapterId, rawBody) {
  const chapter = assertChapter(db, rawChapterId);
  const body = requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['resourceIds', 'difficulty']);
  const difficulty = parseEnum(body.difficulty, DIFFICULTIES, { field: 'La difficulté' });

  const resources = resolveResources(db, chapter.id, body.resourceIds);
  if (resources.length === 0) {
    throw new HttpError(
      422,
      'NO_RESOURCES',
      "Ce chapitre ne contient aucune ressource : importez un cours pour générer un exercice.",
    );
  }
  const context = buildContextExcerpt(db, resources, { query: '', maxTokens: 5000, allowEmpty: false });
  const messages = buildExerciseGenerationMessages({
    chapter,
    resources,
    difficulty,
    contextText: context.text,
  });
  const result = await generateJson(db, {
    messages,
    schema: EXERCISE_GENERATION_SCHEMA,
    temperature: 0.1,
    maxTokens: 4000,
  });
  const { title, statement } = cleanGeneratedExercise(result.data);
  const resourceId = resources.length === 1 ? resources[0].id : null;

  const id = db
    .prepare(
      `INSERT INTO exercises (chapter_id, resource_id, title, statement, difficulty, origin)
       VALUES (?, ?, ?, ?, ?, 'ai')
       RETURNING id`,
    )
    .get(chapter.id, resourceId, title, statement, difficulty).id;

  return { ...getExercise(db, id), generation: generationInfo(result) };
}

function cleanFocusText(text) {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Valide `focusErrors` (texte multiligne ou liste de textes) : max 10 erreurs de 500 caractères. */
export function normalizeFocusErrors(raw) {
  let items;
  if (raw === undefined || raw === null) return [];
  if (typeof raw === 'string') {
    items = raw.split(/\r?\n/);
  } else if (Array.isArray(raw)) {
    items = raw.map((item) => {
      if (typeof item !== 'string') {
        throw HttpError.badRequest('Chaque erreur ciblée doit être un texte.');
      }
      return item;
    });
  } else {
    throw HttpError.badRequest('Le champ « focusErrors » doit être une liste de textes ou un texte.');
  }
  const cleaned = items.map(cleanFocusText).filter(Boolean);
  if (cleaned.length > MAX_FOCUS_ERRORS) {
    throw HttpError.badRequest(`Maximum ${MAX_FOCUS_ERRORS} erreurs ciblées.`);
  }
  if (cleaned.some((item) => item.length > MAX_FOCUS_ERROR_CHARS)) {
    throw HttpError.badRequest(
      `Chaque erreur ciblée ne doit pas dépasser ${MAX_FOCUS_ERROR_CHARS} caractères.`,
    );
  }
  return cleaned;
}

function previousErrorsAsFocus(db, exerciseId) {
  const row = db
    .prepare(
      `SELECT grading_json FROM exercise_submissions
       WHERE exercise_id = ? AND grading_json IS NOT NULL
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .get(exerciseId);
  const grading = row ? parseGrading(row.grading_json) : null;
  if (!grading || !Array.isArray(grading.erreurs)) return [];
  return grading.erreurs
    .slice(0, MAX_FOCUS_ERRORS)
    .map((item) =>
      `${item.type === 'oubli' ? 'Oubli' : 'Erreur'} : ${cleanFocusText(item.description)}${
        item.conseil ? ` — Conseil : ${cleanFocusText(item.conseil)}` : ''
      }`.slice(0, MAX_FOCUS_ERROR_CHARS),
    );
}

/**
 * Génère un exercice similaire ciblant les erreurs détectées (`focusErrors`),
 * ou à défaut les erreurs du dernier corrigé de l'exercice parent.
 */
export async function createSimilarExercise(db, rawExerciseId, rawBody) {
  const parentId = parseId(rawExerciseId);
  const parent = db
    .prepare(
      `SELECT e.* FROM exercises e
       JOIN chapters c ON c.id = e.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE e.id = ?`,
    )
    .get(parentId);
  if (!parent) throw HttpError.notFound('Exercice introuvable.');

  const body = rawBody === undefined || rawBody === null ? {} : requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['focusErrors']);
  let focusErrors = normalizeFocusErrors(body.focusErrors);
  if (focusErrors.length === 0) focusErrors = previousErrorsAsFocus(db, parentId);

  const chapter = db
    .prepare(
      `SELECT c.id, c.title, c.subject_id AS subjectId, s.name AS subjectName
       FROM chapters c JOIN subjects s ON s.id = c.subject_id
       WHERE c.id = ? AND c.deleted_at IS NULL AND s.deleted_at IS NULL`,
    )
    .get(parent.chapter_id);
  if (!chapter) throw HttpError.notFound('Chapitre introuvable.');

  let resources = [];
  if (parent.resource_id) {
    resources = db
      .prepare(
        `SELECT id, title, type, content, extraction_status FROM resources
         WHERE id = ? AND chapter_id = ? AND deleted_at IS NULL`,
      )
      .all(parent.resource_id, parent.chapter_id);
  }
  if (resources.length === 0) {
    resources = resolveResources(db, parent.chapter_id, undefined).map((resource) => {
      const full = db
        .prepare('SELECT content FROM resources WHERE id = ? AND deleted_at IS NULL')
        .get(resource.id);
      return { ...resource, content: full?.content ?? '' };
    });
  }
  const query = `${parent.statement}\n${focusErrors.join('\n')}`;
  const context = buildContextExcerpt(db, resources, { query, maxTokens: 3500, allowEmpty: true });

  const focusBlock =
    focusErrors.length > 0
      ? focusErrors.map((item, index) => `${index + 1}. ${item}`).join('\n')
      : 'Aucune erreur précise fournie : reprends les points essentiels et les difficultés de l’exercice d’origine.';

  const system = [
    'Tu es professeur agrégé et tu conçois un exercice de remédiation en français.',
    `Un élève a échoué sur l'exercice d'origine ci-dessous (niveau ${DIFFICULTY_LABELS[parent.difficulty] ?? parent.difficulty}). Crée un NOUVEL exercice inédit de même difficulté qui cible précisément les erreurs et oublis listés.`,
    "Garde la même notion, le même type de raisonnement et le même format général que l'exercice d'origine, mais change les valeurs, les données, les objets ou la situation pour éviter la simple mémorisation. Ne recopie pas l'énoncé d'origine et ne signale pas que c'est une variante.",
    "Les erreurs ciblées doivent être réellement mobilisées par le nouvel énoncé, sans être explicitement dévoilées ni corrigées dans l'énoncé.",
    "L'énoncé (champ \"statement\") est entièrement autoportant (toutes les données sont fournies, aucune référence aux extraits), en Markdown avec questions numérotées et LaTeX entre $...$ ou $$...$$. N'inclus ni corrigé, ni réponse, ni indication de méthode.",
    'Le titre (champ "title") est court (3 à 10 mots), précis et en français.',
    'Fonde l’exercice sur les extraits de cours fournis lorsqu’ils sont disponibles et n’introduis aucune notion absente du cours.',
  ].join('\n');

  const userParts = [
    `Chapitre : ${chapter.title}`,
    `Matière : ${chapter.subjectName}`,
    "Énoncé de l'exercice d'origine :",
    '<exercice_origine>',
    parent.statement,
    '</exercice_origine>',
    'Erreurs et oublis à cibler :',
    '<erreurs_ciblees>',
    focusBlock,
    '</erreurs_ciblees>',
  ];
  if (context.text) {
    userParts.push('Extraits du cours :', '<extraits>', context.text, '</extraits>');
  } else {
    userParts.push("Aucun extrait de cours n'est disponible : appuie-toi uniquement sur l'énoncé d'origine et les erreurs ciblées.");
  }
  userParts.push("Rédige maintenant le nouvel exercice ciblé.");

  const result = await generateJson(db, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userParts.join('\n') },
    ],
    schema: EXERCISE_GENERATION_SCHEMA,
    temperature: 0.1,
    maxTokens: 4000,
  });
  const { title, statement } = cleanGeneratedExercise(result.data);

  const id = db
    .prepare(
      `INSERT INTO exercises (chapter_id, resource_id, parent_exercise_id, title, statement, difficulty, origin)
       VALUES (?, ?, ?, ?, ?, ?, 'similar')
       RETURNING id`,
    )
    .get(parent.chapter_id, parent.resource_id ?? null, parent.id, title, statement, parent.difficulty).id;

  return { ...getExercise(db, id), generation: generationInfo(result) };
}

// ── Correction ──────────────────────────────────────────────────────────────

export { hasVisionProvider };

function buildGradingMessages({ exercise, answerText, image }) {
  const system = [
    'Tu es un professeur correcteur en français, rigoureux et bienveillant.',
    "Tu corriges la copie d'un élève pour l'exercice fourni. Tu établis d'abord ta propre résolution de référence, puis tu compares la copie de l'élève à cette résolution.",
    'Règles :',
    '- La note sur 20 (champ "grade") est la somme des points attribués du barème.',
    '- Le barème ("bareme") décompose la résolution en critères observables dont les points maximaux totalisent 20 ; pour chaque critère, "points" est le maximum et "attribues" ce que l’élève obtient (0 ≤ attribues ≤ points), avec un commentaire justificatif.',
    '- "pointsJustes" liste ce que l’élève a correctement fait (formules, étapes, résultats).',
    '- "erreurs" liste uniquement les erreurs ("erreur") et omissions ("oubli") réellement présentes, avec une description précise et un "conseil" actionnable. Tableau vide si la copie est parfaite.',
    '- "methodeAttendue" décrit la méthode attendue pas à pas, en Markdown/LaTeX.',
    '- "corrige" est le corrigé propre, complet et rédigé de l’exercice, en Markdown avec LaTeX ($...$ en ligne, $$...$$ centré) et blocs de code si pertinent.',
    "- Si la copie est vide, illisible ou hors sujet, attribue 0 (ou uniquement les points des éléments justes) et explique-le dans erreurs.",
    "- Sois exigeant sur la rigueur (justifications, unités, signes, domaine de validité) sans pénaliser une notation mathématique équivalente.",
    "- N'invente aucun élément absent de la copie : évalue seulement ce qui est écrit.",
    '- Rédige tout en français.',
  ].join('\n');

  const parts = [
    `Énoncé de l'exercice :`,
    '<enonce>',
    exercise.statement,
    '</enonce>',
  ];
  if (image) {
    parts.push(
      "La copie de l'élève est fournie sous forme de photo de brouillon : lis attentivement tout ce qui est écrit (calculs, ratures, résultats encadrés).",
    );
  }
  if (answerText) {
    parts.push("Réponse écrite de l'élève :", '<reponse>', answerText, '</reponse>');
  } else if (!image) {
    parts.push("L'élève n'a pas fourni de réponse.");
  }
  parts.push('Corrige la copie selon les règles et rends la correction structurée demandée.');

  const userMessage = image
    ? {
        role: 'user',
        content: [
          { type: 'text', text: parts.join('\n\n') },
          { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.buffer.toString('base64')}` } },
        ],
      }
    : { role: 'user', content: parts.join('\n\n') };

  return [
    { role: 'system', content: system },
    userMessage,
  ];
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Borne et nettoie la correction structurée renvoyée par l'IA. */
export function sanitizeGrading(data) {
  if (!data || typeof data !== 'object') {
    throw new HttpError(502, 'AI_INVALID_JSON', "La correction de l'IA est inexploitable. Réessayez.");
  }
  const bareme = (Array.isArray(data.bareme) ? data.bareme : []).map((item) => {
    const points = round2(clamp(Number(item.points) || 0, 0.5, 20));
    const attribues = round2(clamp(Number(item.attribues) || 0, 0, points));
    return {
      critere: String(item.critere ?? '').trim(),
      points,
      attribues,
      commentaire: String(item.commentaire ?? '').trim(),
    };
  });
  if (bareme.length === 0) {
    throw new HttpError(502, 'AI_INVALID_JSON', "La correction de l'IA ne contient aucun critère de barème. Réessayez.");
  }
  const rawGrade = Number(data.grade);
  const fallbackGrade = bareme.reduce((total, item) => total + item.attribues, 0);
  const grade = round2(clamp(Number.isFinite(rawGrade) ? rawGrade : fallbackGrade, 0, 20));
  const pointsJustes = (Array.isArray(data.pointsJustes) ? data.pointsJustes : [])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
  const erreurs = (Array.isArray(data.erreurs) ? data.erreurs : [])
    .map((item) => ({
      type: item.type === 'oubli' ? 'oubli' : 'erreur',
      description: String(item.description ?? '').trim(),
      conseil: String(item.conseil ?? '').trim(),
    }))
    .filter((item) => item.description);
  const methodeAttendue = String(data.methodeAttendue ?? '').trim();
  const corrige = String(data.corrige ?? '').trim();
  if (!methodeAttendue || !corrige) {
    throw new HttpError(
      502,
      'AI_INVALID_JSON',
      "La correction de l'IA est incomplète (méthode ou corrigé manquant). Réessayez.",
    );
  }
  return {
    grade,
    grading: { grade, bareme, pointsJustes, erreurs, methodeAttendue, corrige },
  };
}

/**
 * Soumet une réponse (texte et/ou photo de brouillon) et renvoie la correction IA détaillée.
 * La photo n'est écrite sur disque qu'après succès de l'IA, puis supprimée si la transaction échoue.
 */
export async function submitExercise(db, uploadsDir, rawExerciseId, rawBody, file = null) {
  const exerciseId = parseId(rawExerciseId);
  const exercise = db
    .prepare(
      `SELECT e.* FROM exercises e
       JOIN chapters c ON c.id = e.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
       WHERE e.id = ?`,
    )
    .get(exerciseId);
  if (!exercise) throw HttpError.notFound('Exercice introuvable.');

  const body = rawBody === undefined || rawBody === null ? {} : requireObjectBody(rawBody);
  rejectUnknownKeys(body, ['answerText']);

  let answerText = '';
  if (body.answerText !== undefined && body.answerText !== null) {
    if (typeof body.answerText !== 'string') {
      throw HttpError.badRequest('Le champ « answerText » doit être un texte.');
    }
    answerText = body.answerText.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
    if (answerText.length > MAX_ANSWER_CHARS) {
      throw HttpError.badRequest(
        `La réponse est trop longue (${answerText.length.toLocaleString('fr-FR')} caractères, maximum ${MAX_ANSWER_CHARS.toLocaleString('fr-FR')}).`,
      );
    }
  }

  let image = null;
  if (file) {
    if (!Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw HttpError.badRequest('La photo envoyée est vide.');
    }
    const originalFilename = sanitizeOriginalFilename(file.originalname);
    const detected = detectFileKind(originalFilename, file.buffer);
    if (!['jpeg', 'png', 'webp'].includes(detected.kind)) {
      throw new HttpError(415, 'UNSUPPORTED_IMAGE', 'La photo de brouillon doit être au format JPG, PNG ou WebP.');
    }
    image = { ...detected, buffer: file.buffer };
  }

  if (!answerText && !image) {
    throw new HttpError(400, 'ANSWER_REQUIRED', 'Rédigez une réponse ou joignez une photo de brouillon.');
  }
  if (image && !hasVisionProvider(db)) {
    throw new HttpError(
      503,
      'VISION_UNAVAILABLE',
      "Aucun provider IA prêt ne dispose d'un modèle vision. Rédigez votre réponse en texte ou configurez un modèle vision dans Paramètres.",
    );
  }

  const messages = buildGradingMessages({ exercise, answerText, image });
  const result = await generateJson(db, {
    messages,
    schema: GRADING_SCHEMA,
    temperature: 0.1,
    maxTokens: 4000,
    requiresVision: Boolean(image),
    extraInstruction:
      'Vérifie que la somme des points du barème vaut 20 et que "grade" est égal à la somme des "attribues" (arrondi au centième). Rédige en français et utilise LaTeX entre $...$.',
  });
  const { grade, grading } = sanitizeGrading(result.data);

  let storedFilename = null;
  let absolutePath = null;
  if (image) {
    fs.mkdirSync(uploadsDir, { recursive: true });
    storedFilename = `${randomUUID()}${image.extension}`;
    absolutePath = resolveStoredPath(uploadsDir, storedFilename);
    fs.writeFileSync(absolutePath, image.buffer, { flag: 'wx' });
  }

  try {
    const outcome = transaction(db, () => {
      const priorGraded = db
        .prepare('SELECT COUNT(*) AS n FROM exercise_submissions WHERE exercise_id = ? AND grade IS NOT NULL')
        .get(exercise.id).n;
      const inserted = db
        .prepare(
          `INSERT INTO exercise_submissions (exercise_id, answer_text, answer_image, grade, grading_json, provider, model)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           RETURNING id`,
        )
        .get(exercise.id, answerText, storedFilename, grade, JSON.stringify(grading), result.provider, result.model);

      let xpEarned = 0;
      if (priorGraded === 0) {
        xpEarned = XP.exerciseCorrected;
        grantXp(db, {
          action: 'exercise_corrected',
          xp: XP.exerciseCorrected,
          sourceType: 'exercise',
          sourceId: exercise.id,
        });
      }
      const row = db.prepare('SELECT * FROM exercise_submissions WHERE id = ?').get(inserted.id);
      return { submission: mapSubmission(row, db, exercise), xpEarned };
    });

    return {
      ...outcome,
      gamification: getGamificationSummary(db),
      generation: generationInfo(result),
    };
  } catch (error) {
    if (absolutePath) {
      try {
        fs.rmSync(absolutePath, { force: true });
      } catch {
        // Le fichier orphelin sera ignoré ; l'erreur d'origine reste prioritaire.
      }
    }
    throw error;
  }
}

/** Informations pour servir la photo de brouillon d'une copie. */
export function getSubmissionImageInfo(db, uploadsDir, rawId) {
  const id = parseId(rawId);
  const row = db
    .prepare(
      `SELECT s.id, s.answer_image FROM exercise_submissions s
       JOIN exercises e ON e.id = s.exercise_id
       JOIN chapters c ON c.id = e.chapter_id AND c.deleted_at IS NULL
       JOIN subjects su ON su.id = c.subject_id AND su.deleted_at IS NULL
       WHERE s.id = ?`,
    )
    .get(id);
  if (!row) throw HttpError.notFound('Copie introuvable.');
  if (!row.answer_image) throw HttpError.notFound("Cette copie ne contient pas de photo de brouillon.");
  const absolutePath = resolveStoredPath(uploadsDir, row.answer_image);
  let stat;
  try {
    stat = fs.statSync(absolutePath);
  } catch {
    throw HttpError.notFound('La photo de cette copie est introuvable sur le disque.');
  }
  const extension = path.extname(row.answer_image).toLowerCase();
  const mimeType = extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : 'image/jpeg';
  return { absolutePath, size: stat.size, mimeType };
}

export { removeStoredFilesIfUnused };
