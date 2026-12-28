const API_BASE = '/api';
const API_CACHE_PREFIX = 'studyai-api-';

/** Erreur d'API normalisée (message français prêt à afficher). */
export class ApiError extends Error {
  constructor(message, { status = 0, code = 'UNKNOWN', details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Purge le cache hors ligne des réponses API (déconnexion ou 401) :
 * les données de la session précédente ne doivent pas rester consultables.
 */
export async function clearApiCache() {
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key.startsWith(API_CACHE_PREFIX)).map((key) => caches.delete(key)),
      );
    }
  } catch {
    // Cache indisponible (navigation privée, navigateur sans Cache API) : rien à purger.
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_API_CACHE' });
    }
  } catch {
    // Aucun service worker actif : le cache est déjà purgé ci-dessus s'il existait.
  }
}

function notifyOfflineResponse(path) {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('studyai:offline-response', { detail: { path } }));
    }
  } catch {
    // Événement personnalisé indisponible : la bannière hors ligne repose sur navigator.onLine.
  }
}

async function request(path, { method = 'GET', body, signal, keepalive = false } = {}) {
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const headers = { Accept: 'application/json' };
  let payload;

  if (isFormData) {
    payload = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: payload,
      signal,
      ...(keepalive ? { keepalive: true } : {}),
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError(
      'Serveur injoignable. Vérifiez votre connexion puis réessayez.',
      { status: 0, code: 'NETWORK_ERROR' },
    );
  }

  if (method === 'GET' && response.headers?.get?.('X-StudyAI-Offline') === '1') {
    notifyOfflineResponse(path);
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/') && typeof window !== 'undefined') {
      clearApiCache();
      window.dispatchEvent(new CustomEvent('studyai:auth-required'));
    }
    const message = data?.error?.message || `Erreur HTTP ${response.status}.`;
    throw new ApiError(message, {
      status: response.status,
      code: data?.error?.code || `HTTP_${response.status}`,
      details: data?.error?.details ?? null,
    });
  }

  return data;
}

