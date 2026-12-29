/**
 * Ancrage local des erreurs vers le passage du cours correspondant.
 *
 * Déterministe et sans appel IA : l'extrait renvoyé provient littéralement du
 * contenu de la ressource de l'élève (débarrassé de sa syntaxe Markdown pour
 * l'affichage). On préfère ne rien afficher plutôt qu'un passage douteux.
 */
import { extractKeywords } from './context.js';
import { buildChunkRows } from '../resources/chunking.js';

const MAX_EXCERPT_CHARS = 320;
const MAX_HIGHLIGHT_CHARS = 96;
const MAX_QUERY_CHARS = 3000;
const MIN_DISTINCT_KEYWORDS = 2;
const SINGLE_KEYWORD_MIN_LENGTH = 7;
const SINGLE_KEYWORD_MIN_WEIGHT = 1.5;

/** Mots trop génériques (consignes, méta-vocabulaire des corrections) pour désigner une notion. */
const EXTRA_STOPWORDS = new Set([
  'exercice', 'exercices', 'question', 'questions', 'chapitre', 'chapitres',
  'reponse', 'reponses', 'eleve', 'eleves', 'consigne', 'enonce', 'corrige',
  'correction', 'erreur', 'erreurs', 'oubli', 'oublis', 'conseil', 'conseils',
  'aide', 'bonne', 'mauvaise', 'vrai', 'faux', 'proposition', 'propositions',
  'option', 'options', 'suivant', 'suivante', 'precedent', 'precedente',
]);

const MATH_SYMBOLS = {
  times: '×', cdot: '·', div: '÷', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥',
  ne: '≠', neq: '≠', approx: '≈', infty: '∞', alpha: 'α', beta: 'β', gamma: 'γ',
  delta: 'Δ', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ',
  phi: 'φ', omega: 'ω', sqrt: '√', sum: '∑', int: '∫', partial: '∂', rightarrow: '→',
  to: '→', Rightarrow: '⇒', iff: '⇔', in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩',
};

