import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeRaw from 'rehype-raw';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { ExternalLink } from 'lucide-react';

const REMARK_PLUGINS = [remarkGfm, remarkMath];

const REHYPE_PLUGINS = [
  rehypeRaw,
  [rehypeKatex, { throwOnError: false, strict: false, errorColor: '#dc2626' }],
  [rehypeHighlight, { detect: true, ignoreMissing: true }],
];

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
          <ExternalLink size={11} className="ml-1 inline-block align-baseline" aria-hidden="true" />
        ) : null}
      </a>
    );
  },
};

/**
 * Rendu Markdown complet : GFM (tableaux, listes de tâches), HTML brut
 * (blocs `<details>`), formules LaTeX via KaTeX et coloration syntaxique
 * des blocs de code via highlight.js.
 */
export const MarkdownView = memo(function MarkdownView({ content, className = '' }) {
  if (typeof content !== 'string' || content.trim() === '') return null;
  return (
    <div className={`prose-study ${className}`}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
