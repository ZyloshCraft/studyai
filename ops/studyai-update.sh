#!/usr/bin/env bash
# StudyAI — auto-update depuis GitHub (branche main).
# Déclenché par studyai-update.timer (toutes les 60 s).
# Garanties : verrou flock, release isolée par SHA, tests + build avant bascule,
# sauvegarde SQLite préalable, bascule atomique, healthcheck, rollback, échec mémorisé par SHA.
set -euo pipefail

BASE="${STUDYAI_BASE:-/home/valen/studyai}"
REPO="$BASE/deploy/repo"
RELEASES="$BASE/releases"
CURRENT="$BASE/current"
FAILED_FILE="$BASE/deploy/failed-sha"
DATA_DIR="${STUDYAI_DATA_DIR:-/home/valen/studyai-data}"
BACKUP_DIR="$BASE/backups/pre-update"
LOCK="$BASE/.update.lock"
BRANCH="main"
HEALTH_URL="http://127.0.0.1:8790/api/health"
KEEP_RELEASES=3

export PATH="$BASE/bin:/usr/local/bin:/usr/bin:/bin"
export HOME="${HOME:-/root}"

log() { printf '[%s] %s\n' "$(date -Iseconds)" "$*"; }

mkdir -p "$BASE/deploy" "$RELEASES" "$BACKUP_DIR"

exec 9>"$LOCK"
if ! flock -n 9; then
  log "une mise à jour est déjà en cours, tour ignoré"
  exit 0
fi

if [ ! -d "$REPO/.git" ]; then
  log "dépôt de déploiement introuvable : $REPO"
  exit 1
fi

if ! git -C "$REPO" fetch --quiet origin "$BRANCH"; then
  log "échec de git fetch (réseau GitHub indisponible ?), nouvelle tentative au prochain tour"
  exit 0
fi

TARGET="$(git -C "$REPO" rev-parse "origin/$BRANCH")"
if [ -z "$TARGET" ]; then
  log "SHA cible introuvable sur origin/$BRANCH"
  exit 1
fi

CURRENT_TARGET=""
if [ -L "$CURRENT" ]; then
  CURRENT_TARGET="$(basename "$(readlink -f "$CURRENT" || true)")"
fi

if [ "$CURRENT_TARGET" = "$TARGET" ]; then
  exit 0
fi

if [ -f "$FAILED_FILE" ] && [ "$(cat "$FAILED_FILE" 2>/dev/null || true)" = "$TARGET" ]; then
  log "commit ${TARGET:0:12} déjà en échec : en attente d'un nouveau commit"
  exit 0
fi

RELEASE="$RELEASES/$TARGET"
BUILD_OK=0

cleanup_failed_build() {
  local code=$?
  if [ "$BUILD_OK" != "1" ]; then
    rm -rf "$RELEASE"
    printf '%s\n' "$TARGET" > "$FAILED_FILE"
    log "échec de préparation de la release ${TARGET:0:12} (code $code) : release actuelle conservée"
  fi
}
trap cleanup_failed_build EXIT

log "nouveau commit ${TARGET:0:12} (actuel : ${CURRENT_TARGET:0:12}) : préparation de la release"
rm -rf "$RELEASE"
mkdir -p "$RELEASE"
git -C "$REPO" archive "$TARGET" | tar -x -C "$RELEASE"
cd "$RELEASE"

log "npm ci"
npm ci --no-audit --no-fund --loglevel=error
log "npm test"
npm test
log "npm run build"
npm run build

if [ ! -f "$RELEASE/server/index.js" ] || [ ! -f "$RELEASE/dist/index.html" ]; then
  log "artefacts manquants après le build"
  exit 1
fi
BUILD_OK=1
trap - EXIT

# Sauvegarde SQLite avant bascule (motif VACUUM INTO, rétention 5).
if [ -f "$DATA_DIR/app.db" ]; then
  SNAP="$BACKUP_DIR/pre-update-$(date +%Y%m%d-%H%M%S)-${TARGET:0:8}.db"
  if SRC_DB="$DATA_DIR/app.db" DST_DB="$SNAP" "$BASE/bin/node" <<'NODE'
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const target = process.env.DST_DB;
if (fs.existsSync(target)) fs.rmSync(target);
const db = new DatabaseSync(process.env.SRC_DB);
db.exec('PRAGMA busy_timeout = 10000');
const literal = target.replace(/'/g, "''");
db.exec(`VACUUM INTO '${literal}'`);
db.close();
NODE
  then
    ls -1t "$BACKUP_DIR"/pre-update-*.db 2>/dev/null | tail -n +6 | xargs -r rm -f
  else
    log "avertissement : sauvegarde pré-bascule impossible, la mise à jour continue"
  fi
fi

# Bascule atomique du lien current.
ln -sfn "$RELEASE" "$CURRENT.tmp"
mv -Tf "$CURRENT.tmp" "$CURRENT"
log "bascule vers ${TARGET:0:12} : redémarrage de studyai.service"

restart_service() {
  systemctl restart studyai.service || log "systemctl restart a renvoyé une erreur"
}

healthcheck() {
  local i
  for i in $(seq 1 20); do
    if curl -fsS --max-time 3 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

restart_service

if healthcheck; then
  log "mise à jour réussie : ${TARGET:0:12}"
  rm -f "$FAILED_FILE"
  # Rafraîchit les scripts ops (copie vers un fichier temporaire puis mv : remplacement atomique,
  # sans risque pour ce script en cours d'exécution ni pour un backup concurrent).
  for script in studyai-update.sh studyai-backup.sh prune-backups.mjs; do
    if [ -f "$RELEASE/ops/$script" ]; then
      install -m 755 "$RELEASE/ops/$script" "$BASE/bin/$script.new" \
        && mv -f "$BASE/bin/$script.new" "$BASE/bin/$script" \
        || log "avertissement : mise à jour de $BASE/bin/$script impossible"
    fi
  done
  # Rétention : on garde les KEEP_RELEASES plus récentes (jamais la release active ni la précédente).
  find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %f\n' \
    | sort -rn \
    | awk 'NR>'"$KEEP_RELEASES"' {print $2}' \
    | while IFS= read -r old; do
        if [ "$old" != "$TARGET" ] && [ "$old" != "$CURRENT_TARGET" ]; then
          rm -rf "${RELEASES:?}/$old"
        fi
      done
  exit 0
fi

log "healthcheck en échec après bascule vers ${TARGET:0:12}"
if [ -n "$CURRENT_TARGET" ] && [ -d "$RELEASES/$CURRENT_TARGET" ]; then
  ln -sfn "$RELEASES/$CURRENT_TARGET" "$CURRENT.tmp"
  mv -Tf "$CURRENT.tmp" "$CURRENT"
  log "rollback vers ${CURRENT_TARGET:0:12} : redémarrage"
  restart_service
  if healthcheck; then
    log "rollback réussi : ${CURRENT_TARGET:0:12} de nouveau en service"
  else
    log "CRITIQUE : healthcheck toujours en échec après rollback, intervention requise"
  fi
else
  log "aucune release précédente disponible pour le rollback"
fi
printf '%s\n' "$TARGET" > "$FAILED_FILE"
rm -rf "$RELEASE"
exit 1
