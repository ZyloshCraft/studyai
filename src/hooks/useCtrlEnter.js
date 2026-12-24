import { useEffect, useRef } from 'react';

/**
 * Exécute `handler` sur Ctrl+Entrée (ou Cmd+Entrée sur macOS) tant que
 * `enabled` est vrai. Le gestionnaire le plus récent est toujours appelé.
 */
export function useCtrlEnter(handler, enabled = true) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key !== 'Enter') return;
      event.preventDefault();
      handlerRef.current?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
