import { memo, useEffect, useMemo, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeRaw from 'rehype-raw';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { ExternalLink } from 'lucide-react';
import { normalizeSearch } from '../lib/format.js';

const REMARK_PLUGINS = [remarkGfm, remarkMath];

const KATEX_OPTIONS = { throwOnError: false, strict: false, errorColor: '#dc2626' };
const HIGHLIGHT_OPTIONS = { detect: true, ignoreMissing: true };

const SKIP_TAGS = new Set([
  'code',
  'pre',
  'script',
  'style',
  'textarea',
  'svg',
  'mark',
  'kbd',
  'samp',
  'annotation',
]);

const SKIP_CLASS_PATTERN = /\b(katex|katex-display|math|math-inline|math-display|language-math|reader-match)\b/;

const COMPONENTS = {
  table: ({ node: _node, ...props }) => (
    <div className="table-scroll">
      <table {...props} />
    </div>
  ),
  a: ({ node: _node, href, children, ...props }) => {
    const external = typeof href === 'string' && /^https?:\/\//i.test(href);
    return (
      <a
        href={href}
        {...props}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {children}
        {external ? (
          <ExternalLink size={16} className="ml-1 inline-block align-baseline" aria-hidden="true" />
        ) : null}
      </a>
    );
  },
};

function classListOf(node) {
  const value = node?.properties?.className;
  if (Array.isArray(value)) return value.join(' ');
  if (typeof value === 'string') return value;
  return '';
}

function shouldSkip(node) {
  if (!node || node.type !== 'element') return false;
  if (SKIP_TAGS.has(node.tagName)) return true;
  return SKIP_CLASS_PATTERN.test(classListOf(node));
}

function collectText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.value || '';
  if (!Array.isArray(node.children)) return '';
  let text = '';
  for (const child of node.children) text += collectText(child);
  return text;
}

function slugify(text) {
  const slug = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'section';
}

/**
 * Replie un texte (casse et accents) tout en conservant, pour chaque caractère
 * replié, l'index du caractère d'origine. Les espaces consécutifs sont fusionnés.
 */
function foldWithMap(text) {
  let folded = '';
  const map = [];
  let lastWasSpace = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (/\s/.test(char)) {
      if (!lastWasSpace) {
        folded += ' ';
        map.push(index);
        lastWasSpace = true;
      }
      continue;
    }
    lastWasSpace = false;
    const decomposed = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (let part = 0; part < decomposed.length; part += 1) {
      const letter = decomposed[part];
      if (!letter) continue;
      folded += letter;
      map.push(index);
    }
  }
  return { folded, map };
}

function splitTextNode(value, needle, counter) {
  if (typeof value !== 'string' || value.length === 0 || !needle) return null;
  const { folded, map } = foldWithMap(value);
  if (folded.length < needle.length) return null;

  const parts = [];
  let cursor = 0;
  let searchFrom = 0;
  let matches = 0;
  while (searchFrom <= folded.length - needle.length) {
    const found = folded.indexOf(needle, searchFrom);
    if (found === -1) break;
    const start = map[found];
    const end = map[found + needle.length - 1] + 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) break;
    if (start > cursor) parts.push({ type: 'text', value: value.slice(cursor, start) });
    parts.push({
      type: 'element',
      tagName: 'mark',
      properties: { className: ['reader-match'] },
      children: [{ type: 'text', value: value.slice(start, end) }],
    });
    matches += 1;
    cursor = end;
    searchFrom = found + needle.length;
  }
  if (matches === 0) return null;
  if (cursor < value.length) parts.push({ type: 'text', value: value.slice(cursor) });
  counter.value += matches;
  return parts;
}

/**
 * Plugin rehype : identifiants déterministes sur les titres h2/h3 (pour le
 * sommaire) et surlignage des occurrences de la requête dans le texte.
 */
function createRehypeReaderEnhance(query, counter) {
  const needle = typeof query === 'string' ? normalizeSearch(query).replace(/\s+/g, ' ') : '';
  return () => (tree) => {
    let headingIndex = 0;
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      if (node.type === 'element' && (node.tagName === 'h2' || node.tagName === 'h3')) {
        node.properties = node.properties || {};
        node.properties.id = `section-${headingIndex}-${slugify(collectText(node))}`;
        headingIndex += 1;
      }
      const highlightParent = needle.length > 0 && !shouldSkip(node);
      const next = [];
      for (const child of node.children) {
        if (child.type === 'text') {
          if (highlightParent) {
            const parts = splitTextNode(child.value, needle, counter);
            if (parts) {
              next.push(...parts);
              continue;
            }
          }
          next.push(child);
        } else if (child.type === 'element') {
          if (!shouldSkip(child)) walk(child);
          next.push(child);
        } else {
          next.push(child);
        }
      }
      node.children = next;
    };
    counter.value = 0;
    walk(tree);
  };
}

/**
 * Rendu Markdown complet : GFM (tableaux, listes de tâches), HTML brut
 * (blocs `<details>`), formules LaTeX via KaTeX et coloration syntaxique
 * des blocs de code via highlight.js. `searchQuery` surligne les occurrences
 * dans le texte rendu et `onMatchCount` remonte le nombre de surlignages.
 */
export const MarkdownView = memo(function MarkdownView({
  content,
  className = '',
  searchQuery = '',
  onMatchCount,
}) {
  const matchCounterRef = useRef({ value: 0 });
  const onMatchCountRef = useRef(onMatchCount);
  onMatchCountRef.current = onMatchCount;

  const needle = typeof searchQuery === 'string' ? searchQuery.trim() : '';
  const hasContent = typeof content === 'string' && content.trim() !== '';

  const rehypePlugins = useMemo(
    () => [
      rehypeRaw,
      createRehypeReaderEnhance(needle, matchCounterRef.current),
      [rehypeKatex, KATEX_OPTIONS],
      [rehypeHighlight, HIGHLIGHT_OPTIONS],
    ],
    [needle],
  );

  if (!hasContent) {
    matchCounterRef.current.value = 0;
  }

  useEffect(() => {
    onMatchCountRef.current?.(hasContent ? matchCounterRef.current.value : 0);
  }, [content, needle, hasContent]);

  if (!hasContent) return null;
  return (
    <div className={`prose-study ${className}`}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={rehypePlugins}
        components={COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
