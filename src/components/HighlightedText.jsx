/**
 * Affiche un texte en surlignant les plages fournies par l'API de recherche
 * (`highlights: [{ start, end }]`, indices dans `text`).
 * Les plages invalides ou qui se chevauchent sont ignorées ou fusionnées sans erreur.
 */
export function HighlightedText({ text, highlights }) {
  const value = typeof text === 'string' ? text : '';
  if (!Array.isArray(highlights) || highlights.length === 0 || value.length === 0) {
    return value;
  }

  const ranges = highlights
    .filter(
      (range) =>
        range &&
        Number.isInteger(range.start) &&
        Number.isInteger(range.end) &&
        range.start >= 0 &&
        range.end <= value.length &&
        range.start < range.end,
    )
    .map((range) => ({ start: range.start, end: range.end }))
    .sort((left, right) => left.start - right.start);

  const merged = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
    else merged.push({ ...range });
  }
  if (merged.length === 0) return value;

  const parts = [];
  let cursor = 0;
  merged.forEach((range, index) => {
    if (range.start > cursor) parts.push(value.slice(cursor, range.start));
    parts.push(
      <mark key={`${range.start}-${index}`} className="search-mark">
        {value.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  });
  if (cursor < value.length) parts.push(value.slice(cursor));
  return parts;
}
