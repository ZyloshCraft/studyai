import Ajv from 'ajv';
import { HttpError } from '../../lib/http-error.js';
import { chatCompletion } from './router.js';
import { JsonOutputError, parseJsonLoose, schemaExample, schemaToPrompt } from './json.js';
import { getAiConfig } from './config.js';

const ajv = new Ajv({ allErrors: true, strict: false });

/** Dédoublonne un tableau en conservant l'ordre (égalité JSON exacte). */
function dedupeItems(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = JSON.stringify(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Applique les contraintes que les grammaires locales n'appliquent pas toujours :
 * les doublons d'un tableau `uniqueItems` sont retirés avant validation Ajv.
 * Les autres contraintes (types, champs obligatoires, bornes) restent validées strictement.
 */
function normalizeAgainstSchema(value, schema) {
  if (!schema || typeof schema !== 'object') return value;
  if (Array.isArray(value)) {
    const items =
      schema.items && typeof schema.items === 'object'
        ? value.map((item) => normalizeAgainstSchema(item, schema.items))
        : value;
    return schema.uniqueItems === true ? dedupeItems(items) : items;
  }
  if (value && typeof value === 'object' && schema.properties && typeof schema.properties === 'object') {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      const childSchema = Object.hasOwn(schema.properties, key) ? schema.properties[key] : null;
      result[key] = childSchema ? normalizeAgainstSchema(item, childSchema) : item;
    }
    return result;
  }
  return value;
}

function summarizeValidationErrors(errors) {
  if (!Array.isArray(errors) || errors.length === 0) return 'schéma non respecté';
  return errors
    .slice(0, 5)
    .map((error) => {
      const path = error.instancePath || '/';
      let detail = error.message ?? 'valeur invalide';
      if (error.keyword === 'additionalProperties' && error.params?.additionalProperty) {
        detail = `propriété non autorisée « ${error.params.additionalProperty} »`;
      } else if (error.keyword === 'enum' && Array.isArray(error.params?.allowedValues)) {
        detail = `valeurs autorisées : ${error.params.allowedValues.join(', ')}`;
      } else if (error.keyword === 'required' && error.params?.missingProperty) {
        detail = `champ obligatoire manquant « ${error.params.missingProperty} »`;
      }
      return `${path} : ${detail}`;
    })
    .join(' ; ');
}

/**
 * Ajoute (ou fusionne) la consigne de sortie JSON stricte dans les messages.
 * Le schéma est fourni à l'IA, mais la validation réelle est faite côté backend par Ajv.
 */
export function withJsonInstruction(messages, schema, extraInstruction = '') {
  const instruction = [
    'Tu es un générateur de données structurées.',
    'Réponds EXCLUSIVEMENT par un objet JSON valide, sans texte avant ni après, sans balises Markdown ni commentaires.',
    "N'invente aucun champ supplémentaire et respecte strictement les types et les valeurs autorisées par ce schéma JSON Schema :",
    schemaToPrompt(schema),
    'Exemple de structure du résultat (les valeurs « ... » sont à remplacer par le contenu réel ; ne recopie jamais le schéma) :',
    JSON.stringify(schemaExample(schema)),
    extraInstruction,
  ]
    .filter(Boolean)
    .join('\n');

  const prepared = messages.map((message) => ({ ...message }));
  const first = prepared[0];
  if (first && (first.role === 'system' || first.role === 'developer') && typeof first.content === 'string') {
    prepared[0] = { ...first, content: first.content ? `${first.content}\n\n${instruction}` : instruction };
  } else {
    prepared.unshift({ role: 'system', content: instruction });
  }
  return prepared;
}

/**
 * Demande une sortie JSON stricte à l'IA, la nettoie, la valide avec Ajv,
 * et relance en cas de JSON imparfait ou de schéma non respecté.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{
 *   messages: Array<{role: string, content: any}>,
 *   schema: object,
 *   temperature?: number,
 *   maxTokens?: number,
 *   requiresVision?: boolean,
 *   maxJsonAttempts?: number,
 *   extraInstruction?: string
 * }} request
 * @param {{ config?: object, chat?: typeof chatCompletion }} [options]
 */
export async function generateJson(db, request, options = {}) {
  if (!request || typeof request !== 'object') {
    throw HttpError.badRequest('Requête de génération JSON invalide.');
  }
  if (!Array.isArray(request.messages) || request.messages.length === 0) {
    throw HttpError.badRequest('Le champ « messages » doit être une liste non vide.');
  }
  if (!request.schema || typeof request.schema !== 'object' || Array.isArray(request.schema)) {
    throw HttpError.badRequest('Un schéma JSON est obligatoire pour une sortie structurée.');
  }

  let validate;
  try {
    validate = ajv.compile(request.schema);
  } catch (error) {
    throw new Error(`Schéma JSON invalide : ${error.message}`);
  }

  const config = options.config ?? getAiConfig(db);
  const chat = options.chat ?? chatCompletion;
  const configuredRetries = Number.isInteger(request.maxJsonAttempts)
    ? Math.max(0, Math.min(5, request.maxJsonAttempts))
    : config.jsonRetries;
  const maxAttempts = 1 + configuredRetries;

  let conversation = withJsonInstruction(request.messages, request.schema, request.extraInstruction ?? '');
  let lastFailure = '';
  let lastAttempts = [];
  const failures = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await chat(
      db,
      {
        messages: conversation,
        temperature: request.temperature,
        maxTokens: request.maxTokens,
        requiresVision: request.requiresVision,
        onlyProviders: request.onlyProviders,
        // Les providers compatibles (Ollama) contraignent le décodage sur le schéma :
        // même un petit modèle local ne peut plus recopier le schéma au lieu de le remplir.
        responseFormat: {
          type: 'json_schema',
          json_schema: {
            name: 'reponse_structuree',
            strict: true,
            schema: request.schema,
          },
        },
      },
      { config },
    );
    lastAttempts = response.attempts;

    try {
      const parsed = parseJsonLoose(response.content);
      const data = normalizeAgainstSchema(parsed, request.schema);
      if (!validate(data)) {
        throw new JsonOutputError(`JSON non conforme au schéma (${summarizeValidationErrors(validate.errors)}).`, response.content);
      }
      return {
        data,
        provider: response.provider,
        providerLabel: response.providerLabel,
        model: response.model,
        usage: response.usage,
        attempts: response.attempts,
        usedFallback: response.usedFallback,
        jsonAttempts: attempt,
        failures,
      };
    } catch (error) {
      if (!(error instanceof JsonOutputError)) throw error;
      lastFailure = error.message;
      failures.push({
        attempt,
        provider: response.provider,
        message: error.message,
      });
      if (attempt >= maxAttempts) break;

      // On renvoie la sortie fautive (bornée) pour que le modèle se corrige lui-même.
      conversation = [
        ...conversation,
        { role: 'assistant', content: response.content.slice(0, 8000) },
        {
          role: 'user',
          content:
            `Ta réponse précédente est invalide : ${error.message}\n` +
            'Corrige-la et renvoie UNIQUEMENT le JSON valide, conforme au schéma, sans texte ni balises Markdown.',
        },
      ];
    }
  }

  throw new HttpError(
    502,
    'AI_INVALID_JSON',
    `L'IA n'a pas produit de JSON valide après ${maxAttempts} tentative(s). Dernière erreur : ${lastFailure}`,
    { attempts: lastAttempts, failures },
  );
}
