/** Erreur levée quand la sortie texte de l'IA ne contient pas de JSON exploitable. */
export class JsonOutputError extends Error {
  constructor(message, raw = '') {
    super(message);
    this.name = 'JsonOutputError';
    this.raw = raw;
  }
}

/**
 * Supprime les virgules finales avant `}` ou `]`, uniquement hors des chaînes.
 * C'est la seule réparation appliquée automatiquement : elle est sans ambiguïté.
 */
export function removeTrailingCommas(text) {
  let result = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      result += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      result += char;
      continue;
    }
    if (char === ',') {
      let next = i + 1;
      while (next < text.length && /\s/.test(text[next])) next += 1;
      if (text[next] === '}' || text[next] === ']') continue;
    }
    result += char;
  }
  return result;
}

function tryParse(candidate) {
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch (error) {
    return { ok: false, error };
  }
}

function parseCandidate(candidate) {
  const direct = tryParse(candidate);
  if (direct.ok) return direct;
  const repaired = removeTrailingCommas(candidate);
  if (repaired !== candidate) {
    const second = tryParse(repaired);
    if (second.ok) return second;
  }
  return direct;
}

/**
 * Extrait les blocs `{...}` ou `[...]` équilibrés, en respectant chaînes et échappements.
 * Les objets passent avant les tableaux (cas courant d'une sortie structurée),
 * et les blocs les plus longs avant les blocs imbriqués.
 */
function balancedJsonCandidates(text) {
  const objects = [];
  const arrays = [];
  const maxCandidates = 100;
  for (let start = 0; start < text.length && objects.length + arrays.length < maxCandidates; start += 1) {
    const opener = text[start];
    if (opener !== '{' && opener !== '[') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === '{' || char === '[') {
        depth += 1;
      } else if (char === '}' || char === ']') {
        depth -= 1;
        if (depth === 0) {
          const block = text.slice(start, i + 1);
          if (opener === '{') objects.push(block);
          else arrays.push(block);
          break;
        }
        if (depth < 0) break;
      }
    }
  }
  const byLengthDesc = (a, b) => b.length - a.length;
  return [...objects.sort(byLengthDesc), ...arrays.sort(byLengthDesc)];
}

/**
 * Parse une sortie d'IA potentiellement imparfaite :
 *   - JSON pur ;
 *   - bloc Markdown ```json ... ``` (fermé ou non) ;
 *   - texte avant/après le JSON ;
 *   - virgules finales avant `}` ou `]`.
 * Si plusieurs blocs encadrés coexistent, le dernier valide (réponse finale) gagne.
 * Lève JsonOutputError si aucun JSON valide n'est trouvé.
 */
export function parseJsonLoose(input) {
  if (typeof input !== 'string') {
    throw new JsonOutputError("La réponse de l'IA est vide ou n'est pas du texte.", '');
  }
  const source = input.replace(/^\uFEFF/, '').trim();
  if (!source) {
    throw new JsonOutputError("La réponse de l'IA est vide.", '');
  }

  let lastError = null;
  const tryCandidate = (candidate, { scanNested = true } = {}) => {
    const direct = parseCandidate(candidate);
    if (direct.ok) return { ok: true, value: direct.value };
    lastError = direct.error;
    if (!scanNested) return { ok: false };
    for (const snippet of balancedJsonCandidates(candidate)) {
      const parsed = parseCandidate(snippet);
      if (parsed.ok) return { ok: true, value: parsed.value };
      lastError = parsed.error;
    }
    return { ok: false };
  };

  // 1. JSON pur.
  const directSource = tryCandidate(source, { scanNested: false });
  if (directSource.ok) return directSource.value;

  // 2. Blocs encadrés clos, du dernier au premier.
  const fences = [];
  const fencePattern = /```[ \t]*(?:json|jsonc)?[ \t]*\r?\n?([\s\S]*?)```/gi;
  let fenceMatch;
  let lastClosedEnd = 0;
  while ((fenceMatch = fencePattern.exec(source)) !== null) {
    fences.push(fenceMatch[1]);
    lastClosedEnd = fencePattern.lastIndex;
  }

  // 3. Bloc commencé mais jamais refermé après le dernier bloc clos (réponse tronquée).
  const tail = source.slice(lastClosedEnd);
  const unclosedFence = tail.match(/```[ \t]*(?:json|jsonc)?[ \t]*\r?\n([\s\S]+)$/i);

  const blockCandidates = [];
  if (unclosedFence) blockCandidates.push(unclosedFence[1]);
  for (let index = fences.length - 1; index >= 0; index -= 1) blockCandidates.push(fences[index]);
  if (source.startsWith('```')) {
    blockCandidates.push(source.replace(/^```[^\n]*\n?/, '').replace(/\r?\n?```\s*$/, ''));
  }

  const seen = new Set();
  for (const candidate of blockCandidates) {
    const trimmed = candidate.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    const attempt = tryCandidate(trimmed);
    if (attempt.ok) return attempt.value;
  }

  // 4. Dernier recours : scanner directement le texte d'origine (JSON noyé dans la prose).
  const fallback = tryCandidate(source);
  if (fallback.ok) return fallback.value;

  const detail = lastError?.message ? ` (${lastError.message})` : '';
  throw new JsonOutputError(`La réponse de l'IA n'est pas un JSON valide${detail}.`, source.slice(0, 1000));
}

/** Sérialise un JSON Schema compact pour l'injecter dans le prompt système. */
export function schemaToPrompt(schema) {
  return JSON.stringify(schema);
}

/**
 * Construit un exemple minimal de valeur conforme au schéma (une seule entrée par tableau).
 * Sert de modèle aux petits modèles qui recopient sinon le schéma au lieu de le remplir.
 */
export function schemaExample(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 8) return '...';
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) return schemaExample(schema.anyOf[0], depth + 1);
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) return schemaExample(schema.oneOf[0], depth + 1);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === 'object' || schema.properties) {
    const example = {};
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      example[key] = schemaExample(child, depth + 1);
    }
    return example;
  }
  if (type === 'array' || schema.items) {
    return schema.items ? [schemaExample(schema.items, depth + 1)] : ['...'];
  }
  if (type === 'string') return '...';
  if (type === 'integer') return Number.isInteger(schema.minimum) ? schema.minimum : 0;
  if (type === 'number') return typeof schema.minimum === 'number' ? schema.minimum : 0;
  if (type === 'boolean') return true;
  if (type === 'null') return null;
  return '...';
}