function foldToken(token) {
  return String(token ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

function normalizeToken(token) {
  return token.length >= 5 && /[sx]$/.test(token) ? token.slice(0, -1) : token;
}

function cleanForKeywords(text) {
  return String(text ?? '')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .slice(0, MAX_QUERY_CHARS);
}

/** Mots-clés normalisés (pluriel simple et méta-vocabulaire filtrés) d'un texte. */
function normalizeKeywords(text) {
  const keywords = new Set();
  for (const token of extractKeywords(cleanForKeywords(text))) {
    const normalized = normalizeToken(token);
    if (normalized.length < 3 || EXTRA_STOPWORDS.has(normalized)) continue;
    keywords.add(normalized);
  }
  return keywords;
}

function mathToPlain(expr) {
  let text = String(expr ?? '');
  for (let pass = 0; pass < 3; pass += 1) {
    text = text.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
  }
  text = text.replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)');
  text = text.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1');
  text = text.replace(/\\(?:left|right|displaystyle|limits|quad|qquad|[,;!:])\s*/g, ' ');
  text = text.replace(/\\([a-zA-Z]+)/g, (match, name) => MATH_SYMBOLS[name] ?? name);
  text = text.replace(/\\/g, '');
  text = text.replace(/[{}]/g, '');
  return text.replace(/\s+/g, ' ').trim();
}

function stripMarkdownInline(text) {
  let out = String(text ?? '');
  out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  out = out.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  out = out.replace(/`([^`]+)`/g, '$1');
  out = out.replace(/(\*\*|__|\*|~~)/g, '');
  out = out.replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1');
  return out.replace(/\s+/g, ' ').trim();
}

/** Convertit un fragment Markdown en texte lisible (affichage de l'extrait, mots-clés). */
export function markdownToPlain(markdown) {
  let text = String(markdown ?? '');
  if (!text.trim()) return '';
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/~~~[\s\S]*?~~~/g, ' ');
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => ` ${mathToPlain(expr)} `);
  text = text.replace(/\$([^$\n]+?)\$/g, (_, expr) => ` ${mathToPlain(expr)} `);
  text = text.replace(/<[^>]+>/g, ' ');
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, '');
  text = text.replace(/^\s{0,3}>\s?/gm, '');
  text = text.replace(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, ' ');
  text = stripMarkdownInline(text);
  return text.replace(/\s+/g, ' ').trim();
}

/** Même règle d'identifiant que le lecteur (`MarkdownView`). */
export function slugifyHeading(text) {
  const slug = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'section';
}

const ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const HTML_HEADING = /^ {0,3}<h([23])(?:\s[^>]*)?>(.*?)<\/h\1>\s*$/i;

function headingTitle(raw) {
  const withMath = String(raw ?? '').replace(/\$([^$]+)\$/g, '$1');
  return stripMarkdownInline(withMath);
}

/**
 * Découpe un Markdown en sections selon les titres h2/h3, avec le même
 * numéro d'ordre et le même identifiant que ceux générés par le lecteur.
 * Les titres h1 réinitialisent la section ; h4 et suivants restent dans la
 * section courante (ils ne figurent pas dans le sommaire du lecteur).
 *
 * @returns {{ sectionTitle: string|null, sectionId: string|null, body: string }[]}
 */
export function splitResourceSections(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const sections = [];
  let current = { sectionTitle: null, sectionId: null, lines: [] };
  let headingIndex = 0;
  let fence = null;

  const flush = () => {
    const body = current.lines.join('\n').trim();
    if (body) {
      sections.push({
        sectionTitle: current.sectionTitle,
        sectionId: current.sectionId,
        body,
      });
    }
    current = { sectionTitle: current.sectionTitle, sectionId: current.sectionId, lines: [] };
  };

  const applyHeading = (level, rawTitle) => {
    const cleaned = headingTitle(rawTitle);
    if (level === 2 || level === 3) {
      flush();
      const title = cleaned || `Section ${headingIndex + 1}`;
      // Même règle que MarkdownView : le slug porte sur le texte brut du titre (même vide).
      const id = `section-${headingIndex}-${slugifyHeading(cleaned)}`;
      headingIndex += 1;
      current = { sectionTitle: title, sectionId: id, lines: [] };
      return;
    }
    if (level === 1) {
      flush();
      current = { sectionTitle: null, sectionId: null, lines: [] };
      return;
    }
    // h4..h6 : le titre reste consultable comme texte de la section courante.
    if (cleaned) current.lines.push(cleaned);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (fence) {
      const closing = new RegExp(`^ {0,3}${fence.char}{${fence.len},}[ \\t]*$`);
      if (closing.test(line)) fence = null;
      current.lines.push(line);
      continue;
    }
    const fenceMatch = FENCE_OPEN.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      fence = { char: marker[0] === '`' ? '`' : '~', len: marker.length };
      current.lines.push(line);
      continue;
    }
    const atx = ATX_HEADING.exec(line);
    if (atx) {
      applyHeading(atx[1].length, atx[2] ?? '');
      continue;
    }
    if (line.trim() && i + 1 < lines.length && !/^ {0,3}(?:\d+[.)]|[-*+])\s/.test(line)) {
      const under = SETEXT_UNDERLINE.exec(lines[i + 1]);
      if (under) {
        applyHeading(under[1][0] === '=' ? 1 : 2, line);
        i += 1;
        continue;
      }
    }
    const html = HTML_HEADING.exec(line);
    if (html) {
      applyHeading(Number(html[1]), html[2].replace(/<[^>]+>/g, ' '));
      continue;
    }
    // Titre ATX ou HTML placé dans une citation : MarkdownView le rend aussi en h2/h3.
    const quoted = line.replace(/^ {0,3}(?:>[ \t]?)+/, '');
    if (quoted !== line) {
      const quotedAtx = ATX_HEADING.exec(quoted);
      if (quotedAtx) {
        applyHeading(quotedAtx[1].length, quotedAtx[2] ?? '');
        continue;
      }
      const quotedHtml = HTML_HEADING.exec(quoted);
      if (quotedHtml) {
        applyHeading(Number(quotedHtml[1]), quotedHtml[2].replace(/<[^>]+>/g, ' '));
        continue;
      }
    }
    current.lines.push(line);
  }
  flush();
  return sections;
}

function resourceDisplayContent(resource) {
  const formatted = typeof resource.formattedContent === 'string' ? resource.formattedContent.trim() : '';
  if (formatted) return resource.formattedContent;
  const raw = typeof resource.content === 'string' ? resource.content.trim() : '';
  return raw ? resource.content : '';
}

function collectCandidates(resources) {
  const candidates = [];
  for (const resource of resources) {
    const markdown = resourceDisplayContent(resource);
    if (!markdown) continue;
    for (const section of splitResourceSections(markdown)) {
      for (const chunk of buildChunkRows(section.body)) {
        const plain = markdownToPlain(chunk.content);
        if (plain.length < 12) continue;
        candidates.push({
          resourceId: resource.id,
          resourceTitle: resource.title,
          sectionTitle: section.sectionTitle,
          sectionId: section.sectionId,
          plain,
          keywords: normalizeKeywords(plain),
          titleKeywords: normalizeKeywords(section.sectionTitle ?? ''),
        });
      }
    }
  }
  return candidates;
}

/**
 * Prépare l'index des passages d'un chapitre. Si `resourceId` est fourni
 * (question/exercice généré à partir d'une seule ressource), la recherche
 * reste limitée à cette ressource.
 */
export function createPassageIndex(db, { chapterId, resourceId = null } = {}) {
  const chapterKey = Number(chapterId);
  if (!Number.isInteger(chapterKey) || chapterKey <= 0) {
    return { candidates: [], df: new Map(), total: 0 };
  }
  let rows = db
    .prepare(
      `SELECT id, title, content, formatted_content
       FROM resources
       WHERE chapter_id = ? AND deleted_at IS NULL
       ORDER BY position, id`,
    )
    .all(chapterKey);
  if (resourceId !== null && resourceId !== undefined) {
    const wanted = Number(resourceId);
    rows = rows.filter((row) => row.id === wanted);
  }
  const resources = rows.map((row) => ({
    id: row.id,
    title: row.title,
    content: row.content ?? '',
    formattedContent: row.formatted_content ?? '',
  }));
  const candidates = collectCandidates(resources);
  const df = new Map();
  for (const candidate of candidates) {
    const unique = new Set([...candidate.keywords, ...candidate.titleKeywords]);
    for (const keyword of unique) df.set(keyword, (df.get(keyword) ?? 0) + 1);
  }
  return { candidates, df, total: candidates.length };
}

function keywordWeight(index, keyword) {
  const df = index.df.get(keyword) ?? 0;
  return Math.log(1 + index.total / (1 + df));
}

const WORD_PATTERN = /[\p{L}\p{N}]+/gu;

function tokenPositions(text) {
  const tokens = [];
  WORD_PATTERN.lastIndex = 0;
  let match = WORD_PATTERN.exec(text);
  while (match !== null) {
    tokens.push({
      value: match[0],
      start: match.index,
      end: match.index + match[0].length,
      normalized: normalizeToken(foldToken(match[0])),
    });
    match = WORD_PATTERN.exec(text);
  }
  return tokens;
}

function buildExcerpt(plain, matchedKeywords, maxChars) {
  const clean = String(plain ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return { excerpt: '', highlight: '' };
  const tokens = tokenPositions(clean);
  const anchorIndex = tokens.findIndex((token) => matchedKeywords.has(token.normalized));
  const limit = Math.min(Math.max(120, Number(maxChars) || MAX_EXCERPT_CHARS), 600);

  let start = 0;
  let end = clean.length;
  if (clean.length > limit) {
    if (anchorIndex >= 0) {
      const anchor = tokens[anchorIndex];
      start = Math.max(0, anchor.start - Math.floor(limit * 0.3));
      end = Math.min(clean.length, start + limit);
      if (end - start < limit) start = Math.max(0, end - limit);
    } else {
      end = limit;
    }
    if (start > 0) {
      const space = clean.indexOf(' ', start);
      if (space !== -1 && space < end - 10) start = space + 1;
    }
    if (end < clean.length) {
      const space = clean.lastIndexOf(' ', end);
      if (space > start + 10) end = space;
    }
  }

  const inner = clean.slice(start, end).trim();
  const excerpt = `${start > 0 ? '… ' : ''}${inner}${end < clean.length ? ' …' : ''}`;

  let highlight = '';
  if (anchorIndex >= 0) {
    const anchor = tokens[anchorIndex];
    highlight = clean.slice(anchor.start, anchor.end);
  } else {
    highlight = inner.split(/\s+/).slice(0, 6).join(' ');
  }
  highlight = highlight.trim().slice(0, MAX_HIGHLIGHT_CHARS).trim();
  return { excerpt, highlight };
}

/** Cherche le meilleur passage pour une requête dans un index déjà construit. */
export function findPassageInIndex(index, query, { maxChars = MAX_EXCERPT_CHARS } = {}) {
  if (!index || index.total === 0) return null;
  const queryKeywords = normalizeKeywords(query);
  if (queryKeywords.size === 0) return null;

  let best = null;
  for (let order = 0; order < index.candidates.length; order += 1) {
    const candidate = index.candidates[order];
    const matched = [];
    let score = 0;
    for (const keyword of queryKeywords) {
      const inText = candidate.keywords.has(keyword);
      const inTitle = candidate.titleKeywords.has(keyword);
      if (!inText && !inTitle) continue;
      const weight = keywordWeight(index, keyword);
      score += weight * ((inText ? 1 : 0) + (inTitle ? 0.5 : 0));
      matched.push({ keyword, weight });
    }
    if (matched.length === 0) continue;
    const strongest = matched.reduce((top, item) => (item.weight > top.weight ? item : top), matched[0]);
    const allowed =
      matched.length >= MIN_DISTINCT_KEYWORDS ||
      (strongest.keyword.length >= SINGLE_KEYWORD_MIN_LENGTH && strongest.weight >= SINGLE_KEYWORD_MIN_WEIGHT);
    if (!allowed) continue;
    if (!best || score > best.score + 1e-9) {
      best = { candidate, matched, score };
    }
  }
  if (!best) return null;

  const matchedSet = new Set(best.matched.map((item) => item.keyword));
  const { excerpt, highlight } = buildExcerpt(best.candidate.plain, matchedSet, maxChars);
  if (!excerpt) return null;
  return {
    resourceId: best.candidate.resourceId,
    resourceTitle: best.candidate.resourceTitle,
    sectionTitle: best.candidate.sectionTitle,
    sectionId: best.candidate.sectionId,
    excerpt,
    highlight,
  };
}

/** Trouve le passage d'un chapitre correspondant à une requête (ou `null`). */
export function findCoursePassage(db, { chapterId, resourceId = null, query, maxChars = MAX_EXCERPT_CHARS } = {}) {
  const index = createPassageIndex(db, { chapterId, resourceId });
  return findPassageInIndex(index, query, { maxChars });
}

/** Texte de recherche d'une question : énoncé, bonne réponse et explication. */
export function buildQuestionQuery(question) {
  if (!question) return '';
  const isChoice = question.type === 'qcm' || question.type === 'true_false';
  const expected = isChoice
    ? question.options?.[question.correctIndex] ?? ''
    : (question.answers ?? []).join(' ');
  return [question.prompt, expected, question.explanation].filter(Boolean).join('\n');
}

/**
 * Ajoute `feedback.coursePassage` quand une réponse révélée est fausse et
 * qu'un passage du cours correspond. Ne modifie rien pour une bonne réponse.
 */
export function attachQuestionPassage(db, question, feedback, isCorrect) {
  if (!feedback || !feedback.revealed || !feedback.answered || isCorrect !== false) return feedback;
  const passage = findCoursePassage(db, {
    chapterId: question?.chapterId,
    resourceId: question?.resourceId ?? null,
    query: buildQuestionQuery(question),
  });
  if (passage) feedback.coursePassage = passage;
  return feedback;
}

/**
 * Associe à chaque erreur d'un corrigé d'exercice le passage du cours
 * correspondant. Une même section n'est proposée qu'une fois.
 *
 * @returns {{ errorIndex: number, resourceId: number, resourceTitle: string,
 *   sectionTitle: string|null, sectionId: string|null, excerpt: string, highlight: string }[]}
 */
export function attachExercisePassages(
  db,
  { chapterId, resourceId = null, exerciseTitle = '', errors } = {},
) {
  if (!Array.isArray(errors) || errors.length === 0) return [];
  const index = createPassageIndex(db, { chapterId, resourceId });
  if (index.total === 0) return [];
  const passages = [];
  const seen = new Set();
  errors.forEach((item, errorIndex) => {
    if (!item || typeof item !== 'object') return;
    const query = [exerciseTitle, item.description, item.conseil].filter(Boolean).join('\n');
    const passage = findPassageInIndex(index, query);
    if (!passage) return;
    const key = `${passage.resourceId}|${passage.sectionId ?? passage.excerpt.slice(0, 80)}`;
    if (seen.has(key)) return;
    seen.add(key);
    passages.push({ errorIndex, ...passage });
  });
  return passages;
}
