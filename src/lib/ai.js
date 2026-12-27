/**
 * Vrai si au moins un provider IA prêt (activé et configuré) dispose d'un modèle vision.
 * `ai` est la configuration publique renvoyée par /api/settings/ai (sans aucun secret).
 */
export function hasReadyVisionProvider(ai) {
  if (!ai || !Array.isArray(ai.providerOrder)) return false;
  return ai.providerOrder.some((id) => {
    const provider = ai.providers?.[id];
    return Boolean(
      provider &&
        provider.ready === true &&
        typeof provider.visionModel === 'string' &&
        provider.visionModel.trim().length > 0,
    );
  });
}

/** Vrai si le fichier choisi dans le navigateur est une image prise en charge par la transcription IA. */
export function isImageFileName(name) {
  return /\.(png|jpe?g|webp)$/i.test(String(name ?? ''));
}
