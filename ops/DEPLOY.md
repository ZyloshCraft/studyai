# Déploiement StudyAI sur Raspberry Pi

Ce document décrit l'installation de production : Express sert l'API et le front compilé (`dist/`) sur un seul port local, protégé par code d'accès, mis à jour automatiquement depuis GitHub et sauvegardé chaque nuit vers Google Drive. L'accès distant passe par un tunnel playit.gg.

## Architecture

```
Internet / Android (PWA)
        │  HTTPS (playit.gg)
        ▼
  playit tunnel ──► 127.0.0.1:8790  (Express : API /api + dist/ + repli SPA)
                          │
                          ├─ /home/valen/studyai/current  → releases/<sha>
                          ├─ /home/valen/studyai-data/app.db + uploads/
                          └─ /home/valen/studyai-secrets/studyai.env (600)
```

| Élément | Chemin / valeur |
| --- | --- |
| Racine applicative | `/home/valen/studyai/` |
| Releases (une par commit) | `/home/valen/studyai/releases/<sha>` |
| Lien actif | `/home/valen/studyai/current` → `releases/<sha>` |
| Node dédié | `/home/valen/studyai/runtime/node-v24.24.0-linux-arm64/` (liens dans `bin/`) |
| Scripts ops | `/home/valen/studyai/bin/studyai-update.sh`, `studyai-backup.sh`, `prune-backups.mjs` |
| Clone de déploiement | `/home/valen/studyai/deploy/repo` (lu par le timer, jamais édité à la main) |
| Données | `/home/valen/studyai-data/app.db`, `/home/valen/studyai-data/uploads/` |
| Secrets | `/home/valen/studyai-secrets/studyai.env` (chmod 600, `valen:valen`) |
| Sauvegardes locales | `/home/valen/studyai-backups/<AAAA-MM-JJ_HHMMSS>/` |
| Sauvegardes pré-bascule | `/home/valen/studyai/backups/pre-update/` (5 conservées) |
| rclone + remotes | `/home/valen/studyai/bin/rclone`, `/home/valen/.config/rclone/rclone.conf` (600), remote `gdrive` (OAuth utilisateur) et remote `gdrive-crypt` (chiffrement côté client par-dessus `gdrive:StudyAI/backups`) |
| Mot de passe de chiffrement | `/home/valen/studyai-secrets/rclone-crypt.txt` (600, `password` + `salt`) — copie hors Pi obligatoire |

Le Node système (v20) n'est pas touché : StudyAI tourne avec Node v24.24.0 (requis pour `node:sqlite` et `--test` avec glob). Les services existants (bots, nginx, playit, OctoPrint, caméra) ne sont pas modifiés.

## Fichier de secrets

`/home/valen/studyai-secrets/studyai.env` :

```dotenv
PORT=8790
HOST=127.0.0.1
DATA_DIR=/home/valen/studyai-data
ACCESS_CODE_HASH='scrypt$…'
SESSION_SECRET='…'
COOKIE_SECURE=auto
AI_PROVIDER_ORDER=custom-google-gemini,custom-deepseek
AI_TIMEOUT_MS=90000
AI_TEMPERATURE=0.3
AI_JSON_RETRIES=2
OPENROUTER_ENABLED=false
MISTRAL_ENABLED=false
GITHUB_ENABLED=false
OLLAMA_ENABLED=false
```

- **Guillemets simples obligatoires** autour de `ACCESS_CODE_HASH` et `SESSION_SECRET` : le hash scrypt contient des `$`, que systemd interprète sinon comme des variables et ignore l'assignation (l'authentification retomberait silencieusement sur « non »).
- Régénérer le hash et le secret : `node server/scripts/hash-access-code.js` (saisie masquée ; sortie à recopier dans le fichier de secrets, jamais dans Git ni dans un journal). Ajouter les guillemets simples autour des deux valeurs avant de redémarrer `studyai.service`.
- Les clés API Gemini et DeepSeek ne sont **pas** dans ce fichier : elles vivent dans SQLite (`settings.ai`) et se saisissent dans Paramètres IA (`/settings`).

## Unités systemd

Fichiers sources dans `ops/systemd/`, installés dans `/etc/systemd/system/` :

| Unité | Rôle | Notes |
| --- | --- | --- |
| `studyai.service` | API + PWA sur `127.0.0.1:8790` | `User=valen`, `WorkingDirectory=/home/valen/studyai/current`, `EnvironmentFile=…/studyai.env`, `NODE_ENV=production` |
| `studyai-update.timer` → `studyai-update.service` | Vérifie `origin/main` toutes les 60 s (`OnBootSec=90s`) | Unit `oneshot` en root (pour `systemctl restart`), `git config --system safe.directory` sur le clone |
| `studyai-backup.timer` → `studyai-backup.service` | Sauvegarde quotidienne à 03:30 (`Persistent=true`) | `User=valen`, rclone |

