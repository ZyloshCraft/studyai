/** Erreur HTTP normalisée, convertie en réponse JSON par le gestionnaire d'erreurs. */
export class HttpError extends Error {
  /**
   * @param {number} status Code HTTP
   * @param {string} code Code métier stable (ex. NOT_FOUND)
   * @param {string} message Message lisible en français
   * @param {unknown} [details] Détails optionnels (jamais de secret)
   */
  constructor(status, code, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(message, details) {
    return new HttpError(400, 'BAD_REQUEST', message, details);
  }

  static notFound(message) {
    return new HttpError(404, 'NOT_FOUND', message);
  }

  static conflict(code, message, details) {
    return new HttpError(409, code, message, details);
  }
}