export const api = {
  getHealth: () => request('/health'),

  getAuthStatus: () => request('/auth/status'),
  login: (code) => request('/auth/login', { method: 'POST', body: { code } }),
  logout: () => request('/auth/logout', { method: 'POST' }),

  listSubjects: () => request('/subjects'),
  createSubject: (payload) => request('/subjects', { method: 'POST', body: payload }),
  updateSubject: (id, payload) => request(`/subjects/${id}`, { method: 'PATCH', body: payload }),
  deleteSubject: (id) => request(`/subjects/${id}`, { method: 'DELETE' }),
  reorderSubjects: (ids) => request('/subjects/reorder', { method: 'PUT', body: { ids } }),

  listChapters: (subjectId) =>
    request(subjectId === undefined ? '/chapters' : `/chapters?subjectId=${encodeURIComponent(subjectId)}`),
  createChapter: (payload) => request('/chapters', { method: 'POST', body: payload }),
  updateChapter: (id, payload) => request(`/chapters/${id}`, { method: 'PATCH', body: payload }),
  deleteChapter: (id) => request(`/chapters/${id}`, { method: 'DELETE' }),
  reorderChapters: (subjectId, ids) =>
    request('/chapters/reorder', { method: 'PUT', body: { subjectId, ids } }),

  createResource: (chapterId, payload) =>
    request(`/chapters/${chapterId}/resources`, { method: 'POST', body: payload }),
  getResource: (id) => request(`/resources/${id}`),
  updateResource: (id, payload) => request(`/resources/${id}`, { method: 'PATCH', body: payload }),
  formatResource: (id) => request(`/resources/${id}/format`, { method: 'POST' }),
  transcribeResource: (id) => request(`/resources/${id}/transcribe`, { method: 'POST' }),
  deleteResource: (id) => request(`/resources/${id}`, { method: 'DELETE' }),
  reorderResources: (chapterId, ids) =>
    request('/resources/reorder', { method: 'PUT', body: { chapterId, ids } }),

  getResourceProgress: (id) => request(`/resources/${id}/progress`),
  saveResourceProgress: (id, payload, { keepalive = false } = {}) =>
    request(`/resources/${id}/progress`, { method: 'PUT', body: payload, keepalive }),

  listTrash: () => request('/trash'),
  restoreTrashItem: (type, id) =>
    request(`/trash/${encodeURIComponent(type)}/${encodeURIComponent(id)}/restore`, { method: 'POST' }),
  purgeTrashItem: (type, id) =>
    request(`/trash/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  emptyTrash: () => request('/trash', { method: 'DELETE' }),

  getStats: () => request('/stats'),

  getAiSettings: () => request('/settings/ai'),
  updateAiSettings: (payload) => request('/settings/ai', { method: 'PUT', body: payload }),
  testAiProvider: (providerId) => request('/settings/ai/test', { method: 'POST', body: { providerId } }),
  addAiProvider: (payload) => request('/settings/ai/providers', { method: 'POST', body: payload }),
  updateAiProvider: (id, payload) =>
    request(`/settings/ai/providers/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload }),
  deleteAiProvider: (id) =>
    request(`/settings/ai/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getGamificationSummary: () => request('/gamification/summary'),

  listQuizSessions: (chapterId) => request(`/chapters/${chapterId}/quiz-sessions`),
  createQuizSession: (chapterId, payload) =>
    request(`/chapters/${chapterId}/quiz-sessions`, { method: 'POST', body: payload }),
  getQuizSession: (id) => request(`/quiz-sessions/${id}`),
  deleteQuizSession: (id) => request(`/quiz-sessions/${id}`, { method: 'DELETE' }),
  answerQuizQuestion: (sessionId, position, payload) =>
    request(`/quiz-sessions/${sessionId}/questions/${position}/answer`, { method: 'POST', body: payload }),
  completeQuizSession: (sessionId) =>
    request(`/quiz-sessions/${sessionId}/complete`, { method: 'POST' }),

  getReviewToday: () => request('/review/today'),
  answerReviewItem: (itemId, payload) =>
    request(`/review/items/${encodeURIComponent(itemId)}/answer`, { method: 'POST', body: payload }),

  listExercises: (chapterId) => request(`/chapters/${chapterId}/exercises`),
  createExercise: (chapterId, payload) =>
    request(`/chapters/${chapterId}/exercises`, { method: 'POST', body: payload }),
  getExercise: (id) => request(`/exercises/${id}`),
  deleteExercise: (id) => request(`/exercises/${id}`, { method: 'DELETE' }),
  createSimilarExercise: (id, payload = {}) =>
    request(`/exercises/${id}/similar`, { method: 'POST', body: payload }),
  submitExercise: (id, payload) => request(`/exercises/${id}/submissions`, { method: 'POST', body: payload }),

  listChatThreads: (chapterId, resourceId) =>
    request(
      `/chapters/${chapterId}/chat-threads${
        resourceId === undefined || resourceId === null || resourceId === ''
          ? ''
          : `?resourceId=${encodeURIComponent(resourceId)}`
      }`,
    ),
  sendChatMessage: (chapterId, payload) =>
    request(`/chapters/${chapterId}/chat`, { method: 'POST', body: payload }),
  getChatThread: (id) => request(`/chat-threads/${id}`),
  updateChatThread: (id, payload) =>
    request(`/chat-threads/${id}`, { method: 'PATCH', body: payload }),
  convertChatMessageToQuestion: (messageId) =>
    request(`/chat-messages/${messageId}/to-question`, { method: 'POST' }),

  search: (query, { limit, signal } = {}) => {
    const params = new URLSearchParams({ q: String(query ?? '') });
    if (limit !== undefined && limit !== null) params.set('limit', String(limit));
    return request(`/search?${params.toString()}`, { signal });
  },
};
