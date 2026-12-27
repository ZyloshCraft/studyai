import { useSyncExternalStore } from 'react';
import { flattenLibrary } from './library.js';

const STORAGE_KEY = 'studyai.recents';
const CHANGE_EVENT = 'studyai:recents-change';
const MAX_RECENTS = 5;
const EMPTY = Object.freeze([]);

function cleanText(value, max = 300) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function sanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const resourceId = Number(raw.resourceId);
  if (!Number.isInteger(resourceId) || resourceId <= 0) return null;
  const title = cleanText(raw.title);
  if (!title) return null;
  const chapterId = Number(raw.chapterId);
  const openedAt = Number(raw.openedAt);
  return {
    resourceId,
    chapterId: Number.isInteger(chapterId) && chapterId > 0 ? chapterId : null,
    title,
    chapterTitle: cleanText(raw.chapterTitle),
    subjectName: cleanText(raw.subjectName),
    openedAt: Number.isFinite(openedAt) ? openedAt : Date.now(),
  };
}

function parseRecents(raw) {
  if (typeof raw !== 'string' || !raw) return EMPTY;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  if (!Array.isArray(parsed)) return EMPTY;
  const seen = new Set();
  const list = [];
  for (const item of parsed) {
    const entry = sanitizeEntry(item);
    if (!entry || seen.has(entry.resourceId)) continue;
    seen.add(entry.resourceId);
    list.push(entry);
    if (list.length >= MAX_RECENTS) break;
  }
  return list;
}

// Instantané mémoïsé : useSyncExternalStore exige une référence stable tant que le stockage ne change pas.
let memoryOverride = null;
let cachedRaw = null;
let cachedSnapshot = EMPTY;
let initialized = false;

function readRaw() {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return memoryOverride;
  }
}

function getSnapshot() {
  const raw = readRaw();
  if (initialized && raw === cachedRaw) return cachedSnapshot;
  initialized = true;
  cachedRaw = raw;
  cachedSnapshot = parseRecents(raw);
  return cachedSnapshot;
}

function emitChange() {
  try {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // Environnement sans window (tests) : aucun abonné à prévenir.
  }
}

export function recordRecent(input) {
  const entry = sanitizeEntry({ ...input, openedAt: Date.now() });
  if (!entry) return getSnapshot();
  const existing = getSnapshot();
  const next = [entry, ...existing.filter((item) => item.resourceId !== entry.resourceId)].slice(0, MAX_RECENTS);
  const serialized = JSON.stringify(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
    memoryOverride = null;
  } catch {
    // Stockage indisponible (navigation privée stricte) : la liste reste valable pour la session.
    memoryOverride = serialized;
  }
  emitChange();
  return getSnapshot();
}

function subscribeRecents(listener) {
  const onLocal = () => listener();
  const onStorage = (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    listener();
  };
  window.addEventListener(CHANGE_EVENT, onLocal);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onLocal);
    window.removeEventListener('storage', onStorage);
  };
}

/** Cinq dernières ressources ouvertes sur cet appareil (localStorage, non synchronisé). */
export function useRecents() {
  return useSyncExternalStore(subscribeRecents, getSnapshot, () => EMPTY);
}

/**
 * Confronte les récents à la bibliothèque en direct : les ressources supprimées
 * disparaissent et les titres affichés suivent les renommages.
 */
export function resolveRecents(entries, subjects) {
  const { resources } = flattenLibrary(subjects ?? []);
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const resolved = [];
  for (const entry of entries ?? []) {
    const resource = byId.get(entry.resourceId);
    if (!resource) continue;
    resolved.push({
      ...entry,
      title: resource.title,
      resource,
      chapter: resource.chapter,
      subject: resource.subject,
    });
  }
  return resolved;
}
