#!/usr/bin/env bash
# StudyAI — sauvegarde quotidienne vers Google Drive (rclone, chiffrée côté client par rclone crypt).
# Contenu d'une sauvegarde : app.db (VACUUM INTO, clés API retirées), uploads.tar.gz, manifest.json, SHA256SUMS.
# Rétention : 14 sauvegardes quotidiennes + 1 par mois sur 6 mois (locale et distante).
# Le remote par défaut `gdrive-crypt:` chiffre noms et contenus ; le dossier Drive ne voit que du base32/octets chiffrés.
set -euo pipefail

BASE="${STUDYAI_BASE:-/home/valen/studyai}"
DATA_DIR="${STUDYAI_DATA_DIR:-/home/valen/studyai-data}"
BACKUPS="${STUDYAI_BACKUP_DIR:-/home/valen/studyai-backups}"
NODE="$BASE/bin/node"
RCLONE="$BASE/bin/rclone"
REMOTE="${STUDYAI_RCLONE_REMOTE:-gdrive-crypt:}"
PRUNE_SCRIPT="${STUDYAI_PRUNE_SCRIPT:-/home/valen/studyai/bin/prune-backups.mjs}"
LOCK="$BACKUPS/.backup.lock"

# Construit une cible distante à partir de `REMOTE` : accepte un remote racine
# (`gdrive-crypt:`) comme un remote suivi d'un dossier (`gdrive:StudyAI/backups`).
remote_path() {
  local suffix="${1:-}"
  if [ -z "$suffix" ]; then
    printf '%s\n' "$REMOTE"
  elif [ "${REMOTE%:}" != "$REMOTE" ]; then
    printf '%s%s\n' "$REMOTE" "$suffix"
  else
    printf '%s/%s\n' "${REMOTE%/}" "$suffix"
  fi
}

export PATH="$BASE/bin:/usr/local/bin:/usr/bin:/bin"
export HOME="${HOME:-/home/valen}"

log() { printf '[%s] %s\n' "$(date -Iseconds)" "$*"; }

mkdir -p "$BACKUPS"
exec 8>"$LOCK"
if ! flock -n 8; then
  log "une sauvegarde est déjà en cours, tour ignoré"
  exit 0
fi

if [ ! -f "$DATA_DIR/app.db" ]; then
  log "base introuvable : $DATA_DIR/app.db"
  exit 1
fi
if [ ! -x "$RCLONE" ]; then
  log "rclone introuvable : $RCLONE"
  exit 1
fi
if [ ! -x "$NODE" ]; then
  log "node introuvable : $NODE"
  exit 1
fi

TS="$(date +%Y-%m-%d_%H%M%S)"
TODAY="$(date +%Y-%m-%d)"
DIR="$BACKUPS/$TS"

cleanup_incomplete() {
  local code=$?
  if [ "$code" -ne 0 ] && [ "${LOCAL_READY:-0}" != "1" ]; then
    log "sauvegarde locale $TS incomplète (code $code) : nettoyage"
    rm -rf "$DIR"
  fi
}

LOCAL_READY=0
trap cleanup_incomplete EXIT

mkdir -p "$DIR"

# 1) Copie à chaud de SQLite (VACUUM INTO) puis retrait des clés API du fichier de sauvegarde.
if ! SRC_DB="$DATA_DIR/app.db" DST_DB="$DIR/app.db" "$NODE" <<'NODE'
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const source = process.env.SRC_DB;
const target = process.env.DST_DB;
if (fs.existsSync(target)) fs.rmSync(target);
const db = new DatabaseSync(source);
db.exec('PRAGMA busy_timeout = 10000');
const literal = target.replace(/'/g, "''");
db.exec(`VACUUM INTO '${literal}'`);
db.close();

// Les clés des providers personnalisés vivent dans settings.ai : elles ne partent pas dans Drive.
const backup = new DatabaseSync(target);
backup.exec('PRAGMA busy_timeout = 10000');
const row = backup.prepare("SELECT value FROM settings WHERE key = 'ai'").get();
if (row && typeof row.value === 'string') {
  let config;
  try {
    config = JSON.parse(row.value);
  } catch {
    config = null;
  }
  if (config && typeof config === 'object') {
    const scrub = (node) => {
      if (Array.isArray(node)) {
        for (const item of node) scrub(item);
        return;
      }
      if (!node || typeof node !== 'object') return;
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (/^(apiKey|token|secret|password|accessToken|refreshToken)$/i.test(key) && typeof value === 'string') {
          node[key] = '';
        } else {
          scrub(value);
        }
      }
    };
    scrub(config);
    backup.prepare("UPDATE settings SET value = ? WHERE key = 'ai'").run(JSON.stringify(config));
    backup.exec('VACUUM');
  }
}
const check = backup.prepare('PRAGMA integrity_check').get();
backup.close();
const status = check ? Object.values(check)[0] : 'unknown';
if (status !== 'ok') {
  console.error(`integrity_check: ${status}`);
  process.exit(1);
}
NODE
then
  log "échec de la copie SQLite"
  exit 1
