export const RESOURCE_TYPES = [
  { value: 'course', label: 'Cours', short: 'COURS' },
  { value: 'exercises', label: 'Exercices', short: 'EXOS' },
  { value: 'method_sheet', label: 'Fiche méthode', short: 'FICHE' },
  { value: 'exam', label: 'Examen', short: 'EXAM' },
];

export function resourceTypeMeta(type) {
  return (
    RESOURCE_TYPES.find((item) => item.value === type) ?? {
      value: String(type ?? ''),
      label: String(type ?? 'Inconnu'),
      short: String(type ?? '???').toUpperCase().slice(0, 6),
    }
  );
}

export const SOURCE_KIND_LABELS = {
  paste: 'Texte collé',
  file: 'Fichier importé',
  seed: 'Exemple intégré',
};

export function sourceKindLabel(kind) {
  return SOURCE_KIND_LABELS[kind] ?? 'Source inconnue';
}

export const PROVIDER_LABELS = {
  openrouter: 'OpenRouter',
  mistral: 'Mistral',
  github: 'GitHub Models',
  ollama: 'Ollama (local)',
};

export const UPLOAD_ACCEPT = '.pdf,.md,.markdown,.txt,.jpg,.jpeg,.png,.webp';
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_PASTE_CHARS = 400_000;
export const ALLOWED_UPLOAD_EXTENSIONS = ['pdf', 'md', 'markdown', 'txt', 'jpg', 'jpeg', 'png', 'webp'];

export const UPLOAD_FORMATS_TEXT =
  'PDF, Markdown (.md), texte (.txt) et images JPG, PNG ou WebP — 25 Mo maximum.';
