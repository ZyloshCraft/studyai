import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

const ToastContext = createContext(null);

const TOAST_STYLES = {
  success: {
    icon: CheckCircle2,
    border: 'border-l-ok',
    iconColor: 'text-ok',
    label: 'Succès',
  },
  error: {
    icon: XCircle,
    border: 'border-l-danger',
    iconColor: 'text-danger',
    label: 'Erreur',
  },
  warning: {
    icon: AlertTriangle,
    border: 'border-l-warn',
    iconColor: 'text-warn',
    label: 'Attention',
  },
  info: {
    icon: Info,
    border: 'border-l-accent',
    iconColor: 'text-accent',
    label: 'Information',
  },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());
  const nextId = useRef(1);

  const remove = useCallback((id) => {
    setToasts((previous) => previous.filter((item) => item.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const push = useCallback(
    ({ type = 'info', title = '', message = '', duration }) => {
      const id = nextId.current;
      nextId.current += 1;
      const entry = { id, type, title, message };
      setToasts((previous) => [...previous.slice(-3), entry]);
      const delay = duration ?? (type === 'error' ? 9000 : 5000);
      const timer = setTimeout(() => remove(id), delay);
      timers.current.set(id, timer);
      return id;
    },
    [remove],
  );

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
      timers.current.clear();
    },
    [],
  );

  const toast = useMemo(
    () => ({
      push,
      remove,
      success: (title, message) => push({ type: 'success', title, message }),
      error: (title, message) => push({ type: 'error', title, message }),
      warning: (title, message) => push({ type: 'warning', title, message }),
      info: (title, message) => push({ type: 'info', title, message }),
    }),
    [push, remove],
  );

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        className="pointer-events-none fixed right-3 bottom-3 z-[80] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-2"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((item) => {
          const style = TOAST_STYLES[item.type] ?? TOAST_STYLES.info;
          const Icon = style.icon;
          return (
            <div
              key={item.id}
              role={item.type === 'error' ? 'alert' : 'status'}
              className={`anim-rise pointer-events-auto flex items-start gap-3 border border-line border-l-2 ${style.border} bg-surface p-3 shadow-xl shadow-slate-900/15`}
            >
              <Icon size={17} className={`mt-0.5 shrink-0 ${style.iconColor}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[10px] font-semibold tracking-[0.14em] text-muted uppercase">
                  {item.title || style.label}
                </p>
                {item.message ? (
                  <p className="mt-0.5 text-[13px] leading-snug break-words text-fg">{item.message}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => remove(item.id)}
                className="shrink-0 p-0.5 text-dim transition-colors hover:text-fg"
                aria-label="Fermer la notification"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast doit être utilisé dans ToastProvider.');
  return context;
}