fi

# 2) Archives des fichiers importés.
if [ -d "$DATA_DIR/uploads" ]; then
  tar -czf "$DIR/uploads.tar.gz" -C "$DATA_DIR" uploads
else
  mkdir -p "$DIR/uploads"
  tar -czf "$DIR/uploads.tar.gz" -C "$DIR" uploads
  rmdir "$DIR/uploads"
fi

# 3) Manifeste et empreintes.
RELEASE="$(basename "$(readlink -f "$BASE/current" 2>/dev/null || echo inconnue)")"
cat > "$DIR/manifest.json" <<EOF
{
  "createdAt": "$(date -Iseconds)",
  "hostname": "$(hostname)",
  "release": "$RELEASE",
  "database": "app.db",
  "uploads": "uploads.tar.gz",
  "encryption": "rclone crypt (chiffrement côté client avant envoi)",
  "note": "Les clés API des providers IA ont été retirées de app.db."
}
EOF
(
  cd "$DIR"
  sha256sum app.db uploads.tar.gz manifest.json > SHA256SUMS
)

LOCAL_READY=1
trap - EXIT
log "sauvegarde locale prête : $DIR ($(du -sh "$DIR" | cut -f1))"

# 4) Envoi vers Google Drive (dossier dédié par sauvegarde, chiffré côté client, puis vérification).
# Le client OAuth partagé de rclone peut renvoyer un 403 de quota par minute (transitoire) :
# on réessaie avec un délai croissant avant d'abandonner (la sauvegarde locale reste alors seule).
TARGET="$(remote_path "$TS")"

upload_with_retry() {
  local attempt=1 max=4 delay=15
  while true; do
    if "$RCLONE" copy "$DIR" "$TARGET" \
      --transfers 2 --checkers 2 --retries 3 --low-level-retries 5 --log-level ERROR; then
      return 0
    fi
    if [ "$attempt" -ge "$max" ]; then
      return 1
    fi
    log "envoi vers Google Drive en échec (tentative $attempt/$max) : nouvelle tentative dans ${delay}s"
    sleep "$delay"
    attempt=$((attempt + 1))
    delay=$((delay * 2))
  done
}

check_with_retry() {
  local attempt=1 max=3 delay=10
  while true; do
    if "$RCLONE" check "$DIR" "$TARGET" --log-level ERROR; then
      return 0
    fi
    if [ "$attempt" -ge "$max" ]; then
      return 1
    fi
    log "vérification distante en échec (tentative $attempt/$max) : nouvelle tentative dans ${delay}s"
    sleep "$delay"
    attempt=$((attempt + 1))
    delay=$((delay * 2))
  done
}

if ! upload_with_retry; then
  log "échec de l'envoi vers Google Drive : sauvegarde locale conservée dans $DIR"
  exit 1
fi
if ! check_with_retry; then
  log "échec de la vérification distante de $TS"
  exit 1
fi
log "sauvegarde envoyée et vérifiée : $TARGET"

# 5) Rétention locale et distante (la sauvegarde qui vient d'être créée est toujours conservée).
if [ -f "$PRUNE_SCRIPT" ]; then
  REMOTE_ROOT="$(remote_path '')"
  REMOTE_LIST="$("$RCLONE" lsf --dirs-only "$REMOTE_ROOT" 2>/dev/null | sed 's#/$##' || true)"
  DELETE_LIST="$(printf '%s\n' "$REMOTE_LIST" | "$NODE" "$PRUNE_SCRIPT" "$TODAY" || true)"
  if [ -n "$DELETE_LIST" ]; then
    while IFS= read -r name; do
      [ -z "$name" ] && continue
      [ "$name" = "$TS" ] && continue
      if [ -d "$BACKUPS/$name" ]; then
        rm -rf "${BACKUPS:?}/$name"
      fi
      if "$RCLONE" purge "$(remote_path "$name")" --log-level ERROR; then
        log "rétention : $name supprimée (locale et distante)"
      else
        log "rétention : échec de suppression distante de $name"
      fi
    done <<< "$DELETE_LIST"
  fi
fi

log "sauvegarde terminée"
