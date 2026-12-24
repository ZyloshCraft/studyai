import path from 'node:path';
import { PDFParse } from 'pdf-parse';
import { HttpError } from '../../lib/http-error.js';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_CONTENT_CHARS = 400_000;
export const MAX_EXTRACTED_CHARS = 1_500_000;

const EXTENSION_KINDS = {
  '.pdf': 'pdf',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.txt': 'text',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.png': 'png',
  '.webp': 'webp',
};

const NORMALIZED_MIME = {
  pdf: 'application/pdf',
  markdown: 'text/markdown',
  text: 'text/plain',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(buffer, bytes) {
  if (buffer.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[i] !== bytes[i]) return false;
  }
  return true;
}

/**
 * Répare les noms de fichiers UTF-8 mal décodés en latin1 par multipart,
 * retire les chemins et caractères de contrôle, borne la longueur.
 */
export function sanitizeOriginalFilename(raw) {
  let name = typeof raw === 'string' ? raw : '';
  if (name && /[^\x00-\x7f]/.test(name)) {
    const candidate = Buffer.from(name, 'latin1').toString('utf8');
    if (!candidate.includes('\uFFFD') && candidate !== name) name = candidate;
  }
  name = name.replace(/\\/g, '/');
  name = name.slice(name.lastIndexOf('/') + 1);
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!name) name = 'fichier';
  if (name.length > 255) {
    const extension = path.extname(name).slice(0, 16);
    name = name.slice(0, 255 - extension.length) + extension;
  }
  return name;
}

/**
 * Identifie le type réel du fichier à partir de son extension et de sa signature binaire.
 * Refuse les formats non supportés et les contenus qui ne correspondent pas à l'extension.
 *
 * @returns {{ kind: 'pdf'|'markdown'|'text'|'jpeg'|'png'|'webp', extension: string, mimeType: string }}
 */
export function detectFileKind(originalFilename, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw HttpError.badRequest('Le fichier est vide.');
  }
  const extension = path.extname(originalFilename).toLowerCase();
  const kind = EXTENSION_KINDS[extension];
  if (!kind) {
    throw new HttpError(
      415,
      'UNSUPPORTED_FILE_TYPE',
      'Format non supporté. Formats acceptés : PDF, Markdown (.md), texte (.txt) et images JPG, PNG ou WebP.',
    );
  }

  const mismatch = () =>
    new HttpError(422, 'FILE_CONTENT_MISMATCH', `Le contenu du fichier ne correspond pas à son extension ${extension}.`);

  if (kind === 'pdf' && buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw mismatch();
  if (kind === 'jpeg' && !(buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) {
    throw mismatch();
  }
  if (kind === 'png' && !startsWith(buffer, PNG_SIGNATURE)) throw mismatch();
  if (kind === 'webp') {
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
      buffer.subarray(8, 12).toString('latin1') === 'WEBP';
    if (!isWebp) throw mismatch();
  }

  return { kind, extension, mimeType: NORMALIZED_MIME[kind] };
}

/**
 * Décode un fichier texte en UTF-8 (strict), UTF-16 avec BOM, ou Windows-1252 en secours.
 * Refuse les fichiers binaires déguisés en .txt/.md.
 */
export function decodeTextBuffer(buffer, { label = 'Le fichier texte' } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw HttpError.badRequest(`${label} est vide.`);
  }

  let text;
  try {
    if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
      text = new TextDecoder('utf-16le', { fatal: true }).decode(buffer.subarray(2));
    } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
      text = new TextDecoder('utf-16be', { fatal: true }).decode(buffer.subarray(2));
    } else {
      if (buffer.includes(0)) {
        throw new HttpError(422, 'INVALID_TEXT_FILE', `${label} semble binaire ou corrompu (caractère nul détecté).`);
      }
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      } catch {
        // Beaucoup de fichiers .txt français viennent encore de Windows-1252.
        text = new TextDecoder('windows-1252').decode(buffer);
      }
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(422, 'INVALID_TEXT_FILE', `${label} utilise un encodage non reconnu. Enregistrez-le en UTF-8.`);
  }

  text = text.replace(/^\uFEFF/, '');
  if (text.includes('\uFFFD')) {
    throw new HttpError(422, 'INVALID_TEXT_FILE', `${label} contient des caractères illisibles. Enregistrez-le en UTF-8.`);
  }
  const sample = text.slice(0, 5000);
  const controlChars = sample.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g)?.length ?? 0;
  if (sample.length > 0 && controlChars / sample.length > 0.02) {
    throw new HttpError(422, 'INVALID_TEXT_FILE', `${label} semble binaire ou corrompu.`);
  }

  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    throw new HttpError(422, 'EMPTY_TEXT_FILE', `${label} ne contient aucun texte exploitable.`);
  }
  return normalized;
}

/** Nettoie le texte brut extrait d'un PDF (fins de lignes, caractères de contrôle, lignes vides). */
export function normalizeExtractedText(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n\n')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000b\u000e-\u001f\u007f]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extrait le texte d'un PDF côté backend (pdf-parse / pdfjs-dist).
 * Lève une erreur 422 claire si le PDF est corrompu ou protégé.
 */
export async function extractPdfText(buffer) {
  let parser;
  try {
    parser = new PDFParse({ data: buffer });
    const result = await parser.getText({ pageJoiner: '' });
    return normalizeExtractedText(result?.text ?? '');
  } catch {
    throw new HttpError(
      422,
      'PDF_EXTRACTION_FAILED',
      "Impossible d'extraire le texte du PDF : fichier corrompu, illisible ou protégé par mot de passe.",
    );
  } finally {
    if (parser) {
      try {
        await parser.destroy();
      } catch {
        // La libération des ressources du parser ne doit jamais masquer le résultat.
      }
    }
  }
}
