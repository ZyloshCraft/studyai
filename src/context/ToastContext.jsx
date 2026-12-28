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
    ({ type = 'info', title = '', message = '', duration, action = null }) => {
      const id = nextId.current;
      nextId.current += 1;
      const safeAction =
        action && typeof action.onClick === 'function' && typeof action.label === 'string' && action.label.trim()
          ? { label: action.label.trim(), onClick: action.onClick }
          : null;
      const entry = { id, type, title, message, action: safeAction };
      setToasts((previous) => [...previous.slice(-3), entry]);
      const delay = duration ?? (type === 'error' ? 9000 : safeAction ? 8000 : 5000);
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
      success: (title, message, options = {}) => push({ ...options, type: 'success', title, message }),
      error: (title, message, options = {}) => push({ ...options, type: 'error', title, message }),
      warning: (title, message, options = {}) => push({ ...options, type: 'warning', title, message }),
      info: (title, message, options = {}) => push({ ...options, type: 'info', title, message }),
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
              className={`anim-rise pointer-events-auto flex items-start gap-3 border border-line border-l-2 ${style.border} bg-surface p-3 shadow-xl`}
            >
              <Icon size={16} className={`mt-0.5 shrink-0 ${style.iconColor}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-muted">
                  {item.title || style.label}
                </p>
                {item.message ? (
                  <p className="mt-0.5 text-dense leading-snug break-words text-fg">{item.message}</p>
                ) : null}
                {item.action ? (
                  <button
                    type="button"
                    className="btn btn-sm mt-2"
                    onClick={() => {
                      const run = item.action.onClick;
                      remove(item.id);
                      try {
                        run();
                      } catch {
                        // L'action de notification est superficielle : une erreur ne doit pas bloquer l'interface.
                      }
                    }}
                  >
                    {item.action.label}
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => remove(item.id)}
                className="-mt-1 -mr-1 shrink-0 rounded-lg p-2 text-dim transition-colors hover:text-fg"
                aria-label="Fermer la notification"
              >
                <X size={16} aria-hidden="true" />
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
