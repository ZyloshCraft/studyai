/**
 * Estimation conservatrice du nombre de tokens.
 * En français, un token couvre environ 3,6 caractères ; on surestime donc
 * légèrement pour ne jamais dépasser la limite réelle d'un provider.
 */
export function estimateTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  return Math.ceil(text.length / 3.6);
}

const TRUNCATION_MARKER = '\n\n[… contenu tronqué pour respecter la limite du fournisseur …]\n\n';
export const IMAGE_TOKEN_ESTIMATE = 1000;
const MESSAGE_OVERHEAD_TOKENS = 4;
/** Marge de sécurité retirée du budget d'entrée de chaque provider. */
const SAFETY_MARGIN_TOKENS = 96;

function sliceSafe(text, start, end) {
  let from = Math.max(0, start);
  let to = Math.min(text.length, end);
  // Ne pas couper une paire de substituts (emoji, caractères hors BMP).
  if (from > 0 && from < text.length) {
    const code = text.charCodeAt(from);
    if (code >= 0xdc00 && code <= 0xdfff) from += 1;
  }
  if (to > 0 && to < text.length) {
    const code = text.charCodeAt(to - 1);
    if (code >= 0xd800 && code <= 0xdbff) to -= 1;
  }
  return text.slice(from, Math.max(from, to));
}

/**
 * Tronque un texte pour tenir dans `maxTokens`.
 * Conserve le début (70 %) et la fin (30 %) : les énoncés et les conclusions
 * restent visibles. Renvoie le texte tel quel s'il tient déjà.
 */
export function truncateTextToTokens(text, maxTokens) {
  if (typeof text !== 'string' || text.length === 0) return '';
  if (maxTokens <= 0) return '';
  if (estimateTokens(text) <= maxTokens) return text;

  const markerTokens = estimateTokens(TRUNCATION_MARKER);
  const usableTokens = maxTokens - markerTokens;
  if (usableTokens <= 80) {
    // Budget minuscule : on garde uniquement le début, sans marqueur.
    return sliceSafe(text, 0, Math.max(0, Math.floor(maxTokens * 3.6)));
  }
  const usableChars = Math.floor(usableTokens * 3.6);
  const headChars = Math.floor(usableChars * 0.7);
  const tailChars = usableChars - headChars;
  return sliceSafe(text, 0, headChars) + TRUNCATION_MARKER + sliceSafe(text, text.length - tailChars, text.length);
}

function countImages(content) {
  if (!Array.isArray(content)) return 0;
  return content.filter((part) => part && part.type === 'image_url').length;
}

/** Estime le coût en tokens d'un message (contenu texte + images + surcoût). */
export function estimateMessageTokens(message) {
  if (!message || typeof message !== 'object') return MESSAGE_OVERHEAD_TOKENS;
  const content = message.content;
  let tokens = MESSAGE_OVERHEAD_TOKENS;
  if (typeof content === 'string') {
    tokens += estimateTokens(content);
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (typeof part === 'string') tokens += estimateTokens(part);
      else if (part && part.type === 'text') tokens += estimateTokens(part.text ?? '');
      else if (part && part.type === 'image_url') tokens += IMAGE_TOKEN_ESTIMATE;
    }
  }
  return tokens;
}

export function estimateMessagesTokens(messages) {
  return messages.reduce((total, message) => total + estimateMessageTokens(message), 0);
}

/** Détecte si au moins un message contient une image (partie `image_url`). */
export function messagesContainImage(messages) {
  return messages.some((message) => countImages(message?.content) > 0);
}

function cloneMessages(messages) {
  return messages.map((message) => ({
    ...message,
    content: Array.isArray(message.content)
      ? message.content.map((part) => (part && typeof part === 'object' ? { ...part } : part))
      : message.content,
  }));
}

/**
 * Réduit les textes des messages ciblés pour retirer `tokensToRemove` tokens.
 * Les plus longs sont réduits en priorité, sans descendre sous `minTokensPerPart`
 * tant qu'un autre texte dépasse ce plancher.
 * @returns {number} Tokens restant à retirer
 */
