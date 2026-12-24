import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  CircleDot,
  Globe,
  Info,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Thermometer,
  Trash2,
} from 'lucide-react';
import { useSettings } from '../context/SettingsContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { PageContainer } from '../components/Page.jsx';
import { ConnectionErrorState, ErrorState, LoadingState } from '../components/States.jsx';
import { ProviderFormModal } from '../components/ProviderFormModal.jsx';
import { ProviderTest } from '../components/ProviderTest.jsx';
import { moveItem } from '../lib/library.js';
import { formatNumber } from '../lib/format.js';

const TEMPERATURE_PRESETS = [
  { label: 'Déterministe', value: 0 },
  { label: 'Équilibré', value: 0.3 },
  { label: 'Créatif', value: 0.8 },
];

function draftFromAi(ai) {
  const providers = {};
  for (const id of ai.providerOrder) {
    const provider = ai.providers[id] ?? {};
    providers[id] = {
      enabled: Boolean(provider.enabled),
      model: provider.model ?? '',
      visionModel: provider.visionModel ?? '',
    };
  }
  return {
    providerOrder: [...ai.providerOrder],
    providers,
    temperature: ai.temperature,
  };
}

function formatTemperature(value) {
  return Number(value).toFixed(2).replace('.', ',');
}

function SavedStatusChip({ provider }) {
  if (!provider.enabled) {
    return (
      <span className="chip" title="Provider désactivé dans la configuration enregistrée">
        <CircleDot size={16} aria-hidden="true" />
        Désactivé
      </span>
    );
  }
  if (provider.ready) {
    return (
      <span className="chip chip-ok" title="Provider activé, configuré et prêt à répondre">
        <Check size={16} aria-hidden="true" />
        Prêt
      </span>
    );
  }
  if (provider.requiresKey && !provider.hasKey) {
    return (
      <span
        className="chip chip-warn"
        title={
          provider.custom
            ? 'Clé API absente : ajoutez-la en modifiant ce provider'
            : `Clé absente dans .env (${provider.keyEnv})`
        }
      >
        <KeyRound size={16} aria-hidden="true" />
        Clé absente
      </span>
    );
  }
  return (
    <span className="chip chip-warn" title="Configuration incomplète">
      <AlertTriangle size={16} aria-hidden="true" />
      Incomplet
    </span>
  );
}

