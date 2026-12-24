import { useState } from 'react';
import { ChevronDown, Eye, EyeOff, Loader2 } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { useSettings } from '../context/SettingsContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { AI_PROVIDER_PRESETS, getProviderPreset } from '../lib/aiProviderPresets.js';

const MAX_LABEL = 60;
const MAX_MODEL = 200;
const MAX_FALLBACK_MODELS = 10;
const MIN_MAX_TOKENS = 1024;
const MAX_MAX_TOKENS = 2_000_000;
const MAX_API_KEY = 500;

function buildForm(provider, presetId) {
  if (provider) {
    return {
      label: provider.label ?? '',
      baseUrl: provider.baseUrl ?? '',
      model: provider.model ?? '',
      visionModel: provider.visionModel ?? '',
      apiKey: '',
      requiresKey: provider.requiresKey !== false,
      fallbackText: Array.isArray(provider.fallbackModels) ? provider.fallbackModels.join(', ') : '',
      maxInputTokens: String(provider.maxInputTokens ?? 28000),
      supportsJsonSchema: provider.supportsJsonSchema === true,
      clearKey: false,
    };
  }
  const preset = getProviderPreset(presetId);
  return {
    label: preset.id === 'custom' ? '' : preset.label,
    baseUrl: preset.baseUrl ?? '',
    model: preset.model ?? '',
    visionModel: '',
    apiKey: '',
    requiresKey: preset.requiresKey !== false,
    fallbackText: '',
    maxInputTokens: '28000',
    supportsJsonSchema: preset.supportsJsonSchema === true,
    clearKey: false,
  };
}

function parseFallbackText(text) {
  return [...new Set(String(text ?? '').split(/[,\n]/).map((item) => item.trim()).filter(Boolean))];
}

/**
 * Ajout ou modification d'un provider personnalisé (API compatible OpenAI).
 * En modification, la clé API n'est jamais préremplie : vide = clé conservée.
 */
