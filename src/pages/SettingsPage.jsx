import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Code2,
  Columns2,
  Eye,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sun,
  Thermometer,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import {
  READING_MODES,
  READING_SIZES,
  READING_WIDTHS,
  useReading,
} from '../context/ReadingContext.jsx';
import { useSettings } from '../context/SettingsContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { PageContainer } from '../components/Page.jsx';
import { RootHeader } from '../components/PageHeader.jsx';
import { ConnectionErrorState, ErrorState, LoadingState } from '../components/States.jsx';
import { ProviderFormModal } from '../components/ProviderFormModal.jsx';
import { ProviderTest } from '../components/ProviderTest.jsx';
import { TrashSection } from '../components/TrashSection.jsx';
import { useRouter } from '../lib/router.jsx';
import { moveItem } from '../lib/library.js';
import { formatNumber } from '../lib/format.js';

const TEMPERATURE_PRESETS = [
  { label: 'Déterministe', value: 0 },
  { label: 'Équilibré', value: 0.3 },
  { label: 'Créatif', value: 0.8 },
];

const APPEARANCE_OPTIONS = [
  { value: 'light', label: 'Clair', hint: 'Fond papier lumineux.', icon: Sun },
  { value: 'dark', label: 'Sombre', hint: 'Confort visuel le soir.', icon: Moon },
  { value: 'system', label: 'Système', hint: 'Suit le réglage de l’appareil.', icon: Monitor },
];

const READING_MODE_ICONS = { rendered: Eye, source: Code2, split: Columns2 };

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
        <CircleDot size={14} aria-hidden="true" />
        Désactivé
      </span>
    );
  }
  if (provider.ready) {
    return (
      <span className="chip chip-ok" title="Provider activé, configuré et prêt à répondre">
        <Check size={14} aria-hidden="true" />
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
        <KeyRound size={14} aria-hidden="true" />
        Clé absente
      </span>
    );
  }
  return (
    <span className="chip chip-warn" title="Configuration incomplète">
      <AlertTriangle size={14} aria-hidden="true" />
      Incomplet
    </span>
  );
}

