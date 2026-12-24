/** Schémas JSON stricts des sorties IA pour les quiz (validés par Ajv dans generateJson). */

export const QUIZ_KINDS = ['qcm', 'true_false', 'fill_blank', 'definition'];
export const QUIZ_QUESTION_COUNTS = [5, 10, 15, 20];
export const QUIZ_DIFFICULTIES = ['easy', 'medium', 'hard'];
export const QUIZ_FEEDBACK_MODES = ['immediate', 'end'];

const nonEmpty = (maxLength = 1200) => ({
  type: 'string',
  minLength: 1,
  maxLength,
  pattern: '\\S',
});

const shortAnswer = () => nonEmpty(160);
// Réponses acceptées (variantes) : tolérance de longueur, sinon une variante un peu verbeuse
// du petit modèle local fait rejeter toute la série. Le terme attendu reste borné à 160.
const acceptedAnswer = () => nonEmpty(600);

const explanationSchema = () => nonEmpty(1200);

const qcmFields = {
  prompt: nonEmpty(1200),
  options: {
    type: 'array',
    minItems: 4,
    maxItems: 4,
    uniqueItems: true,
    items: nonEmpty(320),
  },
  correctIndex: { type: 'integer', minimum: 0, maximum: 3 },
  explanation: explanationSchema(),
};

const trueFalseFields = {
  prompt: nonEmpty(1200),
  correctIndex: { type: 'integer', minimum: 0, maximum: 1 },
  explanation: explanationSchema(),
};

const fillBlankFields = {
  prompt: nonEmpty(1200),
  answers: {
    type: 'array',
    minItems: 1,
    maxItems: 6,
    uniqueItems: true,
    items: acceptedAnswer(),
  },
  explanation: explanationSchema(),
};

const definitionFields = {
  definition: nonEmpty(1200),
  term: shortAnswer(),
  acceptedAnswers: {
    type: 'array',
    minItems: 0,
    maxItems: 5,
    uniqueItems: true,
    items: acceptedAnswer(),
  },
  explanation: explanationSchema(),
};

function fieldsFor(kind) {
  switch (kind) {
    case 'qcm':
      return qcmFields;
    case 'true_false':
      return trueFalseFields;
    case 'fill_blank':
      return fillBlankFields;
    case 'definition':
      return definitionFields;
    default:
      throw new Error(`Type de question inconnu : ${kind}`);
  }
}

/** Schéma d'une série complète de `count` questions du type demandé. */
export function buildQuizSchema(kind, count) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['questions'],
    properties: {
      questions: {
        type: 'array',
        minItems: count,
        maxItems: count,
        items: {
          type: 'object',
          additionalProperties: false,
          required: Object.keys(fieldsFor(kind)),
          properties: fieldsFor(kind),
        },
      },
    },
  };
}

/** Schéma d'une question QCM unique (conversion d'une réponse de tuteur en question). */
export function buildSingleQcmSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: Object.keys(qcmFields),
    properties: qcmFields,
  };
}

/** Schéma de la vérification sémantique d'une réponse texte proche. */
export const SEMANTIC_CHECK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['equivalent', 'justification'],
  properties: {
    equivalent: { type: 'boolean' },
    justification: { type: 'string', maxLength: 600 },
  },
};
