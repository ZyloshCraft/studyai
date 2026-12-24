/** Schémas JSON stricts des sorties IA pour les exercices et leur correction. */

export const EXERCISE_GENERATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'statement'],
  properties: {
    title: {
      type: 'string',
      minLength: 3,
      maxLength: 160,
      pattern: '\\S',
    },
    statement: {
      type: 'string',
      minLength: 20,
      maxLength: 5000,
      pattern: '\\S',
    },
  },
};

const gradedText = (maxLength) => ({
  type: 'string',
  minLength: 1,
  maxLength,
  pattern: '\\S',
});

/** Correction détaillée : note /20, barème point par point, erreurs, méthode, corrigé. */
export const GRADING_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['grade', 'bareme', 'pointsJustes', 'erreurs', 'methodeAttendue', 'corrige'],
  properties: {
    grade: { type: 'number', minimum: 0, maximum: 20 },
    bareme: {
      type: 'array',
      minItems: 1,
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['critere', 'points', 'attribues', 'commentaire'],
        properties: {
          critere: gradedText(320),
          points: { type: 'number', minimum: 0.5, maximum: 20 },
          attribues: { type: 'number', minimum: 0, maximum: 20 },
          commentaire: { type: 'string', maxLength: 700 },
        },
      },
    },
    pointsJustes: {
      type: 'array',
      maxItems: 12,
      items: gradedText(600),
    },
    erreurs: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'description', 'conseil'],
        properties: {
          type: { type: 'string', enum: ['erreur', 'oubli'] },
          description: gradedText(600),
          conseil: gradedText(600),
        },
      },
    },
    methodeAttendue: gradedText(4000),
    corrige: gradedText(8000),
  },
};
