import { HttpError } from './http-error.js';

/** Vérifie que le corps JSON est bien un objet simple. */
export function requireObjectBody(body) {
  if (body === undefined || body === null) {
    throw HttpError.badRequest('Corps de requête JSON obligatoire.');
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw HttpError.badRequest('Le corps de la requête doit être un objet JSON.');
  }
  return body;
}

/** Refuse les champs non prévus par l'API (évite les fautes de frappe silencieuses). */
export function rejectUnknownKeys(body, allowedKeys) {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      throw HttpError.badRequest(`Champ inconnu : « ${key} ».`);
    }
  }
}

/** Convertit un identifiant (URL ou JSON) en entier strictement positif. */
export function parseId(raw, label = 'Identifiant') {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^[1-9]\d{0,14}$/.test(raw)) {
    const value = Number(raw);
    if (Number.isSafeInteger(value)) return value;
  }
  throw HttpError.badRequest(`${label} invalide.`);
}

/** Convertit un identifiant optionnel : undefined/null/'' => undefined. */
export function parseOptionalId(raw, label = 'Identifiant') {
  if (raw === undefined || raw === null || raw === '') return undefined;
  return parseId(raw, label);
}

/** Valide une liste d'identifiants sans doublon (pour les réordonnancements). */
export function parseIdList(raw, label = 'ids') {
  if (!Array.isArray(raw)) {
    throw HttpError.badRequest(`Le champ « ${label} » doit être une liste d'identifiants.`);
  }
  const ids = raw.map((value) => parseId(value, `Identifiant dans « ${label} »`));
  if (new Set(ids).size !== ids.length) {
    throw HttpError.badRequest(`La liste « ${label} » contient un identifiant en double.`);
  }
  return ids;
}

/** Texte court (nom, titre) : nettoyé, sans caractères de contrôle, longueur bornée. */
export function cleanLabel(raw, { field, max, required = true }) {
  if (raw === undefined || raw === null) {
    if (required) throw HttpError.badRequest(`${field} est obligatoire.`);
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw HttpError.badRequest(`${field} doit être un texte.`);
  }
  const cleaned = raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length === 0) {
    if (required) throw HttpError.badRequest(`${field} est obligatoire.`);
    return undefined;
  }
  if (cleaned.length > max) {
    throw HttpError.badRequest(`${field} ne doit pas dépasser ${max} caractères.`);
  }
  return cleaned;
}

/** Contenu long (cours collé, texte extrait) : conserve la mise en forme. */
export function cleanContent(raw, { field = 'Le contenu', max, required = true }) {
  if (raw === undefined || raw === null) {
    if (required) throw HttpError.badRequest(`${field} est obligatoire.`);
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw HttpError.badRequest(`${field} doit être un texte.`);
  }
  const cleaned = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .normalize('NFC')
    .trim();
  if (cleaned.length === 0) {
    if (required) throw HttpError.badRequest(`${field} est obligatoire.`);
    return undefined;
  }
  if (cleaned.length > max) {
    throw HttpError.badRequest(
      `${field} est trop volumineux (${cleaned.length.toLocaleString('fr-FR')} caractères, maximum ${max.toLocaleString('fr-FR')}).`,
    );
  }
  return cleaned;
}

/** Valide une valeur parmi une liste fermée. */
export function parseEnum(raw, allowed, { field, required = true }) {
  if (raw === undefined || raw === null || raw === '') {
    if (required) {
      throw HttpError.badRequest(`${field} est obligatoire. Valeurs acceptées : ${allowed.join(', ')}.`);
    }
    return undefined;
  }
  if (typeof raw !== 'string' || !allowed.includes(raw)) {
    throw HttpError.badRequest(`${field} invalide. Valeurs acceptées : ${allowed.join(', ')}.`);
  }
  return raw;
}

/** Vérifie qu'au moins un champ autorisé est présent dans le corps. */
export function requireAtLeastOneField(body, keys) {
  if (!keys.some((key) => body[key] !== undefined)) {
    throw HttpError.badRequest(`Au moins un champ doit être fourni parmi : ${keys.join(', ')}.`);
  }
}
