# StudyAI — révision assistée par IA, auto-hébergée

Application web de révision auto-hébergée (Raspberry Pi) et installable en PWA sur Android : organisez vos cours en **matières → chapitres → ressources**, lisez-les côte à côte avec leur source (Markdown, LaTeX, code), et entraînez-vous avec l'IA :

- **mise en forme IA à l'import** : le texte brut (PDF ou collé) est remis en forme automatiquement en Markdown propre et formules LaTeX quand un provider IA est prêt, avec repli sur le texte brut sinon ;
- **import photo → cours** : une photo de feuille (JPG, PNG, WebP) est transcrite automatiquement en Markdown structuré par un modèle vision (Gemini ou provider configuré), puis indexée pour la recherche, l'image d'origine restant consultable côte à côte ;
- **recherche plein texte** (SQLite FTS5) dans les titres et le contenu des cours, insensible aux accents et à la casse, avec extraits surlignés, accessible par la palette `Ctrl+K` ou la page `/search` ;
- **QCM & Vrai/Faux** corrigés avec explication, en correction immédiate ou en fin de série ;
- **textes à trous & définitions** avec tolérance casse/accents/espaces et vérification sémantique optionnelle ;
- **exercices d'application** notés sur 20 avec barème point par point, copie texte ou photo de brouillon, et exercice de remédiation ciblé sur vos erreurs ;
- **tuteur contextuel** ancré dans le chapitre ou une ressource, en mode explication ou indice (socratique), avec conversion d'une réponse en question de quiz ;
- **révision guidée** : les erreurs de quiz entrent automatiquement dans un plan du jour, reviennent à intervalles espacés (1, 3, 7 jours, puis × facilité) et les chapitres délaissés depuis plus de 7 jours sont signalés pour être relancés ;
- **gamification sobre** : XP, niveaux, série de jours.

L'interface et les contenus générés sont intégralement en français. La bibliothèque, les imports et la lecture fonctionnent sans aucun provider IA ; l'IA s'active dès qu'un provider est configuré.

