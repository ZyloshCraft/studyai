import { useEffect, useId, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

/**
 * Menu d'actions secondaires (« … ») : regroupe renommer, déplacer, modifier et
 * supprimer derrière un seul bouton pour garder les lignes lisibles.
 * Fermeture au clic extérieur, à Échap et au redimensionnement ; navigation clavier
 * (flèches, Début, Fin) dans la liste d'actions.
 */
export function ActionMenu({
  items = [],
  label = 'Plus d’actions',
  align = 'right',
  triggerClassName = '',
  icon: TriggerIcon = MoreHorizontal,
  menuClassName = '',
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const focusFirstRef = useRef(false);
  const menuId = useId();

  const close = (returnFocus = false) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus?.();
  };

  // À l'ouverture : focus sur la première action si le menu a été ouvert au clavier.
  useEffect(() => {
    if (!open || !focusFirstRef.current) return;
    focusFirstRef.current = false;
    const first = menuRef.current?.querySelector('[role="menuitem"]:not([disabled])');
    first?.focus?.();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    };
    const onResize = () => setOpen(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const handleMenuKeyDown = (event) => {
    const entries = Array.from(
      menuRef.current?.querySelectorAll('[role="menuitem"]:not([disabled])') ?? [],
    );
    if (entries.length === 0) return;
    const current = entries.indexOf(document.activeElement);
    let nextIndex = null;
    if (event.key === 'ArrowDown') nextIndex = (current + 1 + entries.length) % entries.length;
    else if (event.key === 'ArrowUp') nextIndex = (current - 1 + entries.length) % entries.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = entries.length - 1;
    else if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    entries[nextIndex]?.focus?.();
  };

  if (items.length === 0) return null;

  return (
    <div className="relative shrink-0" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`btn btn-ghost btn-icon btn-sm ${triggerClassName}`}
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            focusFirstRef.current = true;
            setOpen(true);
          }
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        title={label}
      >
        <TriggerIcon size={16} aria-hidden="true" />
      </button>

      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          className={`anim-fade absolute top-full z-30 mt-1 w-max min-w-44 max-w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-line bg-panel p-1 shadow-lg ${
            align === 'left' ? 'left-0' : 'right-0'
          } ${menuClassName}`}
        >
          {items.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id ?? `${item.label}-${index}`}
                type="button"
                role="menuitem"
                disabled={Boolean(item.disabled)}
                title={item.title}
                onClick={() => {
                  if (item.disabled) return;
                  close();
                  item.onSelect?.();
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-dense transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  item.danger
                    ? 'text-danger hover:bg-danger/[0.08]'
                    : 'text-fg hover:bg-surface'
                }`}
              >
                {Icon ? (
                  <Icon
                    size={16}
                    className={item.danger ? '' : 'text-dim'}
                    aria-hidden="true"
                  />
                ) : null}
                <span className="min-w-0 truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
