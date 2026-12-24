import { estimateTokens } from '../../lib/tokens.js';

/** Taille cible d'un morceau de ressource (en caractères, ~320 tokens). */
export const CHUNK_MAX_CHARS = 1200;

/** Découpe un texte trop long en morceaux <= maxChars, en coupant de préférence aux espaces. */
function splitOversizedUnit(unit, maxChars) {
  const pieces = [];
  let rest = unit.trim();
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(' ', maxChars);
    if (cut < Math.floor(maxChars * 0.5)) cut = maxChars;
    const piece = rest.slice(0, cut).trim();
    if (piece) pieces.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

function packUnits(units, separator, maxChars) {
  const chunks = [];
  let current = '';
  for (const rawUnit of units) {
    const unit = rawUnit.trim();
    if (!unit) continue;
    if (unit.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const pieces = splitOversizedUnit(unit, maxChars);
      for (let i = 0; i < pieces.length - 1; i += 1) chunks.push(pieces[i]);
      current = pieces[pieces.length - 1] ?? '';
      continue;
    }
    if (!current) current = unit;
    else if (current.length + separator.length + unit.length <= maxChars) current += separator + unit;
    else {
      chunks.push(current);
      current = unit;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Découpe un contenu en morceaux cohérents pour l'ancrage documentaire :
 * les paragraphes sont regroupés tant qu'ils tiennent dans `maxChars` ;
 * un paragraphe trop long est découpé par lignes puis par espaces.
 *
 * @param {string} content
 * @param {number} [maxChars]
 * @returns {string[]}
 */
export function chunkText(content, maxChars = CHUNK_MAX_CHARS) {
  if (typeof content !== 'string' || !content.trim()) return [];
  if (!Number.isInteger(maxChars) || maxChars < 100) {
    throw new RangeError('maxChars doit être un entier supérieur ou égal à 100.');
  }

  const normalized = content.replace(/\r\n?/g, '\n').trim();
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  const chunks = [];
  let current = '';
  const flush = () => {
    const value = current.trim();
    if (value) chunks.push(value);
    current = '';
  };

  for (const paragraph of paragraphs) {
    if (paragraph.length <= maxChars) {
      if (!current) current = paragraph;
      else if (current.length + 2 + paragraph.length <= maxChars) current += `\n\n${paragraph}`;
      else {
        flush();
        current = paragraph;
      }
      continue;
    }

    flush();
    const units = paragraph.includes('\n') ? paragraph.split('\n') : [paragraph];
    const packed = packUnits(units, '\n', maxChars);
    for (const piece of packed) {
      if (piece.trim()) chunks.push(piece.trim());
    }
  }
  flush();
  return chunks;
}

/** Transforme un contenu en lignes prêtes pour la table resource_chunks. */
export function buildChunkRows(content) {
  return chunkText(content).map((text, index) => ({
    chunkIndex: index,
    content: text,
    tokenEstimate: estimateTokens(text),
  }));
}