export function ProviderFormModal({ mode, provider, onClose, onDone }) {
  const { addProvider, updateProvider } = useSettings();
  const toast = useToast();
  const isEdit = mode === 'edit' && Boolean(provider);
  const [presetId, setPresetId] = useState(isEdit ? null : AI_PROVIDER_PRESETS[0].id);
  const [form, setForm] = useState(() => buildForm(isEdit ? provider : null, AI_PROVIDER_PRESETS[0].id));
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const activePreset = isEdit ? null : getProviderPreset(presetId);
  const fallbackCount = parseFallbackText(form.fallbackText).length;

  const patch = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    if (error) setError('');
  };

  const selectPreset = (id) => {
    setPresetId(id);
    setForm(buildForm(null, id));
    setShowKey(false);
    setError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;

    const label = form.label.trim();
    const baseUrl = form.baseUrl.trim();
    const model = form.model.trim();
    const visionModel = form.visionModel.trim();
    const typedKey = form.apiKey.trim();
    const fallbackModels = parseFallbackText(form.fallbackText);
    const maxInputTokens = Number(form.maxInputTokens);

    if (!label) return setError('Le nom du provider est obligatoire.');
    if (label.length > MAX_LABEL) return setError(`Le nom du provider ne doit pas dépasser ${MAX_LABEL} caractères.`);
    if (!baseUrl) return setError('L’URL de base de l’API est obligatoire.');
    if (/\s/.test(baseUrl) || !/^https?:\/\//i.test(baseUrl)) {
      return setError('URL de base invalide : indiquez une adresse http:// ou https:// complète (ex. https://api.exemple.com/v1).');
    }
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return setError('URL de base invalide : seuls http:// et https:// sont acceptés.');
      }
    } catch {
      return setError('URL de base invalide : indiquez une adresse http:// ou https:// complète (ex. https://api.exemple.com/v1).');
    }
    if (!model) return setError('Le modèle principal est obligatoire.');
    if (model.length > MAX_MODEL) return setError(`Le modèle principal ne doit pas dépasser ${MAX_MODEL} caractères.`);
    if (visionModel.length > MAX_MODEL) {
      return setError(`Le modèle vision ne doit pas dépasser ${MAX_MODEL} caractères.`);
    }
    if (fallbackModels.length > MAX_FALLBACK_MODELS) {
      return setError(`Indiquez au maximum ${MAX_FALLBACK_MODELS} modèles de secours.`);
    }
    if (fallbackModels.some((item) => item.length > MAX_MODEL)) {
      return setError(`Un modèle de secours ne doit pas dépasser ${MAX_MODEL} caractères.`);
    }
    if (!Number.isInteger(maxInputTokens) || maxInputTokens < MIN_MAX_TOKENS || maxInputTokens > MAX_MAX_TOKENS) {
      return setError(
        `Le contexte maximal doit être un entier entre ${MIN_MAX_TOKENS.toLocaleString('fr-FR')} et ${MAX_MAX_TOKENS.toLocaleString('fr-FR')} tokens.`,
      );
    }
    if (form.requiresKey && typedKey && (typedKey.length > MAX_API_KEY || !/^[\x21-\x7e]+$/.test(typedKey))) {
      return setError('La clé API ne doit contenir que des caractères visibles, sans espace (500 caractères maximum).');
    }

    const payload = {
      label,
      baseUrl,
      model,
      visionModel,
      requiresKey: form.requiresKey,
      fallbackModels,
      maxInputTokens,
      supportsJsonSchema: form.supportsJsonSchema,
    };
    if (!isEdit) {
      if (form.requiresKey && typedKey) payload.apiKey = typedKey;
    } else if (form.requiresKey && form.clearKey) {
      payload.clearApiKey = true;
    } else if (form.requiresKey && typedKey) {
      payload.apiKey = typedKey;
    }

    setBusy(true);
    setError('');
    try {
      const updated = isEdit ? await updateProvider(provider.id, payload) : await addProvider(payload);
      if (isEdit) {
        toast.success('Provider mis à jour', `${updated.providers[provider.id]?.label ?? label} est à jour.`);
      } else {
        const id = updated.providerOrder[updated.providerOrder.length - 1];
        toast.success(
          'Provider ajouté',
          `${label} a été ajouté en fin d’ordre de bascule. Ajustez son rang puis testez la connexion.`,
        );
        if (!id) setError('Provider ajouté, mais la configuration reçue est incomplète.');
      }
      onDone(updated);
    } catch (err) {
      setError(err?.message || 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isEdit ? 'Modifier le provider' : 'Ajouter un provider IA'}
      kicker="Paramètres IA"
      size="md"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Annuler
          </button>
          <button type="submit" form="provider-form" className="btn btn-primary" disabled={busy}>
            {busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
            {isEdit ? 'Enregistrer les modifications' : 'Ajouter le provider'}
          </button>
        </>
      }
    >
      <form id="provider-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        {isEdit ? (
          <p className="text-xs leading-relaxed text-muted">
            Provider personnalisé{' '}
            <code className="font-mono text-accent">{provider.id}</code>.
            {provider.keyStored
              ? ' Laissez la clé API vide pour conserver celle déjà enregistrée.'
              : ''}
          </p>
        ) : (
          <div>
            <span className="label">Modèle prédéfini</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Modèles prédéfinis">
              {AI_PROVIDER_PRESETS.map((preset) => {
                const active = presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`btn btn-sm ${active ? 'border-accent text-accent' : ''}`}
                    aria-pressed={active}
                    onClick={() => selectPreset(preset.id)}
                    disabled={busy}
                  >
                    {preset.label}
                    {preset.local ? <span className="text-[10px] font-normal text-dim">local</span> : null}
                  </button>
                );
              })}
            </div>
            {activePreset ? (
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{activePreset.description}</p>
            ) : null}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="provider-label">
              Nom affiché
            </label>
            <input
              id="provider-label"
              data-autofocus
              type="text"
              className="field"
              value={form.label}
              onChange={(event) => patch('label', event.target.value)}
              maxLength={MAX_LABEL}
              placeholder="Ex. Google Gemini"
              autoComplete="off"
              disabled={busy}
            />
          </div>
          <div>
            <label className="label" htmlFor="provider-model">
              Modèle principal
            </label>
            <input
              id="provider-model"
              type="text"
              className="field font-mono"
              value={form.model}
              onChange={(event) => patch('model', event.target.value)}
              maxLength={MAX_MODEL}
              placeholder={activePreset?.modelPlaceholder || 'ex. gemini-2.5-flash'}
              spellCheck="false"
              autoComplete="off"
              disabled={busy}
            />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="provider-base-url">
            URL de base de l’API
          </label>
          <input
            id="provider-base-url"
            type="url"
            className="field font-mono"
            value={form.baseUrl}
            onChange={(event) => patch('baseUrl', event.target.value)}
            maxLength={500}
            placeholder="https://api.exemple.com/v1"
            spellCheck="false"
            autoComplete="off"
            inputMode="url"
            disabled={busy}
          />
          <p className="mt-1 text-[11px] leading-relaxed text-dim">
            Racine de l’API compatible OpenAI : StudyAI appelle{' '}
            <code className="font-mono text-accent">/chat/completions</code> sur cette adresse. Un suffixe{' '}
            <code className="font-mono">/chat/completions</code> saisi par erreur est retiré automatiquement.
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-fg">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-accent"
            checked={form.requiresKey}
            onChange={(event) => {
              const checked = event.target.checked;
              setForm((previous) => ({
                ...previous,
                requiresKey: checked,
                clearKey: checked ? previous.clearKey : false,
              }));
              if (error) setError('');
            }}
            disabled={busy}
          />
          Ce serveur demande une clé API
          <span className="text-dim">(décochez pour un serveur local ou sans authentification)</span>
        </label>

        {form.requiresKey ? (
          <div>
            <label className="label" htmlFor="provider-api-key">
              {isEdit && provider.keyStored ? 'Nouvelle clé API' : 'Clé API'}
              {isEdit && provider.keyStored ? <span className="font-normal text-dim"> (facultative)</span> : null}
            </label>
            <div className="relative">
              <input
                id="provider-api-key"
                type={showKey ? 'text' : 'password'}
                className="field pr-10 font-mono"
                value={form.apiKey}
                onChange={(event) => patch('apiKey', event.target.value)}
                maxLength={MAX_API_KEY}
                placeholder={
                  isEdit && provider.keyStored
                    ? 'Clé enregistrée — laisser vide pour la conserver'
                    : activePreset?.keyPlaceholder || 'Clé API'
                }
                autoComplete="new-password"
                spellCheck="false"
                disabled={busy || (isEdit && form.clearKey)}
              />
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm absolute top-1/2 right-1 -translate-y-1/2"
                onClick={() => setShowKey((value) => !value)}
                aria-label={showKey ? 'Masquer la clé API' : 'Afficher la clé API'}
                title={showKey ? 'Masquer la clé API' : 'Afficher la clé API'}
                disabled={busy || (isEdit && form.clearKey)}
              >
                {showKey ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
              </button>
            </div>
            {isEdit && provider.keyStored ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] leading-relaxed text-dim">
                  Une clé est enregistrée localement et n’est jamais réaffichée.
                </p>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-danger">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-danger"
                    checked={form.clearKey}
                    onChange={(event) => patch('clearKey', event.target.checked)}
                    disabled={busy}
                  />
                  Effacer la clé enregistrée
                </label>
              </div>
            ) : (
              <p className="mt-1 text-[11px] leading-relaxed text-dim">
                Stockée uniquement dans la base SQLite locale ; l’API ne la renvoie jamais.
              </p>
            )}
          </div>
        ) : null}

        {activePreset?.hint ? (
          <p className="text-[11.5px] leading-relaxed text-muted">{activePreset.hint}</p>
        ) : null}

        <details className="group rounded-xl border border-line bg-surface px-3.5 py-2.5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-muted [&::-webkit-details-marker]:hidden">
            Options avancées
            <ChevronDown
              size={14}
              className="text-dim transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="mt-3 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="provider-vision-model">
                  Modèle vision <span className="font-normal text-dim">(facultatif)</span>
                </label>
                <input
                  id="provider-vision-model"
                  type="text"
                  className="field font-mono"
                  value={form.visionModel}
                  onChange={(event) => patch('visionModel', event.target.value)}
                  maxLength={MAX_MODEL}
                  placeholder="ex. modele-vision"
                  spellCheck="false"
                  autoComplete="off"
                  disabled={busy}
                />
              </div>
              <div>
                <label className="label" htmlFor="provider-max-tokens">
                  Contexte max (tokens)
                </label>
                <input
                  id="provider-max-tokens"
                  type="number"
                  className="field"
                  value={form.maxInputTokens}
                  onChange={(event) => patch('maxInputTokens', event.target.value)}
                  min={MIN_MAX_TOKENS}
                  max={MAX_MAX_TOKENS}
                  step="1"
                  inputMode="numeric"
                  disabled={busy}
                />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="provider-fallback">
                Modèles de secours{' '}
                <span className="font-normal text-dim">
                  (facultatif, séparés par des virgules · {fallbackCount}/{MAX_FALLBACK_MODELS})
                </span>
              </label>
              <input
                id="provider-fallback"
                type="text"
                className="field font-mono"
                value={form.fallbackText}
                onChange={(event) => patch('fallbackText', event.target.value)}
                placeholder="ex. deepseek-reasoner, modele-secours"
                spellCheck="false"
                autoComplete="off"
                disabled={busy}
              />
              <p className="mt-1 text-[11px] leading-relaxed text-dim">
                Essayés dans l’ordre sur ce même provider si le modèle principal échoue.
              </p>
            </div>
            <label className="flex cursor-pointer items-start gap-2 text-xs leading-relaxed text-fg">
              <input
                type="checkbox"
                className="mt-0.5 h-3.5 w-3.5 accent-accent"
                checked={form.supportsJsonSchema}
                onChange={(event) => patch('supportsJsonSchema', event.target.checked)}
                disabled={busy}
              />
              <span>
                Sortie JSON structurée (
                <code className="font-mono text-[11px]">response_format json_schema</code>)
                <span className="block text-[11px] leading-relaxed text-dim">
                  À cocher si l’API l’accepte (Ollama, LM Studio récent…). Sinon StudyAI se contente de consignes
                  JSON et relance en cas de réponse invalide.
                </span>
              </span>
            </label>
          </div>
        </details>

        {error ? (
          <p role="alert" className="border border-danger/40 bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
