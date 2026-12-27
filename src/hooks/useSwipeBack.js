import { useEffect, useRef, useState } from 'react';

const EDGE_ZONE = 28;
const ENGAGE_DISTANCE = 12;
const COMPLETE_DISTANCE = 96;
const COMPLETE_VELOCITY = 0.55;

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function isInsideOverlay(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('[role="dialog"], [aria-modal="true"]'));
}

/**
 * Geste de retour par glissement depuis le bord gauche (tactile et stylet uniquement).
 * La page suit le doigt, revient en place si le geste est annulé, et déclenche
 * `onComplete` au-delà du seuil ou d'une vitesse suffisante. Sous
 * `prefers-reduced-motion`, le seuil suffit et la page ne suit pas le doigt.
 */
export function useSwipeBack({ enabled, blocked = false, onComplete }) {
  const [phase, setPhase] = useState('idle'); // 'idle' | 'drag' | 'settling'
  const [offset, setOffset] = useState(0);
  const enabledRef = useRef(enabled);
  const blockedRef = useRef(blocked);
  const onCompleteRef = useRef(onComplete);
  const settleTimer = useRef(null);
  enabledRef.current = enabled;
  blockedRef.current = blocked;
  onCompleteRef.current = onComplete;

  useEffect(() => {
    let gesture = null;

    const clearSettle = () => {
      if (settleTimer.current) {
        clearTimeout(settleTimer.current);
        settleTimer.current = null;
      }
    };

    const settle = () => {
      clearSettle();
      setPhase('settling');
      setOffset(0);
      settleTimer.current = setTimeout(() => {
        settleTimer.current = null;
        setPhase('idle');
      }, 240);
    };

    const detach = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      gesture = null;
    };

    function onMove(event) {
      if (!gesture || event.pointerId !== gesture.id) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (!gesture.engaged) {
        if (Math.abs(dx) < ENGAGE_DISTANCE && Math.abs(dy) < ENGAGE_DISTANCE) return;
        if (dx <= 0 || Math.abs(dy) > Math.abs(dx)) {
          detach();
          return;
        }
        gesture.engaged = true;
        clearSettle();
        setPhase('drag');
      }
      const now = performance.now();
      if (now > gesture.lastT) {
        gesture.velocity = (event.clientX - gesture.lastX) / (now - gesture.lastT);
        gesture.lastT = now;
        gesture.lastX = event.clientX;
      }
      gesture.dx = Math.max(0, dx);
      if (!gesture.reduced) {
        const width = window.innerWidth || 390;
        setOffset(Math.min(gesture.dx, width));
      }
    }

    function finish(event, cancelled) {
      if (!gesture || event.pointerId !== gesture.id) return;
      const current = gesture;
      detach();
      if (!current.engaged) {
        setPhase('idle');
        return;
      }
      const width = window.innerWidth || 390;
      const distance = current.reduced ? current.dx : Math.max(current.dx, 0);
      const velocityOk = current.velocity > COMPLETE_VELOCITY && current.dx > 32;
      const complete = !cancelled && (distance >= COMPLETE_DISTANCE || distance >= width * 0.34 || velocityOk);
      if (complete) {
        clearSettle();
        setPhase('idle');
        setOffset(0);
        onCompleteRef.current?.();
      } else {
        settle();
      }
    }

    function onUp(event) {
      finish(event, false);
    }

    function onCancel(event) {
      finish(event, true);
    }

    const onDown = (event) => {
      if (!enabledRef.current || blockedRef.current || gesture) return;
      if (event.pointerType === 'mouse' || !event.isPrimary) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      if (event.clientX > EDGE_ZONE) return;
      if (isInsideOverlay(event.target)) return;
      clearSettle();
      gesture = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastT: performance.now(),
        velocity: 0,
        dx: 0,
        engaged: false,
        reduced: prefersReducedMotion(),
      };
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    };

    window.addEventListener('pointerdown', onDown, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onDown);
      detach();
      clearSettle();
    };
  }, []);

  // Quitter la page ou bloquer le geste remet immédiatement la page en place.
  useEffect(() => {
    if (!enabled || blocked) {
      setPhase('idle');
      setOffset(0);
    }
  }, [enabled, blocked]);

  const style =
    phase === 'drag'
      ? { transform: `translate3d(${offset}px, 0, 0)`, transition: 'none' }
      : phase === 'settling'
        ? { transform: 'translate3d(0, 0, 0)', transition: 'transform 220ms var(--ease-paper)' }
        : undefined;

  return { phase, style, dragging: phase === 'drag' };
}