export function SettingsPage() {
  const { ai, status, error, reload, refresh, save, removeProvider } = useSettings();
  const toast = useToast();
  const ui = useUi();
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [providerModal, setProviderModal] = useState(null);

  useEffect(() => {
    if (ai && draft === null) setDraft(draftFromAi(ai));
  }, [ai, draft]);

  const changes = useMemo(() => {
    if (!ai || !draft) return { payload: {}, dirty: false, count: 0 };
    const payload = {};
    let count = 0;

    if (draft.providerOrder.join(',') !== ai.providerOrder.join(',')) {
      payload.providerOrder = draft.providerOrder;
      count += 1;
    }

    const providerPatches = {};
    for (const id of ai.providerOrder) {
      const saved = ai.providers[id] ?? {};
      const next = draft.providers[id];
      if (!next) continue;
      const patch = {};
      if (next.enabled !== Boolean(saved.enabled)) patch.enabled = next.enabled;
      if (next.model.trim() !== (saved.model ?? '')) patch.model = next.model.trim();
      if (next.visionModel.trim() !== (saved.visionModel ?? '')) patch.visionModel = next.visionModel.trim();
      if (Object.keys(patch).length > 0) {
        providerPatches[id] = patch;
        count += 1;
      }
    }
    if (Object.keys(providerPatches).length > 0) payload.providers = providerPatches;

    if (Math.abs(draft.temperature - ai.temperature) > 1e-9) {
      payload.temperature = draft.temperature;
      count += 1;
    }

    return { payload, dirty: count > 0, count };
  }, [ai, draft]);

  if (!ai) {
    if (status === 'loading') {
      return (
        <PageContainer>
          <LoadingState label="Chargement de la configuration IA…" />
        </PageContainer>
      );
    }
    return (
      <PageContainer>
        {error?.code === 'NETWORK_ERROR' ? (
          <ConnectionErrorState message={error?.message} onRetry={reload} />
        ) : (
          <ErrorState
            title="Configuration IA indisponible"
            message={error?.message}
            onRetry={reload}
          />
        )}
      </PageContainer>
    );
  }

  if (!draft) {
    return (
      <PageContainer>
        <LoadingState label="Préparation des paramètres…" />
      </PageContainer>
    );
  }

  const moveProvider = (index, delta) => {
    setDraft((previous) => {
      if (!previous) return previous;
      const nextOrder = moveItem(previous.providerOrder, index, delta);
      if (!nextOrder) return previous;
      return { ...previous, providerOrder: nextOrder };
    });
    if (actionError) setActionError('');
  };

  const patchProvider = (id, field, value) => {
    setDraft((previous) => {
      if (!previous) return previous;
      return {
        ...previous,
        providers: {
          ...previous.providers,
          [id]: { ...previous.providers[id], [field]: value },
        },
      };
    });
    if (actionError) setActionError('');
  };

  const setTemperature = (value) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return;
    const clamped = Math.min(2, Math.max(0, Math.round(numeric * 100) / 100));
    setDraft((previous) => (previous ? { ...previous, temperature: clamped } : previous));
    if (actionError) setActionError('');
  };

  const handleReset = () => {
    if (busy) return;
    setDraft(draftFromAi(ai));
    setActionError('');
  };

  const handleSave = async () => {
    if (busy || !changes.dirty) return;
    for (const id of draft.providerOrder) {
      const next = draft.providers[id];
      const label = ai.providers[id]?.label ?? id;
      if (!next.model.trim()) {
        setActionError(`Le modèle principal de ${label} est obligatoire.`);
        return;
      }
      if (next.model.trim().length > 200 || next.visionModel.trim().length > 200) {
        setActionError(`Les noms de modèles de ${label} ne doivent pas dépasser 200 caractères.`);
        return;
      }
    }
    if (!Number.isFinite(draft.temperature) || draft.temperature < 0 || draft.temperature > 2) {
      setActionError('La température doit être comprise entre 0 et 2.');
      return;
    }

    setBusy(true);
    setActionError('');
    try {
      const updated = await save(changes.payload);
      setDraft(draftFromAi(updated));
      if (changes.payload.providerOrder) {
        toast.success('Paramètres IA enregistrés', 'L’ordre d’activation et la bascule ont été mis à jour.');
      } else if (changes.payload.temperature !== undefined) {
        toast.success('Paramètres IA enregistrés', `Température réglée sur ${formatTemperature(updated.temperature)}.`);
      } else {
        toast.success('Paramètres IA enregistrés', 'Les modèles et l’activation sont à jour.');
      }
    } catch (err) {
      setActionError(err?.message || 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    if (refreshing || busy) return;
    setRefreshing(true);
    try {
      const fresh = await refresh();
      if (fresh && !changes.dirty) setDraft(draftFromAi(fresh));
      toast.info('Configuration rechargée', 'Les réglages enregistrés ont été relus depuis le serveur.');
    } catch (err) {
      toast.error('Rechargement impossible', err?.message || 'Le serveur local ne répond pas.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleProviderSaved = (updated) => {
    setDraft(draftFromAi(updated));
    setProviderModal(null);
    setActionError('');
  };

  const openAddProvider = () => {
    if (busy || changes.dirty) return;
    setProviderModal({ mode: 'add' });
  };

  const openEditProvider = (provider) => {
    if (busy || changes.dirty) return;
    setProviderModal({ mode: 'edit', provider });
  };

  const confirmRemoveProvider = (provider) => {
    if (busy || changes.dirty) return;
    ui.openConfirm({
      title: 'Supprimer le provider',
      message: `Supprimer « ${provider.label} » de la configuration IA ?`,
      details: provider.keyStored
        ? 'Sa clé API enregistrée localement sera effacée avec lui. Les générations déjà réalisées ne sont pas modifiées.'
        : 'Le provider sera retiré de l’ordre de bascule. Les générations déjà réalisées ne sont pas modifiées.',
      confirmLabel: 'Supprimer le provider',
      onConfirm: async () => {
        const updated = await removeProvider(provider.id);
        setDraft(draftFromAi(updated));
        setActionError('');
        toast.success('Provider supprimé', `« ${provider.label} » a été retiré de la configuration IA.`);
      },
    });
  };

  const actionsLocked = busy || changes.dirty;

  const readyCount = ai.providerOrder
    .map((id) => ai.providers[id])
    .filter((provider) => provider?.ready).length;

  return (
    <PageContainer innerClassName="max-w-5xl">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-3xl leading-tight font-medium text-fg sm:text-4xl">Paramètres IA</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
            Ajoutez des providers locaux ou distants (Google Gemini, DeepSeek, OpenAI, Ollama…), réglez l’ordre de
            bascule, les modèles et la température. Aucune clé n’est jamais affichée en clair.
          </p>
          <p className="mt-1.5 text-xs text-dim">
            {readyCount}/{ai.providerOrder.length} provider{readyCount > 1 ? 's' : ''} prêt
            {readyCount > 1 ? 's' : ''} · température {formatTemperature(ai.temperature)} · délai{' '}
            {formatNumber(Math.round(ai.timeoutMs / 1000))} s · {ai.jsonRetries} relance
            {ai.jsonRetries > 1 ? 's' : ''} JSON
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleRefresh}
            disabled={busy || refreshing}
            title="Relire la configuration enregistrée"
          >
            <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
            Recharger
          </button>
          {changes.dirty ? (
            <button type="button" className="btn btn-sm" onClick={handleReset} disabled={busy}>
              <RotateCcw size={16} aria-hidden="true" />
              Annuler
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleSave}
            disabled={!changes.dirty || busy}
          >
            {busy ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <Save size={16} aria-hidden="true" />
            )}
            {busy ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </header>

      {changes.dirty ? (
        <div
          className="mb-5 flex flex-wrap items-center gap-2 rounded-lg border border-warn/40 bg-warn/[0.06] px-4 py-2.5 text-xs text-warn"
          role="status"
        >
          <Info size={16} className="shrink-0" aria-hidden="true" />
          <span>
            {changes.count} modification{changes.count > 1 ? 's' : ''} non enregistrée
            {changes.count > 1 ? 's' : ''}. Enregistrez pour les appliquer aux prochains appels IA.
          </span>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/[0.08] px-4 py-3 text-xs leading-relaxed text-danger"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      ) : null}

      <section aria-label="Ordre d’activation des providers" className="mb-8">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 font-display text-xl leading-snug font-medium text-fg">
              <SlidersHorizontal size={16} className="text-accent" aria-hidden="true" />
              Ordre d’activation et bascule automatique
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Le premier provider prêt est appelé en priorité ; en cas d’échec, StudyAI bascule vers le suivant.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={openAddProvider}
            disabled={actionsLocked}
            title={
              changes.dirty
                ? 'Enregistrez ou annulez vos modifications en cours avant d’ajouter un provider'
                : 'Ajouter un provider local ou distant compatible OpenAI'
            }
          >
            <Plus size={16} aria-hidden="true" />
            Ajouter un provider
          </button>
        </div>

        <ol className="space-y-3">
          {draft.providerOrder.map((id, index) => {
            const saved = ai.providers[id];
            if (!saved) return null;
            const next = draft.providers[id];
            const providerDirty =
              changes.payload.providers && Object.prototype.hasOwnProperty.call(changes.payload.providers, id);
            return (
              <li key={id} className={`panel ${providerDirty ? 'border-accent/50' : ''}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                      {saved.label}
                      {saved.custom ? (
                        <span
                          className="chip chip-accent"
                          title="Provider ajouté depuis Paramètres IA"
                        >
                          {saved.local ? 'Ajouté · local' : 'Ajouté · distant'}
                        </span>
                      ) : null}
                      {providerDirty ? <span className="chip chip-accent">Non enregistré</span> : null}
                    </h3>
                    <p className="mt-0.5 text-xs text-dim">
                      {saved.id} ·{' '}
                      {saved.custom
                        ? saved.requiresKey
                          ? saved.hasKey
                            ? 'clé API enregistrée dans l’application'
                            : 'clé API absente'
                          : 'sans clé API'
                        : saved.requiresKey
                          ? `clé ${saved.keyEnv ?? 'API'}`
                          : 'sans clé API'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <SavedStatusChip provider={saved} />
                    <label
                      className={`inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium transition-colors ${
                        next.enabled ? 'text-fg' : 'text-muted hover:text-fg'
                      } ${busy ? 'cursor-not-allowed opacity-55' : ''}`}
                      title="Activez ou désactivez ce provider dans l’ordre de bascule"
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={next.enabled}
                        onChange={(event) => patchProvider(id, 'enabled', event.target.checked)}
                        disabled={busy}
                      />
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
                          next.enabled
                            ? 'border-transparent bg-accent-solid text-on-accent'
                            : 'border-line-strong bg-canvas'
                        }`}
                        aria-hidden="true"
                      >
                        {next.enabled ? <Check size={16} /> : null}
                      </span>
                      {next.enabled ? 'Activé' : 'Activer'}
                    </label>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => moveProvider(index, -1)}
                        disabled={index === 0 || busy}
                        title={`Prioriser ${saved.label}`}
                        aria-label={`Monter ${saved.label} dans l’ordre d’activation`}
                      >
                        <ArrowUp size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        onClick={() => moveProvider(index, 1)}
                        disabled={index === draft.providerOrder.length - 1 || busy}
                        title={`Rétrograder ${saved.label}`}
                        aria-label={`Descendre ${saved.label} dans l’ordre d’activation`}
                      >
                        <ArrowDown size={16} aria-hidden="true" />
                      </button>
                    </div>
                    {saved.custom ? (
                      <ActionMenu
                        label={`Actions pour ${saved.label}`}
                        items={[
                          {
                            id: 'edit',
                            label: 'Modifier le provider',
                            icon: Pencil,
                            disabled: actionsLocked,
                            title: changes.dirty
                              ? 'Enregistrez ou annulez vos modifications en cours avant de modifier ce provider'
                              : `Modifier ${saved.label}`,
                            onSelect: () => openEditProvider(saved),
                          },
                          {
                            id: 'delete',
                            label: 'Supprimer le provider',
                            icon: Trash2,
                            danger: true,
                            disabled: actionsLocked,
                            title: changes.dirty
                              ? 'Enregistrez ou annulez vos modifications en cours avant de supprimer ce provider'
                              : `Supprimer ${saved.label}`,
                            onSelect: () => confirmRemoveProvider(saved),
                          },
                        ]}
                      />
                    ) : null}
                  </div>
                </div>

                <div className="grid gap-4 px-4 py-4 md:grid-cols-2">
                  <div>
                    <label className="label" htmlFor={`model-${id}`}>
                      Modèle principal
                    </label>
                    <input
                      id={`model-${id}`}
                      type="text"
                      className="field font-mono"
                      value={next.model}
                      onChange={(event) => patchProvider(id, 'model', event.target.value)}
                      placeholder={saved.model || 'identifiant du modèle'}
                      maxLength={200}
                      spellCheck="false"
                      autoComplete="off"
                      disabled={busy}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor={`vision-${id}`}>
                      Modèle vision / long contexte{' '}
                      <span className="font-normal text-dim">(facultatif)</span>
                    </label>
                    <input
                      id={`vision-${id}`}
                      type="text"
                      className="field font-mono"
                      value={next.visionModel}
                      onChange={(event) => patchProvider(id, 'visionModel', event.target.value)}
                      placeholder="ex. modele-vision"
                      maxLength={200}
                      spellCheck="false"
                      autoComplete="off"
                      disabled={busy}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-xs text-dim">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <Globe size={16} className="shrink-0" aria-hidden="true" />
                    <span className="break-all">{saved.baseUrl}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <KeyRound size={16} className="shrink-0" aria-hidden="true" />
                    {saved.requiresKey ? (
                      saved.custom ? (
                        <>
                          clé API{' '}
                          <span className={saved.hasKey ? 'text-ok' : 'text-warn'}>
                            · {saved.hasKey ? 'enregistrée localement' : 'absente — modifiez le provider'}
                          </span>
                        </>
                      ) : (
                        <>
                          {saved.keyEnv}{' '}
                          <span className={saved.hasKey ? 'text-ok' : 'text-warn'}>
                            · {saved.hasKey ? 'clé détectée' : 'clé absente'}
                          </span>
                        </>
                      )
                    ) : (
                      'aucune clé requise'
                    )}
                  </span>
                  <span>Contexte max : {formatNumber(saved.maxInputTokens)} tokens</span>
                  {saved.custom && saved.supportsJsonSchema ? <span>Sortie JSON structurée activée</span> : null}
                </div>

                <div className="px-4 pb-4">
                  <ProviderTest provider={saved} />
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-label="Température" className="panel mb-8">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="flex items-center gap-2 font-display text-xl leading-snug font-medium text-fg">
            <Thermometer size={16} className="text-accent" aria-hidden="true" />
            Température de génération
          </h2>
          <span className="font-display text-xl leading-none font-medium text-accent tabular-nums">
            {formatTemperature(draft.temperature)}
          </span>
        </div>
        <div className="px-4 py-4">
          <label className="label" htmlFor="ai-temperature">
            Créativité des réponses
          </label>
          <input
            id="ai-temperature"
            type="range"
            min="0"
            max="2"
            step="0.05"
            value={draft.temperature}
            onChange={(event) => setTemperature(event.target.value)}
            disabled={busy}
            className="h-2 w-full cursor-pointer accent-accent disabled:cursor-not-allowed disabled:opacity-50"
          />
          <div className="mt-1.5 flex justify-between text-xs text-dim">
            <span>0 · déterministe</span>
            <span>1 · créatif</span>
            <span>2 · maximal</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {TEMPERATURE_PRESETS.map((preset) => {
              const active = Math.abs(draft.temperature - preset.value) < 0.001;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setTemperature(preset.value)}
                  disabled={busy}
                  className={`btn btn-sm ${active ? 'border-accent bg-accent-soft text-accent' : ''}`}
                  aria-pressed={active}
                >
                  {preset.label} · {formatTemperature(preset.value)}
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Valeurs basses (0 à 0,3) : réponses fiables pour les corrections et les QCM. Valeurs hautes : formulations
            plus variées.
          </p>
        </div>
      </section>

      <details aria-label="Clés API et stockage des secrets" className="panel group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2 font-display text-xl leading-snug font-medium text-fg">
            <KeyRound size={16} className="text-accent" aria-hidden="true" />
            Clés API et stockage des secrets
          </span>
          <ChevronRight
            size={16}
            className="text-dim transition-transform group-open:rotate-90"
            aria-hidden="true"
          />
        </summary>
        <div className="space-y-3 border-t border-line px-4 py-4 text-xs leading-relaxed text-muted">
          <p>
            Les clés des providers intégrés (OpenRouter, Mistral, GitHub Models, Ollama) sont lues depuis{' '}
            <code className="font-mono text-accent">.env</code> (ignoré par Git) au démarrage du serveur : modifiez le
            fichier puis relancez <code className="font-mono text-accent">npm run dev</code>. Les clés des providers
            ajoutés ici (Google Gemini, DeepSeek, OpenAI…) sont enregistrées dans la base SQLite locale et ne sont
            jamais renvoyées par l’API.
          </p>
          <div className="overflow-x-auto rounded-[10px] border border-line">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-surface text-xs text-muted">
                  <th className="px-3 py-2 font-medium">Provider</th>
                  <th className="px-3 py-2 font-medium">Stockage de la clé</th>
                  <th className="px-3 py-2 font-medium">État</th>
                </tr>
              </thead>
              <tbody>
                {ai.providerOrder.map((id) => {
                  const provider = ai.providers[id];
                  if (!provider) return null;
                  return (
                    <tr key={id} className="border-b border-line last:border-b-0">
                      <td className="px-3 py-2 text-fg">
                        {provider.label}
                        {provider.custom ? (
                          <span className="ml-1.5 text-xs text-dim">ajouté</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-muted">
                        {provider.custom ? 'SQLite locale' : provider.keyEnv ?? '—'}
                      </td>
                      <td className="px-3 py-2">
                        {provider.requiresKey ? (
                          <span className={provider.hasKey ? 'text-ok' : 'text-warn'}>
                            {provider.custom
                              ? provider.hasKey
                                ? 'Clé enregistrée dans l’application'
                                : 'Clé absente'
                              : provider.hasKey
                                ? 'Clé détectée'
                                : 'Clé absente'}
                          </span>
                        ) : (
                          <span className="text-muted">Aucune clé requise</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-dim">
            Seuls le nom de la variable, le stockage et la présence de la clé sont exposés. Modèle sans secrets :{' '}
            <code className="font-mono text-accent">.env.example</code>.
          </p>
        </div>
      </details>

      {providerModal ? (
        <ProviderFormModal
          key={providerModal.mode === 'edit' ? `edit-${providerModal.provider.id}` : 'add'}
          mode={providerModal.mode}
          provider={providerModal.mode === 'edit' ? providerModal.provider : null}
          onClose={() => setProviderModal(null)}
          onDone={handleProviderSaved}
        />
      ) : null}
    </PageContainer>
  );
}
