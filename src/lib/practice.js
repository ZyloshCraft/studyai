/**
 * Constantes et petits utilitaires partagés par le panneau d'entraînement
 * (QCM & Vrai/Faux, textes à trous & définitions, exercices, tuteur).
 */

export const PRACTICE_TABS = [
  {
    id: 'quiz',
    panelLabel: 'QCM',
    label: 'QCM & Vrai/Faux',
    description: 'Questions à choix multiples et affirmations à évaluer, corrigées avec explication.',
  },
  {
    id: 'blanks',
    panelLabel: 'Trous & déf.',
    label: 'Textes à trous & Définitions',
    description: 'Réponses courtes tolérantes à la casse, aux accents et aux espaces, avec vérification sémantique.',
  },
  {
    id: 'exercises',
    panelLabel: 'Exercices',
    label: 'Exercices d’application',
    description: 'Énoncés inédits adaptés à vos ressources, corrigés point par point sur 20.',
  },
  {
    id: 'tutor',
    panelLabel: 'Tuteur',
    label: 'Tuteur contextuel',
    description: 'Discussions ancrées dans le chapitre ou une ressource, en mode explication ou indice.',
  },
];

export function practiceTabMeta(id) {
  return PRACTICE_TABS.find((tab) => tab.id === id) ?? PRACTICE_TABS[0];
}

export const QUIZ_KIND_LABELS = {
  qcm: 'QCM',
  true_false: 'Vrai/Faux',
  fill_blank: 'Texte à trous',
  definition: 'Définition',
};

export function quizKindLabel(kind) {
  return QUIZ_KIND_LABELS[kind] ?? String(kind ?? 'Question');
}

export const QUIZ_KIND_OPTIONS = [
  { value: 'qcm', label: 'QCM', hint: '4 options, une seule correcte' },
  { value: 'true_false', label: 'Vrai ou Faux', hint: 'Affirmation à évaluer' },
  { value: 'fill_blank', label: 'Texte à trous', hint: 'Un trou « ___ » à compléter' },
  { value: 'definition', label: 'Définition', hint: 'Retrouver le terme décrit' },
];

export const CHOICE_KINDS = ['qcm', 'true_false'];
export const TEXT_KINDS = ['fill_blank', 'definition'];
export const ACTIVE_QUIZ_SESSION = 'in_progress';

export const DIFFICULTY_OPTIONS = [
  { value: 'easy', label: 'Facile' },
  { value: 'medium', label: 'Moyen' },
  { value: 'hard', label: 'Difficile' },
];

export const DIFFICULTY_LABELS = {
  easy: 'Facile',
  medium: 'Moyen',
  hard: 'Difficile',
};

export function difficultyLabel(value) {
  return DIFFICULTY_LABELS[value] ?? String(value ?? '—');
}

export const QUESTION_COUNTS = [5, 10, 15, 20];

export const FEEDBACK_MODE_OPTIONS = [
  {
    value: 'immediate',
    label: 'Correction immédiate',
    hint: 'La bonne réponse et l’explication s’affichent après chaque question.',
  },
  {
    value: 'end',
    label: 'Correction en fin de série',
    hint: 'Vous répondez à tout, puis la correction complète est révélée.',
  },
];

export const MAX_QUIZ_TEXT_CHARS = 600;
export const MAX_ANSWER_CHARS = 12_000;
export const MAX_CHAT_MESSAGE_CHARS = 4000;
export const MAX_FOCUS_ERRORS = 10;
export const MAX_FOCUS_ERROR_CHARS = 500;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)$/i;

export const THREAD_MODES = [
  { value: 'normal', label: 'Explication' },
  { value: 'socratic', label: 'Mode Indice / Socratique' },
];

/** Vrai si au moins un provider prêt (activé et configuré) dispose d’un modèle vision. */
export function canUseVision(ai) {
  if (!ai || !Array.isArray(ai.providerOrder) || !ai.providers) return false;
  return ai.providerOrder.some((id) => {
    const provider = ai.providers[id];
    return (
      provider &&
      provider.ready === true &&
      typeof provider.visionModel === 'string' &&
      provider.visionModel.trim().length > 0
    );
  });
}

/** Reconstruction d’un objet `generation` à partir des colonnes stockées (historique, sans secours connu). */
export function generationFromStored(source) {
  if (!source || typeof source !== 'object') return null;
  const provider = typeof source.provider === 'string' && source.provider.trim() ? source.provider.trim() : null;
  if (!provider) return null;
  const providerLabel =
    typeof source.providerLabel === 'string' && source.providerLabel.trim()
      ? source.providerLabel.trim()
      : provider;
  const model = typeof source.model === 'string' && source.model.trim() ? source.model.trim() : null;
  return { provider, providerLabel, model, usedFallback: false };
}

/** Liste d’erreurs ciblées (une par ligne, bornée comme côté serveur) pré-remplie depuis un corrigé. */
export function errorsToFocusText(grading) {
  if (!grading || !Array.isArray(grading.erreurs)) return '';
  const lines = [];
  for (const item of grading.erreurs) {
    const description = String(item?.description ?? '').trim();
    if (!description) continue;
    const prefix = item?.type === 'oubli' ? 'Oubli' : 'Erreur';
    const conseil = String(item?.conseil ?? '').trim();
    lines.push(
      `${prefix} : ${description}${conseil ? ` — Conseil : ${conseil}` : ''}`.slice(0, MAX_FOCUS_ERROR_CHARS),
    );
    if (lines.length >= MAX_FOCUS_ERRORS) break;
  }
  return lines.join('\n');
}

/**
 * Valide la zone d’erreurs ciblées (une par ligne) avant envoi.
 * Renvoie `{ lines, error }` : `error` est un message français prêt à afficher.
 */
export function parseFocusErrors(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (lines.length > MAX_FOCUS_ERRORS) {
    return { lines, error: `Maximum ${MAX_FOCUS_ERRORS} erreurs ciblées (une par ligne).` };
  }
  const tooLong = lines.find((line) => line.length > MAX_FOCUS_ERROR_CHARS);
  if (tooLong) {
    return {
      lines,
      error: `Chaque erreur ciblée ne doit pas dépasser ${MAX_FOCUS_ERROR_CHARS} caractères.`,
    };
  }
  return { lines, error: null };
}

/** Vérifie qu’un fichier choisi pour la photo de brouillon est acceptable côté client. */
export function validateImageFile(file) {
  if (!file) return 'Aucun fichier sélectionné.';
  const name = String(file.name ?? '');
  const typeOk = ALLOWED_IMAGE_TYPES.includes(file.type);
  const extOk = ALLOWED_IMAGE_EXTENSIONS.test(name);
  if (!typeOk && !extOk) return 'La photo de brouillon doit être au format JPG, PNG ou WebP.';
  if (!typeOk && extOk) return null;
  if (!extOk && typeOk) return null;
  if (typeof file.size === 'number' && file.size > MAX_UPLOAD_BYTES) {
    return 'La photo dépasse la taille maximale de 25 Mo.';
  }
  if (file.size === 0) return 'Le fichier sélectionné est vide.';
  return null;
}

/** Formate une note sur 20 avec au plus deux décimales, virgule française. */
export function formatGrade(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}/20`;
}
