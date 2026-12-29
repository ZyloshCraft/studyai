import { HttpError } from '../../lib/http-error.js';
import { parseId } from '../../lib/validators.js';
import { estimateTokens, truncateTextToTokens } from '../../lib/tokens.js';
import { buildChunkRows } from '../resources/chunking.js';

export const CONTEXT_BUDGET_TOKENS = 5000;

const RESOURCE_TYPE_LABELS = {
  course: 'Cours',
  exercises: 'Exercices',
  method_sheet: 'Fiche méthode',
  exam: 'Examen',
};

const STOPWORDS = new Set([
  'les', 'des', 'une', 'dans', 'pour', 'avec', 'sur', 'par', 'pas', 'que', 'qui', 'est', 'sont',
  'être', 'plus', 'mais', 'aux', 'nos', 'vos', 'leur', 'leurs', 'comme', 'cette', 'ces', 'ses',
  'son', 'sa', 'mon', 'mes', 'ton', 'tes', 'nous', 'vous', 'ils', 'elles', 'elle', 'ont', 'fait',
  'faire', 'tout', 'tous', 'toute', 'toutes', 'sans', 'aussi', 'donc', 'alors', 'entre', 'deux',
  'trois', 'cela', 'celui', 'celle', 'dont', 'quoi', 'quel', 'quelle', 'quels', 'quelles', 'peut',
  'peuvent', 'doit', 'doivent', 'selon', 'lors', 'lorsque', 'quand', 'comment', 'pourquoi', 'the',
  'and', 'for', 'with', 'this', 'that', 'from',
]);

/** Informations publiques sur le provider ayant réellement répondu (badge SECOURS si bascule). */
export function generationInfo(result) {
  if (!result || typeof result !== 'object') return null;
  return {
    provider: result.provider ?? null,
    providerLabel: result.providerLabel ?? null,
    model: result.model ?? null,
    usedFallback: Boolean(result.usedFallback),
  };
}

/** Vérifie que le chapitre existe et renvoie ses métadonnées (avec la matière). */
export function assertChapter(db, rawChapterId) {
  const chapterId = parseId(rawChapterId, 'Identifiant de chapitre');
  const row = db
    .prepare(
      `SELECT c.id, c.title, c.subject_id AS subjectId, s.name AS subjectName
       FROM chapters c JOIN subjects s ON s.id = c.subject_id
       WHERE c.id = ? AND c.deleted_at IS NULL AND s.deleted_at IS NULL`,
    )
    .get(chapterId);
  if (!row) throw HttpError.notFound('Chapitre introuvable.');
  return row;
}

/**
 * Résout les ressources d'un chapitre à utiliser comme contexte :
 *   - `rawResourceIds === undefined` : toutes les ressources du chapitre ;
 *   - liste vide, doublon, identifiant invalide ou ressource étrangère : 400 ;
 *   - les ressources sont renvoyées dans l'ordre du chapitre.
 */
export function resolveResources(db, chapterId, rawResourceIds) {
  const rows = db
    .prepare(
      `SELECT r.id, r.title, r.type, r.source_kind, r.extraction_status, r.position, r.content
       FROM resources r WHERE r.chapter_id = ? AND r.deleted_at IS NULL ORDER BY r.position, r.id`,
    )
    .all(chapterId);

  if (rawResourceIds === undefined) return rows;
  if (!Array.isArray(rawResourceIds)) {
    throw HttpError.badRequest('Le champ « resourceIds » doit être une liste d’identifiants de ressources.');
  }
  if (rawResourceIds.length === 0) {
    throw HttpError.badRequest('Sélectionnez au moins une ressource.');
  }
  const ids = rawResourceIds.map((value) => parseId(value, 'Identifiant de ressource'));
  if (new Set(ids).size !== ids.length) {
    throw HttpError.badRequest('La liste « resourceIds » contient un identifiant en double.');
  }
  const selected = new Set(ids);
  const known = new Set(rows.map((row) => row.id));
  for (const id of ids) {
    if (!known.has(id)) {
      throw HttpError.badRequest("Une ressource sélectionnée n'appartient pas à ce chapitre.");
    }
  }
  return rows.filter((row) => selected.has(row.id));
}

