import { useCallback, useEffect, useRef, useState } from 'react';

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Geste tactile de fermeture par glissement.
 * - `axis: 'y'` : tirer une feuille vers le bas (modales, panneau d’entraînement) ;
 * - `axis: 'x'` : tirer un tiroir vers la gauche (bibliothèque mobile).
 * Le glissement suit le doigt en temps réel, puis revient en place ou se termine
 * par la fermeture. Désactivé sous `prefers-reduced-motion` au profit d’un simple seuil.
 */
export function useDragDismiss({
  axis = 'y',
  onDismiss,
  targetRef,
  backdropRef,
  media = '',
  threshold = 96,
  disabled = false,
}) {
  const [dragging, setDragging] = useState(false);
  const gestureRef = useRef(null);
  const timerRef = useRef(null);
  const onDismissRef = useRef(onDismiss);
  const disabledRef = useRef(disabled);
  onDismissRef.current = onDismiss;
  disabledRef.current = disabled;

  const onPointerDown = useCallback(
    (event) => {
      if (disabledRef.current) return;
      if (event.isPrimary === false) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (media && typeof window.matchMedia === 'function' && !window.matchMedia(media).matches) {
        return;
      }
      const target = targetRef?.current;
      if (!target || gestureRef.current || timerRef.current !== null) return;
      const backdrop = backdropRef?.current ?? null;

      const gesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
        lastDist: 0,
        lastTime: performance.now(),
        velocity: 0,
        maxSize: 0,
        target,
        backdrop,
        onMove: null,
        onUp: null,
      };

      const detach = () => {
        window.removeEventListener('pointermove', gesture.onMove);
        window.removeEventListener('pointerup', gesture.onUp);
        window.removeEventListener('pointercancel', gesture.onUp);
        if (gestureRef.current === gesture) gestureRef.current = null;
      };

      gesture.onMove = (moveEvent) => {
        if (moveEvent.pointerId !== gesture.pointerId) return;
        const dx = moveEvent.clientX - gesture.startX;
        const dy = moveEvent.clientY - gesture.startY;
        const primary = axis === 'y' ? dy : -dx; // positif = direction de fermeture
        const cross = axis === 'y' ? dx : dy;

        if (!gesture.active) {
          // Geste incompatible (direction opposée ou axe perpendiculaire) : on laisse le scroll natif.
          if (primary < -8 || (Math.abs(cross) > 10 && Math.abs(cross) >= Math.abs(primary))) {
            detach();
            return;
          }
          if (primary < 7) return;
          gesture.active = true;
          target.style.transition = 'none';
          target.style.animation = 'none';
          if (backdrop) backdrop.style.animation = 'none';
          setDragging(true);
        }

        if (moveEvent.cancelable) moveEvent.preventDefault();
        const maxSize =
          axis === 'y'
            ? target.offsetHeight || window.innerHeight
            : target.offsetWidth || window.innerWidth;
        const dist = Math.min(maxSize, Math.max(0, primary));
        const now = performance.now();
        const dt = now - gesture.lastTime;
        if (dt > 0) {
          const instant = (dist - gesture.lastDist) / dt;
          gesture.velocity = gesture.velocity === 0 ? instant : gesture.velocity * 0.65 + instant * 0.35;
          gesture.lastDist = dist;
          gesture.lastTime = now;
        }
        gesture.maxSize = maxSize;
        target.style.transform =
          axis === 'y' ? `translate3d(0, ${dist}px, 0)` : `translate3d(${-dist}px, 0, 0)`;
        if (backdrop) backdrop.style.opacity = String(Math.max(0, 1 - dist / maxSize));
      };

      gesture.onUp = (upEvent) => {
        if (upEvent.pointerId !== gesture.pointerId) return;
        detach();
        if (!gesture.active) return;

        // Un glissement ne doit jamais déclencher le lien ou le bouton relâché dessous.
        const suppressClick = (clickEvent) => {
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
        };
        target.addEventListener('click', suppressClick, { capture: true, once: true });
        window.setTimeout(
          () => target.removeEventListener('click', suppressClick, { capture: true }),
          80,
        );

        const maxSize =
          gesture.maxSize ||
          (axis === 'y' ? target.offsetHeight : target.offsetWidth) ||
          window.innerHeight;
        const dist = gesture.lastDist;
        const reduce = prefersReducedMotion();
        const dismissed =
          upEvent.type !== 'pointercancel' &&
          (dist > Math.min(threshold, maxSize * 0.35) ||
            (gesture.velocity > 0.65 && dist > 48));

        if (dismissed) {
          const duration = reduce ? 0 : 170;
          target.style.transition = `transform ${duration}ms ${EASE}`;
          target.style.transform =
            axis === 'y' ? `translate3d(0, ${maxSize}px, 0)` : `translate3d(${-maxSize}px, 0, 0)`;
          if (backdrop) {
            backdrop.style.transition = `opacity ${duration}ms linear`;
            backdrop.style.opacity = '0';
          }
          timerRef.current = window.setTimeout(
            () => {
              timerRef.current = null;
              setDragging(false);
              onDismissRef.current?.();
            },
            reduce ? 0 : Math.max(0, duration - 20),
          );
        } else {
          const duration = reduce ? 0 : 220;
          target.style.transition = `transform ${duration}ms ${EASE}`;
          target.style.transform = 'translate3d(0, 0, 0)';
          if (backdrop) {
            backdrop.style.transition = `opacity ${duration}ms linear`;
            backdrop.style.opacity = '1';
          }
          timerRef.current = window.setTimeout(
            () => {
              timerRef.current = null;
              target.style.transition = '';
              target.style.transform = '';
              // L’animation d’entrée reste neutralisée pour ne pas rejouer au retour en place.
              target.style.animation = 'none';
              if (backdrop) {
                backdrop.style.transition = '';
                backdrop.style.opacity = '';
              }
              setDragging(false);
            },
            duration,
          );
        }
      };

      gestureRef.current = gesture;
      window.addEventListener('pointermove', gesture.onMove, { passive: false });
      window.addEventListener('pointerup', gesture.onUp);
      window.addEventListener('pointercancel', gesture.onUp);
    },
    [axis, backdropRef, media, targetRef, threshold],
  );

  useEffect(
    () => () => {
      const gesture = gestureRef.current;
      if (gesture) {
        window.removeEventListener('pointermove', gesture.onMove);
        window.removeEventListener('pointerup', gesture.onUp);
        window.removeEventListener('pointercancel', gesture.onUp);
        gestureRef.current = null;
      }
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  return { dragging, handlers: { onPointerDown } };
}