En production sur le Raspberry Pi, l'accès est protégé par un code d'accès (cookie de session `HttpOnly` 30 jours, limitation à 5 échecs par quart d'heure), Express sert l'API et le front compilé sur un seul port local (`127.0.0.1:8790`), l'application est installable en PWA Android, mise à jour automatiquement à chaque push sur `main` et sauvegardée chaque nuit vers Google Drive. Voir [ops/DEPLOY.md](ops/DEPLOY.md).

## Prérequis

- **Node.js ≥ 22.13** (obligatoire : l'application utilise le module natif `node:sqlite`, sans dépendance compilée).
- npm (fourni avec Node.js).
- Aucune base externe : SQLite est embarqué dans Node.js.

Vérifiez votre version :

```powershell
node --version   # doit afficher v22.13.0 ou plus récent
```

## Installation et démarrage

```powershell
# 1. Dépendances
npm install

# 2. Configuration (Windows PowerShell ; sur macOS/Linux : cp .env.example .env)
Copy-Item .env.example .env
#    En développement local, laissez ACCESS_CODE_HASH vide pour ne pas protéger l'API.
#    Configurez ensuite Google Gemini et/ou DeepSeek dans Paramètres IA (page /settings)
#    ou renseignez une clé dans .env. Sans provider, la bibliothèque reste utilisable.

# 3. Base SQLite + jeu de démonstration (2 matières, 2 chapitres, 2 ressources)
npm run seed

# 4. Lancer l'API (8790) et l'interface (5173) en développement
npm run dev
```

Ouvrez ensuite **http://127.0.0.1:5173**.

### Commandes

| Commande | Rôle |
| --- | --- |
| `npm install` | Installe les dépendances. |
| `npm run seed` | Crée/met à jour `data/app.db` et le seed de démonstration (idempotent, ne modifie pas les réglages IA existants). |
| `npm run db:reset` | Supprime `data/app.db` (et ses fichiers `-wal`/`-shm`) puis recrée un seed propre. |
| `npm run dev` | Lance l'API et Vite en parallèle. La surveillance de l'API est limitée au dossier `server/` (`node --watch-path=server`) : les fichiers chargés paresseusement depuis `node_modules/` (extraction PDF, etc.) ne redémarrent plus le serveur en pleine requête. |
| `npm run dev:server` / `npm run dev:web` | Lance uniquement le backend / uniquement le frontend. `--watch-path` étant pris en charge sur Windows et macOS uniquement, sur Linux lancez `node server/index.js` (ou `npm start`) d'un côté et `npm run dev:web` de l'autre. |
| `npm run build` | Compile le frontend dans `dist/`. |
| `npm start` | Lance le serveur de production : API et front compilé `dist/` (repli SPA, en-têtes de sécurité, PWA) sur `PORT` (8790 par défaut). Si `ACCESS_CODE_HASH` est défini dans l'environnement ou `.env`, l'accès est protégé par code. |
| `npm test` | Tests backend (`node --test --test-concurrency=1 "server/tests/**/*.test.js"`, mock IA local, aucun appel réseau). |
| `npm run db:verify` | Vérifie le schéma (contraintes, clés étrangères, cascades, trigger, transactions) et l'intégrité du seed. |
| `npm run hash-code` | Génère `ACCESS_CODE_HASH` (scrypt) et `SESSION_SECRET` pour protéger l'accès (saisie masquée ou entrée standard). |

## Ports utilisés

| Service | Adresse par défaut | Surcharge |
| --- | --- | --- |
| Frontend (Vite) | `http://127.0.0.1:5173` | `--port` en ligne de commande (`npm run dev:web -- --port 5174`) |
| Backend (Express + SQLite) | `http://127.0.0.1:8790` | `PORT` dans `.env` (et `HOST`, défaut `127.0.0.1`) |
| Proxy API de Vite | `/api` → `http://127.0.0.1:8790` | `VITE_API_PROXY_TARGET` (variable d'environnement de lancement de Vite) |

Le backend n'écoute que sur `127.0.0.1` par défaut ; si vous changez `PORT`, pensez à définir `VITE_API_PROXY_TARGET` en conséquence pour le proxy de développement.

## Configuration `.env` et accès protégé

Le fichier `.env` (ignoré par Git, jamais commité) porte la configuration du serveur. `.env.example` sert de modèle sans secret. En production sur le Pi, ces variables sont fournies par `/home/valen/studyai-secrets/studyai.env` (`EnvironmentFile` systemd) : mêmes noms, guillemets simples autour des valeurs contenant `$`.

```dotenv
PORT=8790
HOST=127.0.0.1
DATA_DIR=data

# Accès protégé : laisser ACCESS_CODE_HASH vide en développement local.
# En production, générer hash + secret avec « npm run hash-code » (saisie masquée).
ACCESS_CODE_HASH=
SESSION_SECRET=
COOKIE_SECURE=auto          # auto (déduit de HTTPS / X-Forwarded-Proto), true ou false

AI_PROVIDER_ORDER=custom-google-gemini,custom-deepseek
AI_TIMEOUT_MS=90000         # délai avant bascule (ms)
AI_TEMPERATURE=0.3
AI_JSON_RETRIES=2
```

- **Code d'accès** : quand `ACCESS_CODE_HASH` est renseigné, l'API exige une session (écran de connexion en français). Le jeton `studyai_session` est un cookie `HttpOnly`, `SameSite=Lax`, signé HMAC-SHA256, valable 30 jours ; `Secure` est ajouté automatiquement derrière HTTPS (`COOKIE_SECURE=auto`). Cinq échecs de code par IP bloquent les tentatives 15 minutes (HTTP 429 + `Retry-After`). Le code et le secret ne sont jamais écrits dans le dépôt ni dans les journaux.
- **Sans `ACCESS_CODE_HASH`** (développement local), l'API reste ouverte.
- **Données** : `DATA_DIR` (défaut `data`) contient `app.db` et `uploads/`.

### Fournisseurs IA (Gemini et DeepSeek)

Le déploiement de production n'utilise que **Google Gemini** (principal, texte et vision) et **DeepSeek** (secours, texte) : ce sont des providers ajoutés dans **Paramètres IA** (`/settings`, SQLite `settings.ai`), les intégrés historiques (OpenRouter, Mistral, GitHub, Ollama) étant laissés désactivés. Leurs clés API se saisissent dans l'interface, sont stockées dans `data/app.db`, ne sont jamais renvoyées par l'API et sont retirées des sauvegardes Google Drive.

À chaque génération, les providers activés et prêts sont essayés dans l'ordre de `AI_PROVIDER_ORDER` (modifiable dans Paramètres IA) ; en cas d'erreur réseau, de délai dépassé, de HTTP ou de JSON invalide après `AI_JSON_RETRIES`, l'application bascule vers le suivant. Le badge de génération indique le provider réellement utilisé, avec la mention **SECOURS** s'il a fallu basculer.

> **À savoir** : au premier `npm run seed`, l'ordre, l'activation, les modèles et la température sont copiés dans SQLite (table `settings`, clé `ai`) et deviennent modifiables dans **Paramètres IA** (page `/settings`). Ensuite, ces valeurs font foi : les modifier dans `.env` ne suffit pas — passez par Paramètres IA, ou lancez `npm run db:reset` pour repartir des valeurs de `.env`. Les clés des 4 providers intégrés (OpenRouter, Mistral, GitHub, Ollama) restent lues dans `.env`.

## Ajouter un provider IA (compatible OpenAI)

La page **Paramètres IA** (`/settings`) permet d'ajouter, modifier ou supprimer des providers, dont **Google Gemini**, **DeepSeek** (les deux utilisés en production), OpenAI, Groq, Ollama local, LM Studio, llama.cpp ou toute autre API compatible OpenAI. Le bouton « Ajouter un provider » ouvre une fenêtre avec des modèles prédéfinis ; tous les champs (nom, URL de base, modèle principal, clé API, modèle vision, contexte max, modèles de secours, sortie JSON structurée) restent modifiables.

- **API compatible OpenAI** : StudyAI appelle `POST <URL de base>/chat/completions` avec la clé en en-tête `Authorization: Bearer …`. Un suffixe `/chat/completions` ou `/` saisi par erreur dans l'URL est retiré ; seuls `http://` et `https://` sont acceptés (sans identifiants, ni `?`, ni `#`).
- **Google Gemini** passe par son endpoint officiel compatible OpenAI : `https://generativelanguage.googleapis.com/v1beta/openai` (clé AI Studio). Il n'y a pas d'adaptateur natif Gemini ni Anthropic : les fournisseurs qui n'exposent pas d'API compatible OpenAI ne sont pas pris en charge.
- **Serveurs locaux** (Ollama, LM Studio, llama.cpp) : décochez « Ce serveur demande une clé API » (décoché par défaut pour une URL locale ou de réseau privé). Aucune clé n'est alors envoyée.
- **Clés API des providers ajoutés** : enregistrées côté serveur dans `data/app.db` (réglage `ai` de SQLite), elles ne sont **jamais renvoyées par l'API** ni réaffichées dans l'interface. En modification, laissez le champ vide pour conserver la clé existante ; cochez « Effacer la clé enregistrée » pour la retirer. Les clés des 4 providers intégrés restent dans `.env`.
- **Intégration au routeur** : un provider ajouté rejoint l'ordre de bascule (en fin de liste à l'ajout), se réordonne avec les flèches, s'active/se désactive, se teste avec « Tester la connexion » et participe au failover et aux modèles de secours comme les intégrés. Ses libellés apparaissent dans l'historique des générations.
- **Limites** : 20 providers ajoutés au maximum, 10 modèles de secours par provider, contexte max entre 1 024 et 2 000 000 tokens, nom de 60 caractères, modèle de 200 caractères, clé API de 500 caractères visibles ASCII sans espace. Identifiants générés automatiquement (`custom-<nom>`, suffixés `-2`, `-3`… en cas de doublon).
- Les 4 providers intégrés ne se modifient pas par les routes des providers ajoutés (leur activation, modèle et modèle vision passent par « Enregistrer » dans la page).

Routes HTTP correspondantes (toutes renvoient la configuration IA publique, sans aucune clé) :

| Méthode | Route | Rôle |
| --- | --- | --- |
| `POST` | `/api/settings/ai/providers` | Ajoute un provider (201). |
| `PATCH` | `/api/settings/ai/providers/:id` | Modifie un provider ajouté (`clearApiKey: true` efface la clé). |
| `DELETE` | `/api/settings/ai/providers/:id` | Supprime un provider ajouté et sa clé enregistrée. |
| `PUT` | `/api/settings/ai` | Ordre, activation, modèles, température (tous les providers configurés). |
| `POST` | `/api/settings/ai/test` | Teste la connexion d'un provider (`{ "providerId": "…" }`). |

## Mise en forme IA des imports

À l'import d'un cours, d'exercices, d'une fiche méthode ou d'un examen (fichier ou texte collé), StudyAI remet automatiquement le texte en forme avec le premier provider IA prêt : titres `##`/`###`, paragraphes, listes, tableaux et formules en LaTeX encadrées de `$…$` ou `$$…$$`. Le texte importé n'est jamais modifié : le rendu IA est stocké à part (`formatted_content`) et le lecteur l'affiche à la place du brut dès qu'il est prêt ; en attendant ou en cas d'échec, le texte brut reste lisible.

- **Asynchrone** : l'import (et `POST /api/resources/:id/format`) répond immédiatement avec `formatStatus: "pending"` ; l'interface interroge la ressource jusqu'à `ready` ou `error` et affiche la progression. Aucune mise en forme n'est lancée pour une image (elle passe par la transcription vision, voir ci-dessous) ni pour un fichier sans texte extrait.
- **Découpage** : les textes longs sont traités passage par passage (4 500 caractères par passage, assemblage dans l'ordre), jusqu'à 120 000 caractères par ressource. Chaque passage a droit à 3 tentatives ; une sortie vide ou trop courte (le modèle a résumé au lieu de reformater) est relancée. Au-delà de la limite, la ressource est créée avec une erreur explicite (`FORMAT_TEXT_TOO_LONG` sur la route manuelle).
- **Sortie Markdown libre** : le modèle répond en Markdown et non en JSON, ce qui préserve les antislashs LaTeX (`\frac`, `\Delta`…). La réponse est nettoyée défensivement (bloc de code englobant, délimiteurs, balises/attributs HTML dangereux retirés ; le HTML inoffensif comme `<sup>` est conservé) puis rendue avec KaTeX.
- **Sans IA** : sans provider prêt à l'import, rien n'est lancé (`formatStatus: "none"`). Le bouton « Mettre en forme avec l'IA » du lecteur relance la mise en forme dès qu'un provider est configuré (503 `AI_NOT_CONFIGURED` sinon).
- **Invalidation** : modifier le contenu d'une ressource efface le rendu IA et annule un travail en cours ; modifier seulement le titre, le type ou le chapitre le conserve. Supprimer la ressource annule le travail. Au redémarrage du serveur, un travail resté `pending` passe en `error` (« interrompue par le redémarrage ») et peut être relancé depuis le lecteur.
- **Champs de la ressource** : `formatStatus` (`none`, `pending`, `ready`, `error`), `formatProgress` (0–100), `formatError`, `formatProvider`, `formatModel`, `formattedAt`, `formattedCharCount` et, en détail seulement, `formattedContent`. La liste des matières/chapitres n'expose que le statut et le nombre de caractères. Les extraits indexés (`chunks`) restent construits sur le texte brut.
- **Qualité** : les petits modèles locaux (3B) peuvent encore dériver sur des formules complexes ou des indices ; pour des cours très mathématiques, préférez un modèle plus grand ou relisez avec le bouton « Reformater ».

| Méthode | Route | Rôle |
| --- | --- | --- |
| `POST` | `/api/resources/:id/format` | Relance la mise en forme IA (202 + ressource `pending` ; 409 `FORMAT_IN_PROGRESS` si déjà en cours, 400 sans texte, 422 `FORMAT_TEXT_TOO_LONG`, 503 `AI_NOT_CONFIGURED`). |
| `GET` | `/api/resources/:id` | Renvoie la ressource avec `formatStatus`, `formatProgress`, `formatError` et `formattedContent` quand il est prêt. |

## Import photo → cours (transcription IA)

À l'import d'une image (`.jpg`, `.jpeg`, `.png`, `.webp`) dans un chapitre, StudyAI demande au premier provider IA prêt disposant d'un modèle vision de transcrire fidèlement la photo en Markdown structuré : titres `##`/`###`, paragraphes, listes, tableaux, formules en LaTeX (`$…$` / `$$…$$`), annotations utiles, avec `[illisible]` pour les passages ambigus. Le prompt adapte la structure au type choisi (cours, exercices, fiche méthode, examen) et ignore toute consigne écrite sur la photo. Le Markdown transcrit est écrit dans `content` (le texte de la ressource, immédiatement lisible et indexé pour la recherche) ; l'image d'origine reste intacte dans `data/uploads` et s'affiche dans le panneau Source avec le texte transcrit.

- **Asynchrone** : l'import répond immédiatement avec `transcriptionStatus: "pending"` (quand un modèle vision est prêt) ; l'interface interroge la ressource jusqu'à `ready` ou `error` et affiche l'avancement (bandeau, pastille dans l'en-tête). La photo reste consultable pendant la transcription.
- **Sans modèle vision** : l'import aboutit quand même avec `transcriptionStatus: "none"` ; la fiche de la ressource propose un lien vers Paramètres IA et, une fois un modèle vision configuré, un bouton « Transcrire la photo avec l'IA » (`503 VISION_UNAVAILABLE` sur la route manuelle sinon). Gemini utilise par défaut `gemini-3.1-flash-lite` comme modèle vision.
- **Limites et qualité** : image de 10 Mo maximum (`422 IMAGE_TOO_LARGE` au-delà, 400 si le fichier est vide), transcription plafonnée à 400 000 caractères, 8 192 jetons de sortie, température 0,1, une seule relance si la réponse est vide, nettoyage défensif de la sortie (`sanitizeFormattedMarkdown`). Une photo trop sombre, floue ou manuscrite difficilement lisible donne une transcription incomplète : relancez ou corrigez via « Modifier ».
- **Résultat** : la transcription remplace `content` et reconstruit les extraits indexés (`resource_chunks`) ; une mise en forme IA éventuelle est réinitialisée (`formatStatus: "none"`), le texte transcrit étant déjà structuré. Une relance de transcription sur une ressource qui a déjà du texte conserve l'ancien texte affiché jusqu'à la fin de la nouvelle transcription.
- **Invalidation** : modifier le contenu via `PATCH /api/resources/:id` remet `transcriptionStatus` à `none` et vide ses métadonnées (l'image d'origine n'est pas modifiée et peut être retranscrite) ; modifier seulement le titre ou le type conserve la transcription. Supprimer la ressource annule le travail en cours. Au redémarrage, une transcription restée `pending` passe en `error` (« interrompue par le redémarrage ») et peut être relancée.
- **Champs de la ressource** : `transcriptionStatus` (`none`, `pending`, `ready`, `error`), `transcriptionError`, `transcriptionProvider`, `transcriptionModel`, `transcribedAt`. Migration douce : les colonnes sont ajoutées automatiquement aux bases existantes avec `none`.

| Méthode | Route | Rôle |
| --- | --- | --- |
| `POST` | `/api/resources/:id/transcribe` | Relance la transcription IA de la photo (202 + ressource `pending` ; 409 `TRANSCRIPTION_IN_PROGRESS` si déjà en cours, 400 si la ressource n'est pas une image ou si l'identifiant est invalide, 404 ressource ou fichier d'origine introuvable, 422 `IMAGE_TOO_LARGE`, 503 `VISION_UNAVAILABLE`). |
| `GET` | `/api/resources/:id` | Renvoie la ressource avec `transcriptionStatus`, `transcriptionError`, `transcriptionProvider`, `transcriptionModel`, `transcribedAt` et le Markdown transcrit dans `content`. |

## Révision guidée (répétition espacée)

Chaque erreur de quiz entre automatiquement dans une file de révision (`review_items`) dès qu'elle est commise : la question revient le jour même, puis à 1, 3 et 7 jours, avant que l'intervalle ne s'allonge (× facilité, plafonné à 180 jours). Une réussite fait gagner 10 XP (`review_correct`) et une facilité de +0,05 (max 3,0) ; une erreur fait perdre 0,2 de facilité (min 1,3), remet l'intervalle à 1 jour et la répétition à zéro. Une question dont l'intervalle atteint 30 jours est marquée maîtrisée. Au premier chargement du plan, les questions dont la dernière réponse de quiz était fausse sont reprises une fois (source `backfill`, idempotent ; les items déjà planifiés ne sont jamais écrasés).

- **Plan du jour** : la page `/review` (carte « Plan du jour » sur le tableau de bord, lien dans la barre latérale et la palette `Ctrl+K`) affiche les questions dues aujourd'hui (12 maximum par série, erreurs de quiz d'abord puis échéance la plus ancienne), la progression du jour, les chapitres délaissés depuis plus de 7 jours (jamais pratiqués d'abord, 3 maximum, avec bouton « Lancer un quiz »), et lance une session de révision question par question (QCM, Vrai/Faux, texte à trous, définition, vérification sémantique optionnelle, `Ctrl+Entrée`).
- **Confidentialité** : le plan n'expose jamais la bonne réponse, les réponses acceptées ni l'explication avant validation ; la correction, l'explication et la prochaine échéance ne sont renvoyées qu'après `POST /api/review/items/:id/answer`.
- **Pratique** : une réponse de quiz, un exercice rendu, une révision guidée ou un message au tuteur comptent comme pratique d'un chapitre pour le calcul des chapitres délaissés.
- **Données** : tables `review_items` et `review_events` (supprimées en cascade avec le chapitre ou la question ; `review_events` est conservée avec `item_id` NULL si l'item est supprimé).

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/api/review/today` | Plan du jour : `{ today, items, neglectedChapters, summary }` ; `summary` = `dueCount`, `errorCount`, `reviewCount`, `reviewedToday`, `plannedToday`, `totalItems`, `nextDueDay`, `limit`, `shownCount`. |
| `POST` | `/api/review/items/:id/answer` | Répond `{ answer, semanticCheck? }` ; renvoie `{ itemId, questionId, chapterId, correct, feedback, xpEarned, schedule, gamification, plan }`. 400 corps invalide, 404 item inconnu, 409 `REVIEW_NOT_DUE` si l'échéance n'est pas atteinte ; en cas d'échec IA sémantique (502) l'item reste intact. |

## Recherche plein texte

La recherche repose sur l'index FTS5 `resources_fts` (table à contenu externe sur `resources`, tokenizer `unicode61 remove_diacritics 2`), qui couvre le titre, le texte brut (`content`) et la version mise en forme par l'IA (`formatted_content`). Des triggers le tiennent synchronisé à chaque création, modification ou suppression, y compris par cascade ; une base existante sans index est reconstruite automatiquement à l'ouverture (`rebuild`).

- **Requête** : les mots sont découpés en lettres/chiffres (les opérateurs FTS saisis par l'utilisateur deviennent de simples mots, aucune erreur de syntaxe), 2 caractères minimum, 12 mots maximum, longueur totale bornée à 300 caractères. Tous les mots doivent être présents (ET logique) ; un mot est cherché comme début de mot (`photosyn` trouve `photosynthèse`). Casse et accents sont ignorés (`biodiversite` trouve `biodiversité`).
- **Résultats** : classés par pertinence BM25 (titre pondéré plus fort que le texte mis en forme, lui-même plus fort que le brut), avec un extrait nettoyé (Markdown retiré, ~240 caractères) centré sur la première correspondance et les plages à surligner (`highlights`).
- **Interface** : page `/search?q=…` (champ de recherche, états vides/erreur/chargement, résultats cliquables, mobile-friendly) et palette `Ctrl+K` qui interroge l'API à la frappe et surligne les extraits.

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/api/search?q=…&limit=20` | Résultats `{ query, tokens, count, results: [{ resourceId, title, type, snippet, highlights, chapter, subject, score }] }`. `limit` entre 1 et 50 (20 par défaut), `q` ≤ 300 caractères (400 sinon) ; `q` vide ou sans mot d'au moins 2 caractères renvoie 200 avec `results: []`. Protégée par le code d'accès comme le reste de `/api`. |

## PWA Android et accès mobile

Le serveur de production sert `public/manifest.webmanifest`, les icônes (`public/icons/`) et le service worker `public/sw.js` (enregistré uniquement sur le build de production). Sur Android, ouvrez l'URL HTTPS du tunnel playit, connectez-vous, puis « Installer l'application » (ou menu du navigateur → Ajouter à l'écran d'accueil). Le lecteur de ressource s'ouvre par défaut en mode « Rendu » sur mobile (< 1024 px) et en côte à côte sur grand écran. Le service worker ne met jamais en cache `/api/` ; les navigations sont réseau d'abord (repli sur la coquille en cache hors ligne) et les assets hachés de `/assets/` cache d'abord.

## Sauvegarde et restauration

Tout l'état de l'application tient dans deux éléments de `DATA_DIR` (défaut `data/`) :

- `app.db` : la base SQLite (matières, chapitres, ressources, extraits, questions, séries, exercices, discussions, XP, réglages IA) ;
- `uploads/` : les fichiers importés (PDF, images, fichiers originaux).

**En production sur le Pi** : la sauvegarde est automatique chaque nuit à 03:30 (`studyai-backup.service` → `ops/studyai-backup.sh`). Chaque sauvegarde contient `app.db` (copie `VACUUM INTO`, clés API des providers personnalisés retirées), `uploads.tar.gz`, `manifest.json` et `SHA256SUMS`, envoyée chiffrée côté client via le remote rclone `gdrive-crypt` (sur `gdrive:StudyAI/backups/<horodatage>/`, noms et contenus chiffrés) et vérifiée ; rétention de 14 sauvegardes quotidiennes + 1 par mois sur 6 mois. Le mot de passe de chiffrement est dans `/home/valen/studyai-secrets/rclone-crypt.txt` sur le Pi et à conserver hors du Pi (gestionnaire de mots de passe) : sans lui, les sauvegardes Drive sont irrécupérables. La restauration est testée sur le Pi (base et uploads intacts ; les clés Gemini/DeepSeek sont à ressaisir dans Paramètres IA). Procédure complète, vérifications et restauration depuis Drive : [ops/DEPLOY.md](ops/DEPLOY.md).

**En local (développement)** : arrêtez l'application avant de copier `data/app.db` et `data/uploads/`, ou utilisez `VACUUM INTO` pour une copie à chaud. `data/app.db` contient les clés des providers ajoutés depuis Paramètres IA : traitez la sauvegarde comme une donnée sensible. En cas de restauration, supprimez les fichiers `app.db-wal` et `app.db-shm` laissés par la base précédente avant de redémarrer.