function foldText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

export function extractKeywords(text) {
  const tokens = foldText(text).match(/[a-z0-9]{3,}/g) ?? [];
  return new Set(tokens.filter((token) => !STOPWORDS.has(token)));
}

function scoreChunk(content, queryKeywords) {
  if (queryKeywords.size === 0) return 0;
  const chunkKeywords = extractKeywords(content);
  let score = 0;
  for (const keyword of queryKeywords) {
    if (chunkKeywords.has(keyword)) score += 1;
  }
  return score;
}

/**
 * Construit l'ancrage documentaire envoyé à l'IA : sélection des extraits les plus
 * pertinents (recouvrement de mots-clés avec `query`) dans la limite de `maxTokens`,
 * puis remise en ordre de lecture et regroupement par ressource.
 *
 * @returns {{ text: string, resourceCount: number, chunkCount: number, truncated: boolean }}
 */
export function buildContextExcerpt(db, resources, { query = '', maxTokens = CONTEXT_BUDGET_TOKENS, allowEmpty = false } = {}) {
  const budget = Math.max(200, Math.floor(Number.isFinite(maxTokens) ? maxTokens : CONTEXT_BUDGET_TOKENS));
  const chunksStmt = db.prepare(
    'SELECT chunk_index, content FROM resource_chunks WHERE resource_id = ? ORDER BY chunk_index',
  );
  const blocks = [];

  for (const resource of resources) {
    let chunks = chunksStmt
      .all(resource.id)
      .map((row) => row.content)
      .filter((content) => typeof content === 'string' && content.trim().length > 0);
    if (chunks.length === 0 && typeof resource.content === 'string' && resource.content.trim().length > 0) {
      // Filet de sécurité si l'index de chunks n'a pas encore été construit.
      chunks = buildChunkRows(resource.content).map((row) => row.content);
    }
    for (const content of chunks) {
      blocks.push({
        index: blocks.length,
        resourceId: resource.id,
        resourceTitle: resource.title,
        resourceType: resource.type,
        content,
        tokens: estimateTokens(content),
      });
    }
  }

  if (blocks.length === 0) {
    if (allowEmpty) return { text: '', resourceCount: 0, chunkCount: 0, truncated: false };
    throw new HttpError(
      422,
      'NO_TEXT',
      "Aucun texte exploitable dans les ressources sélectionnées : importez un cours texte ou choisissez d'autres ressources.",
    );
  }

  const queryKeywords = extractKeywords(query);
  const ordered = blocks
    .map((block) => ({ ...block, score: scoreChunk(block.content, queryKeywords) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const selected = [];
  let usedTokens = 0;
  for (const block of ordered) {
    if (selected.length === 0) {
      if (block.tokens > budget) {
        const truncated = truncateTextToTokens(block.content, budget);
        selected.push({ ...block, content: truncated, tokens: estimateTokens(truncated) });
        usedTokens += estimateTokens(truncated);
      } else {
        selected.push(block);
        usedTokens += block.tokens;
      }
      continue;
    }
    if (usedTokens + block.tokens > budget) continue;
    selected.push(block);
    usedTokens += block.tokens;
  }

  selected.sort((a, b) => a.index - b.index);

  let text = '';
  let currentResourceId = null;
  let resourceCount = 0;
  for (const block of selected) {
    if (block.resourceId !== currentResourceId) {
      if (text) text += '\n\n';
      const label = RESOURCE_TYPE_LABELS[block.resourceType] ?? block.resourceType;
      text += `### ${block.resourceTitle} — ${label}\n\n`;
      currentResourceId = block.resourceId;
      resourceCount += 1;
    } else {
      text += '\n\n';
    }
    text += block.content;
  }

  return {
    text,
    resourceCount,
    chunkCount: selected.length,
    truncated: selected.length < blocks.length,
  };
}