function AppearanceSection() {
  const { theme, setTheme, reduceMotion, setReduceMotion } = useTheme();

  return (
    <section aria-label="Apparence">
      <h2 className="section-title">Apparence</h2>
      <p className="mt-1 text-sm text-muted">Choisissez le thème et le niveau d’animation de l’interface.</p>

      <div role="radiogroup" aria-label="Thème" className="mt-4 divide-y divide-line border-y border-line">
        {APPEARANCE_OPTIONS.map((option) => {
          const Icon = option.icon;
          const checked = theme === option.value;
          return (
            <label
              key={option.value}
              className="flex min-h-16 cursor-pointer items-center gap-3 py-3 transition-colors hover:bg-surface/40"
            >
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                  checked ? 'bg-accent-soft text-accent' : 'bg-surface text-dim'
                }`}
                aria-hidden="true"
              >
                <Icon size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-fg">{option.label}</span>
                <span className="mt-0.5 block text-xs text-dim">{option.hint}</span>
              </span>
              <input
                type="radio"
                name="studyai-theme"
                value={option.value}
                checked={checked}
                onChange={() => setTheme(option.value)}
                className="h-5 w-5 shrink-0 accent-[var(--color-accent)]"
                aria-label={option.label}
              />
            </label>
          );
        })}
      </div>

      <div className="mt-6 rounded-xl border border-line bg-panel px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">Réduire les animations</p>
            <p className="mt-0.5 text-xs leading-relaxed text-dim">
              Supprime les transitions, glissements et animations décoratives.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={reduceMotion}
            aria-label="Réduire les animations"
            className={`switch ${reduceMotion ? 'is-on' : ''}`}
            onClick={() => setReduceMotion(!reduceMotion)}
          >
            <span className="switch-track" aria-hidden="true">
              <span className="switch-thumb" />
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}

function ReadingSection() {
  const { reading, setReading, resetReading } = useReading();
  const activeMode = READING_MODES.find((option) => option.value === reading.mode) ?? READING_MODES[0];
  const activeSize = READING_SIZES.find((option) => option.value === reading.size) ?? READING_SIZES[1];
  const activeWidth = READING_WIDTHS.find((option) => option.value === reading.width) ?? READING_WIDTHS[0];
  const isDefault =
    reading.mode === 'rendered' && reading.size === 'normal' && reading.width === 'comfortable';

  return (
    <section aria-label="Lecture">
      <h2 className="section-title">Lecture</h2>
      <p className="mt-1 text-sm text-muted">Réglages du lecteur de cours, mémorisés sur cet appareil.</p>

      <div className="mt-6">
        <h3 className="text-sm font-medium text-fg">Mode d’ouverture d’un cours</h3>
        <div
          role="radiogroup"
          aria-label="Mode d’ouverture d’un cours"
          className="mt-2 divide-y divide-line border-y border-line"
        >
          {READING_MODES.map((option) => {
            const Icon = READING_MODE_ICONS[option.value];
            const checked = reading.mode === option.value;
            return (
              <label
                key={option.value}
                className="flex min-h-16 cursor-pointer items-center gap-3 py-3 transition-colors hover:bg-surface/40"
              >
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                    checked ? 'bg-accent-soft text-accent' : 'bg-surface text-dim'
                  }`}
                  aria-hidden="true"
                >
                  <Icon size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-fg">{option.label}</span>
                  <span className="mt-0.5 block text-xs text-dim">{option.hint}</span>
                </span>
                <input
                  type="radio"
                  name="studyai-reading-mode"
                  value={option.value}
                  checked={checked}
                  onChange={() => setReading({ mode: option.value })}
                  className="h-5 w-5 shrink-0 accent-[var(--color-accent)]"
                  aria-label={option.label}
                />
              </label>
            );
          })}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">{activeMode.hint}</p>
      </div>

      <div className="mt-6">
        <h3 className="text-sm font-medium text-fg">Taille du texte</h3>
        <div
          role="group"
          aria-label="Taille du texte de lecture"
          className="segmented mt-2 sm:max-w-md"
        >
          {READING_SIZES.map((option) => {
            const active = reading.size === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => setReading({ size: option.value })}
                className={`segmented-item ${active ? 'is-active' : ''}`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">{activeSize.hint}</p>
      </div>

      <div className="mt-6">
        <h3 className="text-sm font-medium text-fg">Largeur de lecture</h3>
        <div
          role="group"
          aria-label="Largeur de lecture"
          className="segmented mt-2 sm:max-w-md"
        >
          {READING_WIDTHS.map((option) => {
            const active = reading.width === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => setReading({ width: option.value })}
                className={`segmented-item ${active ? 'is-active' : ''}`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">{activeWidth.hint}</p>
      </div>

      <div className="mt-6 border-t border-line pt-4">
        <button
          type="button"
          className="btn btn-sm"
          onClick={resetReading}
          disabled={isDefault}
        >
          <RotateCcw size={16} aria-hidden="true" />
          Réinitialiser les réglages de lecture
        </button>
      </div>
    </section>
  );
}

function AccountSection({ onLogout }) {
  const [busy, setBusy] = useState(false);

  const handleLogout = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onLogout();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Compte">
      <h2 className="section-title">Compte</h2>
      <p className="mt-1 text-sm text-muted">Session ouverte sur cet appareil.</p>
      <button
        type="button"
        className="btn mt-4 w-full sm:w-auto"
        onClick={handleLogout}
        disabled={busy}
      >
        {busy ? (
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
        ) : (
          <LogOut size={16} aria-hidden="true" />
        )}
        {busy ? 'Déconnexion…' : 'Se déconnecter'}
      </button>
    </section>
  );
}

function AiSettingsPanel() {
  const { ai, status, error, reload, refresh, save, removeProvider } = useSettings();
  const toast = useToast();
  const ui = useUi();
  const [draft, setDraft] = useState(() => (ai ? draftFromAi(ai) : null));
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [providerModal, setProviderModal] = useState(null);
  const [expanded, setExpanded] = useState({});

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
      return <LoadingState label="Chargement de la configuration IA…" />;
    }
    return error?.code === 'NETWORK_ERROR' ? (
      <ConnectionErrorState message={error?.message} onRetry={reload} />
    ) : (
      <ErrorState
        title="Configuration IA indisponible"
        message={error?.message}
        onRetry={reload}
      />
    );
  }

  if (!draft) {
    return <LoadingState label="Préparation des paramètres…" />;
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
      const current = previous.providers[id] ?? { enabled: false, model: '', visionModel: '' };
      return {
        ...previous,
        providers: {
          ...previous.providers,
          [id]: { ...current, [field]: value },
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

  const toggleExpanded = (id) => {
    setExpanded((previous) => ({ ...previous, [id]: !previous[id] }));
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
        toast.success('Réglages IA enregistrés', 'L’ordre d’activation et la bascule ont été mis à jour.');
      } else if (changes.payload.temperature !== undefined) {
        toast.success(
          'Réglages IA enregistrés',
          `Température réglée sur ${formatTemperature(updated.temperature)}.`,
        );
      } else {
        toast.success('Réglages IA enregistrés', 'Les modèles et l’activation sont à jour.');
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
      if (fresh && !changes.dirty) {
        setDraft(draftFromAi(fresh));
        toast.info('Configuration rechargée', 'Les réglages enregistrés ont été relus depuis le serveur.');
      } else {
        toast.info('Configuration rechargée', 'Vos modifications non enregistrées sont conservées.');
      }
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
  const readyProviders = ai.providerOrder
    .map((id) => ai.providers[id])
    .filter((provider) => provider?.ready);
  const primaryReady = readyProviders[0] ?? null;

  return (
    <div className="space-y-5">
      <div
        className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm ${
          primaryReady ? 'border-ok/30 bg-ok/[0.05]' : 'border-warn/40 bg-warn/[0.06]'
        }`}
        role="status"
      >
        {primaryReady ? (
          <CheckCircle2 size={18} className="shrink-0 text-ok" aria-hidden="true" />
        ) : (
          <AlertTriangle size={18} className="shrink-0 text-warn" aria-hidden="true" />
        )}
        <p className="min-w-0 break-words text-fg">
          {primaryReady ? (
            <>
              IA prête : <span className="font-medium">{primaryReady.label}</span>{' '}
              <span className="text-muted">· {primaryReady.model}</span>
            </>
          ) : (
            'IA à configurer — activez un provider ou ajoutez une clé.'
          )}
        </p>
      </div>

      <section aria-label="Providers IA">
        <h2 className="section-title mb-2">Providers</h2>
        <ol className="space-y-2.5">
          {draft.providerOrder.map((id, index) => {
            const saved = ai.providers[id];
            if (!saved) return null;
            const next = draft.providers[id];
            const providerDirty = Boolean(
              changes.payload.providers &&
                Object.prototype.hasOwnProperty.call(changes.payload.providers, id),
            );
            const isOpen = Boolean(expanded[id]);
            const bodyId = `provider-body-${id}`;
            return (
              <li
                key={id}
                className={`rounded-xl border bg-panel transition-colors ${
                  providerDirty ? 'border-accent/50' : 'border-line'
                }`}
              >
                <div className="flex items-center gap-1 py-1 pr-1.5">
                  <button
                    type="button"
                    className="flex min-h-14 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3.5 py-2 text-left transition-colors hover:bg-surface/50"
                    onClick={() => toggleExpanded(id)}
                    aria-expanded={isOpen}
                    aria-controls={bodyId}
                  >
                    <ChevronRight
                      size={16}
                      className={`shrink-0 text-dim transition-transform ${isOpen ? 'rotate-90' : ''}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium text-fg">{saved.label}</span>
                        <SavedStatusChip provider={saved} />
                        {providerDirty ? <span className="chip chip-accent">Non enregistré</span> : null}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-xs text-dim">
                        {next?.model || saved.model || 'Aucun modèle'}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(next?.enabled)}
                    aria-label={`${next?.enabled ? 'Désactiver' : 'Activer'} ${saved.label}`}
                    title="Activez ou désactivez ce provider dans l’ordre de bascule"
                    className={`switch ${next?.enabled ? 'is-on' : ''}`}
                    onClick={() => patchProvider(id, 'enabled', !next?.enabled)}
                    disabled={busy}
                  >
                    <span className="switch-track" aria-hidden="true">
                      <span className="switch-thumb" />
                    </span>
                  </button>
                </div>

                {isOpen ? (
                  <div id={bodyId} className="border-t border-line">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 pt-3">
                      <div className="flex items-center gap-1">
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
                        <span className="ml-1 text-xs text-dim">Priorité {index + 1}</span>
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

                    <div className="grid gap-4 px-3.5 py-3.5 md:grid-cols-2">
                      <div>
                        <label className="label" htmlFor={`model-${id}`}>
                          Modèle principal
                        </label>
                        <input
                          id={`model-${id}`}
                          type="text"
                          className="field font-mono"
                          value={next?.model ?? ''}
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
                          value={next?.visionModel ?? ''}
                          onChange={(event) => patchProvider(id, 'visionModel', event.target.value)}
                          placeholder="ex. modele-vision"
                          maxLength={200}
                          spellCheck="false"
                          autoComplete="off"
                          disabled={busy}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-3.5 py-2.5 text-xs text-dim">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <Globe size={14} className="shrink-0" aria-hidden="true" />
                        <span className="break-all">{saved.baseUrl}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <KeyRound size={14} className="shrink-0" aria-hidden="true" />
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

                    <div className="border-t border-line px-3.5 py-3.5">
                      <ProviderTest provider={saved} />
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </section>

      <details className="group rounded-xl border border-line bg-panel" aria-label="Réglages avancés">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm font-medium text-fg transition-colors hover:bg-surface/50 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2">
            <SlidersHorizontal size={16} className="text-accent" aria-hidden="true" />
            Avancé
          </span>
          <ChevronRight
            size={16}
            className="shrink-0 text-dim transition-transform group-open:rotate-90"
            aria-hidden="true"
          />
        </summary>

        <div className="space-y-6 border-t border-line px-4 py-4">
          <section aria-label="Température">
            <div className="flex items-center justify-between gap-2">
              <label className="label !mb-0" htmlFor="ai-temperature">
                Température de génération
              </label>
              <span className="font-display text-xl leading-none font-medium text-accent tabular-nums">
                {formatTemperature(draft.temperature)}
              </span>
            </div>
            <input
              id="ai-temperature"
              type="range"
              min="0"
              max="2"
              step="0.05"
              value={draft.temperature}
              onChange={(event) => setTemperature(event.target.value)}
              disabled={busy}
              className="mt-1 h-11 w-full cursor-pointer accent-accent disabled:cursor-not-allowed disabled:opacity-50"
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
            <p className="mt-2.5 text-xs leading-relaxed text-muted">
              Valeurs basses (0 à 0,3) : réponses fiables pour les corrections et les QCM. Valeurs hautes :
              formulations plus variées.
            </p>
          </section>

          <section aria-label="Délai et relances" className="rounded-lg border border-line bg-canvas/50 px-3.5 py-3">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-dim">Délai d’attente</dt>
                <dd className="mt-0.5 font-medium text-fg tabular-nums">
                  {formatNumber(Math.round((Number(ai.timeoutMs) || 0) / 1000))} s
                </dd>
              </div>
              <div>
                <dt className="text-xs text-dim">Relances JSON</dt>
                <dd className="mt-0.5 font-medium text-fg tabular-nums">{formatNumber(ai.jsonRetries)}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs leading-relaxed text-dim">Valeurs définies côté serveur (lecture seule).</p>
          </section>

          <section aria-label="Clés API et stockage des secrets">
            <h3 className="flex items-center gap-2 text-sm font-medium text-fg">
              <KeyRound size={16} className="text-accent" aria-hidden="true" />
              Clés API et stockage des secrets
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Les clés des providers intégrés (OpenRouter, Mistral, GitHub Models, Ollama) sont lues depuis{' '}
              <code className="font-mono text-accent">.env</code> (ignoré par Git) au démarrage du serveur :
              modifiez le fichier puis relancez <code className="font-mono text-accent">npm run dev</code>. Les clés
              des providers ajoutés ici (Google Gemini, DeepSeek, OpenAI…) sont enregistrées dans la base SQLite
              locale et ne sont jamais renvoyées par l’API.
            </p>
            <div className="mt-3 overflow-x-auto rounded-[10px] border border-line">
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
            <p className="mt-2 text-xs leading-relaxed text-dim">
              Seuls le nom de la variable, le stockage et la présence de la clé sont exposés. Modèle sans secrets :{' '}
              <code className="font-mono text-accent">.env.example</code>.
            </p>
          </section>

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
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
          </div>
        </div>
      </details>

      {changes.dirty ? (
        <div className="sticky bottom-0 z-20 -mx-4 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="min-w-0 flex-1 text-xs font-medium text-fg">
                {changes.count} modification{changes.count > 1 ? 's' : ''} non enregistrée
                {changes.count > 1 ? 's' : ''}
              </p>
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <button type="button" className="btn btn-sm flex-1 sm:flex-none" onClick={handleReset} disabled={busy}>
                  <RotateCcw size={16} aria-hidden="true" />
                  Annuler
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm flex-1 sm:flex-none"
                  onClick={handleSave}
                  disabled={busy}
                >
                  {busy ? (
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Save size={16} aria-hidden="true" />
                  )}
                  {busy ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              </div>
            </div>
            {actionError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/[0.08] px-3 py-2 text-xs leading-relaxed text-danger"
              >
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{actionError}</span>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {providerModal ? (
        <ProviderFormModal
          key={providerModal.mode === 'edit' ? `edit-${providerModal.provider.id}` : 'add'}
          mode={providerModal.mode}
          provider={providerModal.mode === 'edit' ? providerModal.provider : null}
          onClose={() => setProviderModal(null)}
          onDone={handleProviderSaved}
        />
      ) : null}
    </div>
  );
}

export function SettingsPage() {
  const { required, logout } = useAuth();
  const { search } = useRouter();
  const tabRefs = useRef([]);

  const tabs = useMemo(() => {
    const list = [
      { id: 'ia', label: 'IA' },
      { id: 'reading', label: 'Lecture' },
      { id: 'appearance', label: 'Thème' },
      { id: 'trash', label: 'Corbeille' },
    ];
    if (required) list.push({ id: 'account', label: 'Compte' });
    return list;
  }, [required]);

  const tabFromSearch = useMemo(() => {
    try {
      const value = new URLSearchParams(search || '').get('tab');
      return value && tabs.some((item) => item.id === value) ? value : null;
    } catch {
      return null;
    }
  }, [search, tabs]);

  const [tab, setTab] = useState(() => tabFromSearch ?? 'ia');

  // Synchronise l'onglet avec l'URL (`/settings?tab=trash`), y compris quand
  // seule la query change sans remontage de la page.
  useEffect(() => {
    setTab(tabFromSearch ?? 'ia');
  }, [tabFromSearch]);

  const activeTab = tabs.some((item) => item.id === tab) ? tab : 'ia';

  const onTabKeyDown = (event, index) => {
    let nextIndex = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    setTab(next.id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <PageContainer innerClassName="max-w-3xl">
      <RootHeader title="Réglages" />

      <div
        role="tablist"
        aria-label="Sections des réglages"
        className="segmented settings-tabs mb-6"
      >
        {tabs.map((item, index) => {
          const active = item.id === activeTab;
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`settings-tab-${item.id}`}
              aria-selected={active}
              aria-controls={`settings-panel-${item.id}`}
              tabIndex={active ? 0 : -1}
              className={`segmented-item ${active ? 'is-active' : ''}`}
              onClick={() => setTab(item.id)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id="settings-panel-ia"
        aria-labelledby="settings-tab-ia"
        hidden={activeTab !== 'ia'}
      >
        <AiSettingsPanel />
      </div>

      <div
        role="tabpanel"
        id="settings-panel-reading"
        aria-labelledby="settings-tab-reading"
        hidden={activeTab !== 'reading'}
      >
        <ReadingSection />
      </div>

      <div
        role="tabpanel"
        id="settings-panel-appearance"
        aria-labelledby="settings-tab-appearance"
        hidden={activeTab !== 'appearance'}
      >
        <AppearanceSection />
      </div>

      <div
        role="tabpanel"
        id="settings-panel-trash"
        aria-labelledby="settings-tab-trash"
        hidden={activeTab !== 'trash'}
      >
        {activeTab === 'trash' ? <TrashSection /> : null}
      </div>

      {required ? (
        <div
          role="tabpanel"
          id="settings-panel-account"
          aria-labelledby="settings-tab-account"
          hidden={activeTab !== 'account'}
        >
          <AccountSection onLogout={logout} />
        </div>
      ) : null}
    </PageContainer>
  );
}
