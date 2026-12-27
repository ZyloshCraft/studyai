#!/usr/bin/env node
/**
 * Génère le hash scrypt du code d'accès et un secret de session aléatoire.
 *
 * Usage :
 *   node server/scripts/hash-access-code.js            (saisie masquée sur le terminal)
 *   printf '%s' "LE-CODE" | node server/scripts/hash-access-code.js   (entrée standard)
 *
 * Sortie : deux lignes ACCESS_CODE_HASH=… et SESSION_SECRET=… à recopier
 * dans le fichier de secrets du serveur (jamais dans le dépôt ni les logs).
 */
import crypto from 'node:crypto';
import { hashAccessCode } from '../modules/auth/auth.js';

function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    const output = process.stdout;
    if (!input.isTTY) {
      reject(new Error('Entrée non interactive : fournissez le code sur l’entrée standard ou dans un terminal.'));
      return;
    }
    output.write(prompt);
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.resume();
    let value = '';
    const finish = (error, result) => {
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      if (error) reject(error);
      else resolve(result);
    };
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          finish(new Error('Saisie interrompue.'));
          return;
        }
        if (char === '\r' || char === '\n') {
          finish(null, value);
          return;
        }
        if (char === '\u007f' || char === '\b') {
          if (value.length > 0) value = value.slice(0, -1);
          continue;
        }
        if (char >= ' ') value += char;
      }
    };
    input.on('data', onData);
  });
}

async function readCode() {
  if (!process.stdin.isTTY) {
    const data = await new Promise((resolve, reject) => {
      let text = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => { text += chunk; });
      process.stdin.on('end', () => resolve(text));
      process.stdin.on('error', reject);
    });
    return data.replace(/\r?\n$/, '');
  }
  return readHidden('Code d’accès à protéger (saisie masquée) : ');
}

try {
  const code = await readCode();
  if (typeof code !== 'string' || code.trim().length === 0) {
    throw new Error('Code d’accès vide.');
  }
  const hash = hashAccessCode(code);
  const secret = crypto.randomBytes(48).toString('hex');
  process.stdout.write(`ACCESS_CODE_HASH=${hash}\nSESSION_SECRET=${secret}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
