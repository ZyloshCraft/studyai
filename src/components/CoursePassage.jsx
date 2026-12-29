import { ArrowUpRight, BookOpen } from 'lucide-react';
import { useRouter } from '../lib/router.jsx';
import { useUi } from '../context/UiContext.jsx';

/** Construit le lien profond vers le passage du cours, ou `null` si le passage est inexploitable. */
function buildPassagePath(passage) {
  if (!passage || typeof passage !== 'object') return null;
  const resourceId = Number(passage.resourceId);
  if (!Number.isInteger(resourceId) || resourceId <= 0) return null;
  const params = new URLSearchParams();
  const sectionId = typeof passage.sectionId === 'string' ? passage.sectionId.trim() : '';
  const highlight = typeof passage.highlight === 'string' ? passage.highlight.trim() : '';
  if (sectionId) params.set('passage', sectionId);
  if (highlight) params.set('extrait', highlight);
  const query = params.toString();
  return `/resources/${resourceId}${query ? `?${query}` : ''}`;
}

/**
 * Bloc discret « À revoir dans le cours » affiché sous une erreur de quiz,
 * d'exercice ou de révision : titre de section, ressource, extrait du cours
 * et lien profond vers le lecteur (qui surligne et défile sur le passage).
 */
export function CoursePassage({ passage, className = '' }) {
  const ui = useUi();
  const router = useRouter();
  const to = buildPassagePath(passage);
  if (!to) return null;

  const sectionTitle = typeof passage.sectionTitle === 'string' ? passage.sectionTitle.trim() : '';
  const resourceTitle = typeof passage.resourceTitle === 'string' ? passage.resourceTitle.trim() : '';
  const excerpt = typeof passage.excerpt === 'string' ? passage.excerpt.trim() : '';
  const location = [sectionTitle, resourceTitle].filter(Boolean).join(' · ');

  // Depuis le lecteur de la même ressource, on remplace l'entrée courante pour
  // éviter un doublon /resources/:id dans l'historique : le retour ramène
  // directement à l'écran précédent le lecteur (chapitre, révision, etc.).
  const handleClick = (event) => {
    ui.closePractice();
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    router.navigate(to, { replace: router.pathname === `/resources/${Number(passage.resourceId)}` });
  };

  return (
    <div className={`rounded-lg border border-line bg-canvas/40 px-3 py-2.5 ${className}`}>
      <div className="flex items-start gap-2.5">
        <BookOpen size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-fg">À revoir dans le cours</p>
          {location ? (
            <p className="mt-0.5 text-xs leading-snug break-words text-dim">{location}</p>
          ) : null}
          {excerpt ? (
            <p className="mt-1.5 text-dense leading-relaxed break-words text-muted">« {excerpt} »</p>
          ) : null}
          <a
            href={to}
            onClick={handleClick}
            className="mt-1 inline-flex min-h-11 items-center gap-1 text-xs font-medium text-accent transition-colors hover:text-accent-strong sm:min-h-0"
          >
            Ouvrir le passage
            <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  );
}