function shrinkLargestTextParts(messages, indices, tokensToRemove, minTokensPerPart = 0) {
  let remaining = tokensToRemove;
  for (let guard = 0; guard < 128 && remaining > 0; guard += 1) {
    let best = null;
    for (const messageIndex of indices) {
      const message = messages[messageIndex];
      const content = message.content;
      if (typeof content === 'string') {
        const tokens = estimateTokens(content);
        if (tokens > minTokensPerPart && (!best || tokens > best.tokens)) {
          best = { messageIndex, partIndex: -1, tokens };
        }
      } else if (Array.isArray(content)) {
        content.forEach((part, partIndex) => {
          if (part && typeof part === 'object' && part.type === 'text') {
            const tokens = estimateTokens(part.text ?? '');
            if (tokens > minTokensPerPart && (!best || tokens > best.tokens)) {
              best = { messageIndex, partIndex, tokens };
            }
          }
        });
      }
    }
    if (!best) break;

    const message = messages[best.messageIndex];
    const current = best.partIndex === -1 ? message.content : message.content[best.partIndex].text;
    const targetTokens = Math.max(minTokensPerPart, best.tokens - remaining);
    const nextText = truncateTextToTokens(current, targetTokens);
    const saved = best.tokens - estimateTokens(nextText);
    if (best.partIndex === -1) message.content = nextText;
    else message.content[best.partIndex].text = nextText;
    if (saved <= 0) break;
    remaining -= saved;
  }
  return remaining;
}

/**
 * Ajuste une liste de messages au budget d'entrée d'un provider :
 *   1. supprime l'historique le plus ancien (jamais le dernier message) ;
 *   2. tronque les textes les plus longs (en préservant début et fin) ;
 *   3. ne touche aux messages système qu'en dernier recours.
 * Renvoie `null` si même réduits (ex. nombreuses images) les messages ne tiennent pas.
 *
 * @param {Array<{role: string, content: string | Array<object>}>} messages
 * @param {number} maxInputTokens Limite d'entrée du provider (tokens)
 * @param {{ safetyMargin?: number }} [options]
 */
export function fitMessagesToBudget(messages, maxInputTokens, options = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const safetyMargin = options.safetyMargin ?? SAFETY_MARGIN_TOKENS;
  const usable = Math.max(64, maxInputTokens - safetyMargin);
  const fitted = cloneMessages(messages);
  if (estimateMessagesTokens(fitted) <= usable) return fitted;

  const systemIndices = [];
  const otherIndices = [];
  fitted.forEach((message, index) => {
    if (message.role === 'system' || message.role === 'developer') systemIndices.push(index);
    else otherIndices.push(index);
  });
  const lastIndex = fitted.length - 1;
  const keepLast = fitted[lastIndex]?.role !== 'system' ? lastIndex : -1;

  // 1. Retirer l'historique le plus ancien (conversation uniquement, jamais le système ni le dernier message).
  while (estimateMessagesTokens(fitted) > usable) {
    const droppable = fitted.findIndex(
      (message, index) =>
        index !== lastIndex && index !== keepLast && (message.role === 'user' || message.role === 'assistant'),
    );
    if (droppable === -1) break;
    fitted.splice(droppable, 1);
  }
  if (estimateMessagesTokens(fitted) <= usable) return fitted;

  // 2. Tronquer les textes non-système (plancher : 24 tokens pour préserver le début).
  const MIN_KEEP_TOKENS = 24;
  const activeOtherIndices = fitted
    .map((message, index) => ({ message, index }))
    .filter(({ message }) => message.role !== 'system' && message.role !== 'developer')
    .map(({ index }) => index);
  let remaining = shrinkLargestTextParts(fitted, activeOtherIndices, estimateMessagesTokens(fitted) - usable, MIN_KEEP_TOKENS);
  if (remaining <= 0 && estimateMessagesTokens(fitted) <= usable) return fitted;

  // 3. Puis les messages système, toujours avec le même plancher.
  const activeSystemIndices = fitted
    .map((message, index) => ({ message, index }))
    .filter(({ message }) => message.role === 'system' || message.role === 'developer')
    .map(({ index }) => index);
  remaining = shrinkLargestTextParts(fitted, activeSystemIndices, Math.max(0, estimateMessagesTokens(fitted) - usable), MIN_KEEP_TOKENS);
  if (estimateMessagesTokens(fitted) <= usable) return fitted;

  // 4. Dernier recours : retirer le plancher et réduire tous les textes.
  const allIndices = fitted.map((_, index) => index);
  shrinkLargestTextParts(fitted, allIndices, estimateMessagesTokens(fitted) - usable, 0);
  if (estimateMessagesTokens(fitted) <= usable) return fitted;

  // S'il reste des images, leur coût incompressible peut dépasser le budget.
  const imageCount = fitted.reduce((total, message) => total + countImages(message.content), 0);
  return imageCount > 0 ? null : fitted;
}
