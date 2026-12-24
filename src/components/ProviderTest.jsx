import { useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  PlugZap,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api.js';

function AttemptsList({ attempts }) {
  if (!Array.isArray(attempts) || attempts.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1 border-t border-line pt-2 font-mono text-[10px] text-muted">
      {attempts.map((attempt, index) => (
        <li key={index} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-fg">{attempt.providerLabel ?? attempt.provider ?? 'Provider'}</span>
          <span className="text-dim">·</span>
          <span>{attempt.model ?? 'modèle inconnu'}</span>
          <span className="text-dim">·</span>
          <span className={attempt.ok ? 'text-ok' : 'text-danger'}>
            {attempt.skipped
              ? `ignoré (${attempt.code})`
              : attempt.ok
                ? `HTTP ${attempt.status ?? 200}`
                : `${attempt.status ?? attempt.code ?? 'erreur'}`}
          </span>
          {typeof attempt.durationMs === 'number' ? (
            <>
              <span className="text-dim">·</span>
              <span>{attempt.durationMs} ms</span>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Bouton « Tester la connexion » d'un provider, avec résultat détaillé.
 * Le test utilise la configuration enregistrée côté serveur (pas le brouillon).
 */
export function ProviderTest({ provider }) {
  const [phase, setPhase] = useState('idle');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const runTest = async () => {
    if (phase === 'testing') return;
    setPhase('testing');
    setResult(null);
    setError(null);
    try {
      const data = await api.testAiProvider(provider.id);
      setResult(data);
    } catch (err) {
      setError(err);
    } finally {
      setPhase('done');
    }
  };

  const failed = phase === 'done' && (Boolean(error) || result?.ok === false);
  const succeeded = phase === 'done' && result?.ok === true;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-sm"
          onClick={runTest}
          disabled={phase === 'testing'}
          title={
            provider.hasKey
              ? 'Teste ce provider seul avec la configuration enregistrée (pas le brouillon en cours)'
              : 'Teste ce provider avec la configuration enregistrée. Aucune clé n’est renseignée.'
          }
        >
          {phase === 'testing' ? (
            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          ) : (
            <PlugZap size={13} aria-hidden="true" />
          )}
          {phase === 'testing' ? 'Test en cours…' : 'Tester la connexion'}
        </button>
      </div>

      {phase === 'testing' ? (
        <p className="mt-2 font-mono text-[11px] text-muted" role="status">
          Appel de {provider.label} ({provider.model})…
        </p>
      ) : null}

      {succeeded ? (
        <div className="mt-2 border border-ok/40 bg-ok/[0.06] px-3 py-2.5" role="status">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ok">
            <CheckCircle2 size={14} aria-hidden="true" />
            Connexion OK
            <span className="font-mono font-normal text-muted">
              {result.model} · {result.latencyMs} ms
            </span>
          </div>
          {result.reply ? (
            <p className="mt-1 truncate font-mono text-[11px] text-muted">Réponse : « {result.reply} »</p>
          ) : null}
          <AttemptsList attempts={result.attempts} />
        </div>
      ) : null}

      {failed ? (
        <div className="mt-2 border border-danger/40 bg-danger/[0.07] px-3 py-2.5" role="alert">
          <div className="flex items-start gap-2 text-xs font-semibold text-danger">
            <XCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p>Échec de la connexion</p>
              <p className="mt-1 font-normal break-words text-danger/90">
                {error?.message || result?.error?.message || 'Erreur inconnue.'}
              </p>
              {result?.error?.code || error?.code ? (
                <p className="mt-1 font-mono text-[10px] font-normal text-muted">
                  Code : {result?.error?.code || error?.code}
                  {result?.latencyMs ? ` · ${result.latencyMs} ms` : ''}
                </p>
              ) : null}
            </div>
          </div>
          <AttemptsList attempts={result?.attempts ?? error?.details?.attempts ?? []} />
        </div>
      ) : null}
    </div>
  );
}