Les scripts `bin/` sont rafraîchis automatiquement depuis `ops/` à chaque mise à jour réussie (remplacement atomique). Les fichiers d'unité `/etc/systemd/system/` doivent, eux, être recopiés manuellement depuis `ops/systemd/` puis `systemctl daemon-reload` s'ils changent.

## Auto-update (push sur `main`)

`ops/studyai-update.sh` est lancé par le timer chaque minute :

1. `flock` : un seul passage à la fois.
2. `git fetch origin main` dans `deploy/repo`. Si le SHA cible est celui de `current`, sortie immédiate (coût réseau minime).
3. Si le SHA cible est déjà dans `deploy/failed-sha`, sortie immédiate (on attend un nouveau commit).
4. Extraction de `git archive` dans `releases/<sha>`, puis `npm ci`, `npm test`, `npm run build`. **Le service en cours n'est pas touché** tant que ces trois étapes ne sont pas vertes.
5. Sauvegarde SQLite `VACUUM INTO` dans `backups/pre-update/` (rétention 5).
6. Bascule atomique de `current` (`ln -sfn` + `mv -Tf`), `systemctl restart studyai.service`, healthcheck `GET http://127.0.0.1:8790/api/health` (20 essais, 1 s).
7. En cas d'échec du healthcheck : retour sur la release précédente, redémarrage, healthcheck, SHA fautif écrit dans `deploy/failed-sha`, release fautive supprimée.
8. En cas de succès : `failed-sha` effacé, rétention à 3 releases (la release active et la précédente sont toujours conservées), scripts `bin/` rafraîchis.

En cas d'échec avant bascule (tests ou build), la release est supprimée et le SHA est mémorisé dans `failed-sha` : le timer ne réessaie pas toutes les minutes ; un nouveau commit sur `main` relance le processus.

Suivi :

```bash
journalctl -u studyai-update.service -n 50 --no-pager
readlink -f /home/valen/studyai/current
cat /home/valen/studyai/deploy/failed-sha
ls -1 /home/valen/studyai/releases/
```

Pour débloquer un SHA fautif sans nouveau commit : `rm /home/valen/studyai/deploy/failed-sha` (il sera retenté au tour suivant).

## Sauvegarde Google Drive

`ops/studyai-backup.sh`, chaque nuit à 03:30 et à la demande via `sudo systemctl start studyai-backup.service` :

1. Copie à chaud de SQLite par `VACUUM INTO` dans `<backup>/app.db`.
2. **Scrub des clés API** : dans la copie uniquement, les champs `apiKey`, `token`, `secret`, `password`, `accessToken`, `refreshToken` du réglage `settings.ai` sont vidés, puis `VACUUM` et `PRAGMA integrity_check`. La base de production n'est pas modifiée.
3. Archive `uploads.tar.gz` des fichiers importés.
4. `manifest.json` (date, hôte, release active) et `SHA256SUMS`.
5. `rclone copy` vers `gdrive-crypt:<horodatage>/` (remote `crypt` : noms et contenus chiffrés côté client avant de quitter le Pi) puis `rclone check`. En cas de quota/erreur réseau transitoire, le script réessaie 4 fois avec des pauses croissantes (15 s, 30 s, 60 s) et conserve la sauvegarde locale en cas d'échec définitif.
6. Rétention locale et distante (`ops/prune-backups.mjs`) : la dernière sauvegarde de chacun des 14 jours les plus récents + la plus récente de chacun des 6 derniers mois calendaires. Une liste vide ou illisible ne supprime rien.

> **Client OAuth rclone** : le remote `gdrive` utilise un client OAuth « Desktop app » dédié, créé dans le projet Google Cloud de l'utilisateur (`client_id`, `client_secret` et token stockés dans `/home/valen/.config/rclone/rclone.conf`, chmod 600). Plus de dépendance au client partagé de rclone. Pour renouveler le token : lancer `rclone authorize "drive" "<client_id>" "<client_secret>"` sur une machine avec navigateur, puis `rclone config update gdrive token="<json>" --non-interactive` sur le Pi.

> **Chiffrement** : les sauvegardes Drive passent par `gdrive-crypt`, un remote `rclone crypt` (chiffrement côté client, noms de fichiers et de dossiers compris) pointant sur `gdrive:StudyAI/backups`. Le mot de passe et le sel sont stockés dans `/home/valen/studyai-secrets/rclone-crypt.txt` (600) et **doivent être conservés hors du Pi** (gestionnaire de mots de passe) : sans eux, les sauvegardes Drive sont irrécupérables. Une copie en clair antérieure est archivée dans `gdrive:StudyAI/backups-plaintext-archive/` en attendant sa suppression.

Vérifier une sauvegarde :

```bash
ls -la /home/valen/studyai-backups/
D=$(ls -1 /home/valen/studyai-backups/ | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}$' | sort | tail -n 1)
(cd "/home/valen/studyai-backups/$D" && sha256sum -c SHA256SUMS)
/home/valen/studyai/bin/rclone ls "gdrive-crypt:$D"
```

Pour vérifier que Drive ne voit que du chiffré : `rclone lsf -R gdrive:StudyAI/backups/` (noms base32 illisibles). Pour un contrôle de contenu bout en bout : copier `gdrive-crypt:<horodatage>` vers un dossier temporaire, puis `sha256sum -c SHA256SUMS`.

## Restauration

La restauration remplace la base et les fichiers importés de production : **arrêter le service d'abord**. Les clés API des providers personnalisés (Gemini, DeepSeek) ayant été retirées de la sauvegarde, elles sont à ressaisir dans **Paramètres IA** après restauration.

Depuis la dernière sauvegarde locale :

```bash
sudo systemctl stop studyai.service
D="/home/valen/studyai-backups/$(ls -1 /home/valen/studyai-backups/ | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}$' | sort | tail -n 1)"
(cd "$D" && sha256sum -c SHA256SUMS)
rm -f /home/valen/studyai-data/app.db /home/valen/studyai-data/app.db-wal /home/valen/studyai-data/app.db-shm
cp "$D/app.db" /home/valen/studyai-data/app.db
rm -rf /home/valen/studyai-data/uploads
tar -xzf "$D/uploads.tar.gz" -C /home/valen/studyai-data
sudo systemctl start studyai.service
curl -fsS http://127.0.0.1:8790/api/health
```

Depuis Google Drive (si le Pi ou le disque a été perdu) :

```bash
R=/home/valen/studyai/bin/rclone
$R lsf "gdrive-crypt:" | sort | tail -n 1        # choisir l'horodatage
TS=AAAA-MM-JJ_HHMMSS
mkdir -p /tmp/studyai-restore
$R copy "gdrive-crypt:$TS" /tmp/studyai-restore
(cd /tmp/studyai-restore && sha256sum -c SHA256SUMS)
# puis même procédure que ci-dessus avec D=/tmp/studyai-restore
```

Sur une machine neuve sans le Pi : configurer un remote `gdrive` (OAuth), recréer `gdrive-crypt` avec le même `password`/`salt` (relire `/home/valen/studyai-secrets/rclone-crypt.txt` ou sa copie hors Pi, `rclone obscure` pour chaque valeur), puis lancer les commandes ci-dessus. Sans le mot de passe et le sel, les fichiers Drive sont indéchiffrables : cette copie hors Pi est indispensable.

Vérifications post-restauration : `curl http://127.0.0.1:8790/api/health` (`database: ok`), connexion avec le code d'accès, matières/chapitres/ressources visibles, fichiers importés servis (page ressource), puis ressaisie des clés Gemini/DeepSeek dans Paramètres IA et test de connexion.

## Accès distant playit.gg

Le service `playit.service` existant du Pi ne doit pas être modifié. Pour exposer StudyAI :

1. Dans le tableau de bord playit.gg, créer un nouveau tunnel (ou un nouvel agent dédié) pointant vers `127.0.0.1:8790`.
2. Ouvrir l'URL HTTPS fournie depuis Android, se connecter avec le code d'accès, puis « Installer l'application » (PWA).
3. Vérifier que le cookie de session est émis avec `Secure` derrière le tunnel (`COOKIE_SECURE=auto` lit `X-Forwarded-Proto: https`).

## Procédure d'installation initiale (référence)

1. Créer l'arborescence : `/home/valen/studyai/{releases,runtime,bin,tools,deploy}`, `/home/valen/studyai-data`, `/home/valen/studyai-backups`, `/home/valen/studyai-secrets`.
2. Installer rclone arm64 dans `studyai/bin/rclone`, Node v24.24.0 arm64 dans `studyai/runtime/` (liens `bin/node`, `bin/npm`, `bin/npx`).
3. Configurer les remotes rclone `gdrive` (scope `drive`, token OAuth de l'utilisateur) et `gdrive-crypt` (`crypt` sur `gdrive:StudyAI/backups`, `filename_encryption=standard`, `directory_name_encryption=true`, `password` et `password2` issus de `rclone-crypt.txt`).
4. Déposer `app.db` et `uploads/` dans `/home/valen/studyai-data/`.
5. Générer le hash du code d'accès et le secret de session, écrire `studyai.env` (chmod 600, valeurs entre guillemets simples).
6. Cloner `https://github.com/ZyloshCraft/studyai.git` dans `deploy/repo`, extraire `origin/main` dans `releases/<sha>`, `npm ci && npm test && npm run build`, pointer `current` dessus.
7. Copier `ops/studyai-*.sh` et `ops/prune-backups.mjs` dans `bin/` (chmod 755), `ops/systemd/*` dans `/etc/systemd/system/`, `git config --system --add safe.directory /home/valen/studyai/deploy/repo`, `systemctl daemon-reload`, activer `studyai.service`, `studyai-update.timer`, `studyai-backup.timer`.
8. Vérifier : `systemctl status studyai.service`, `journalctl -u studyai.service -n 20`, `curl -fsS http://127.0.0.1:8790/api/health`.
