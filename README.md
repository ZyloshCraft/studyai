# StudyAI — révision assistée par IA, 100 % locale

Application web locale de révision : organisez vos cours en **matières → chapitres → ressources**, lisez-les côte à côte avec leur source (Markdown, LaTeX, code), et entraînez-vous avec l'IA :

- **mise en forme IA à l'import** : le texte brut (PDF ou collé) est remis en forme automatiquement en Markdown propre et formules LaTeX quand un provider IA est prêt, avec repli sur le texte brut sinon ;
- **QCM & Vrai/Faux** corrigés avec explication, en correction immédiate ou en fin de série ;
- **textes à trous & définitions** avec tolérance casse/accents/espaces et vérification sémantique optionnelle ;
- **exercices d'application** notés sur 20 avec barème point par point, copie texte ou photo de brouillon, et exercice de remédiation ciblé sur vos erreurs ;
- **tuteur contextuel** ancré dans le chapitre ou une ressource, en mode explication ou indice (socratique), avec conversion d'une réponse en question de quiz ;
- **gamification sobre** : XP, niveaux, série de jours.

L'interface et les contenus générés sont intégralement en français. La bibliothèque, les imports et la lecture fonctionnent sans aucun provider IA ; l'IA s'active dès qu'un provider est configuré.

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
#    Renseignez au moins une clé API dans .env (voir plus bas),
#    ou laissez vide pour utiliser la bibliothèque sans IA.
#    D'autres providers (Google Gemini, DeepSeek, OpenAI, Groq, Ollama local,
#    LM Studio…) s'ajoutent ensuite directement depuis Paramètres IA (page /settings).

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
| `npm start` | Lance uniquement le serveur API (sans Vite ; le frontend compilé dans `dist/` est à servir par votre propre hébergement statique). |
| `npm test` | Tests backend (`node --test`, mock IA local, aucun appel réseau). |
| `npm run db:verify` | Vérifie le schéma (contraintes, clés étrangères, cascades, trigger, transactions) et l'intégrité du seed. |

## Ports utilisés

| Service | Adresse par défaut | Surcharge |
| --- | --- | --- |
| Frontend (Vite) | `http://127.0.0.1:5173` | `--port` en ligne de commande (`npm run dev:web -- --port 5174`) |
| Backend (Express + SQLite) | `http://127.0.0.1:8790` | `PORT` dans `.env` (et `HOST`, défaut `127.0.0.1`) |
| Proxy API de Vite | `/api` → `http://127.0.0.1:8790` | `VITE_API_PROXY_TARGET` (variable d'environnement de lancement de Vite) |

Le backend n'écoute que sur `127.0.0.1` par défaut ; si vous changez `PORT`, pensez à définir `VITE_API_PROXY_TARGET` en conséquence pour le proxy de développement.

## Configuration `.env`

Les clés et URL de base des 4 providers intégrés sont lues dans `.env` (fichier ignoré par Git). `.env.example` sert de modèle et ne contient aucun secret. **Ne commitez jamais `.env`.** Les providers que vous ajoutez depuis Paramètres IA se configurent, eux, entièrement dans l'interface (voir la section suivante).

```dotenv
# Ordre de priorité des providers (du plus prioritaire au moins prioritaire)
AI_PROVIDER_ORDER=openrouter,mistral,github,ollama

# 1. OpenRouter (principal)
OPENROUTER_ENABLED=true
OPENROUTER_API_KEY=
OPENROUTER_MODEL=google/gemma-4-26b-a4b-it:free
OPENROUTER_FALLBACK_MODELS=z-ai/glm-5.3:free,google/gemma-4-31b-it:free,particle-ai/particle-1:free,recursive/flint-v1.1:free,prime-intellect/intellect-4:free,liquid/lfm-3-1.7b:free,nvidia/nemotron-3.5-lightning:free
OPENROUTER_VISION_MODEL=nvidia/nemotron-3.5-super-vl:free

# 2. Mistral (secours)
MISTRAL_ENABLED=true
MISTRAL_API_KEY=
MISTRAL_MODEL=mistral-small-latest
MISTRAL_VISION_MODEL=pixtral-large-2411

# 3. GitHub Models (retiré le 30 juillet 2026 — laissé désactivé)
GITHUB_ENABLED=false
GITHUB_TOKEN=
GITHUB_MODEL=gpt-4.1-mini

# 4. Ollama (local, aucune clé)
OLLAMA_ENABLED=false
OLLAMA_BASE_URL=http://localhost:11434/v1
OLLAMA_MODEL=llama3.1:8b
```

| Provider | Clé dans `.env` | URL par défaut | Modèle par défaut |
| --- | --- | --- | --- |
| OpenRouter | `OPENROUTER_API_KEY` | `https://openrouter.ai/api/v1` | `google/gemma-4-26b-a4b-it:free` |
| Mistral | `MISTRAL_API_KEY` | `https://api.mistral.ai/v1` | `mistral-small-latest` |
| GitHub Models | `GITHUB_TOKEN` | `https://models.github.ai/inference` | `gpt-4.1-mini` (service retiré le 30 juillet 2026, désactivé par défaut) |
| Ollama (local) | aucune | `http://localhost:11434/v1` | `llama3.1:8b` |

Autres réglages utiles : `AI_TIMEOUT_MS` (délai avant bascule, 120 000 ms par défaut), `AI_JSON_RETRIES` (nouvelles tentatives si le JSON est invalide, 2 par défaut), `AI_TEMPERATURE` (0,3 par défaut), `*_VISION_MODEL` (images et documents longs), `*_MAX_INPUT_TOKENS` (budget d'entrée par provider), `DATA_DIR` (dossier des données, `data` par défaut).

**Ordre de failover** : à chaque génération, les providers sont essayés dans l'ordre de `AI_PROVIDER_ORDER` (seuls ceux activés et prêts comptent). Chez OpenRouter, si le modèle principal échoue vite (429, 5xx, réponse vide ou illisible), les modèles de `OPENROUTER_FALLBACK_MODELS` sont essayés dans l'ordre en partageant le même budget de temps (`AI_TIMEOUT_MS`). Ensuite — erreur réseau, délai dépassé, HTTP ou JSON invalide après `AI_JSON_RETRIES` — l'application bascule automatiquement vers le provider suivant. Le badge affiché sur la génération indique le provider réellement utilisé, avec la mention **SECOURS** si un modèle ou un provider de secours a répondu après un échec.

> **À savoir** : au premier `npm run seed`, l'ordre, l'activation, les modèles et la température issus de `.env` sont copiés dans SQLite (table `settings`, clé `ai`) et deviennent modifiables dans **Paramètres IA** (page `/settings`). Ensuite, ces valeurs-là font foi : les modifier dans `.env` ne suffit pas — passez par Paramètres IA, ou lancez `npm run db:reset` pour repartir des valeurs de `.env`. Pour les **4 providers intégrés**, les clés API, URL de base et budgets de tokens restent toujours lus dans `.env`.

## Ajouter un provider IA (local ou distant)

La page **Paramètres IA** (`/settings`) permet d'ajouter, modifier ou supprimer des providers en plus des 4 intégrés : **Google Gemini**, **DeepSeek**, **OpenAI**, **Groq**, **Ollama local**, **LM Studio**, **llama.cpp** ou toute autre API compatible OpenAI. Le bouton « Ajouter un provider » ouvre une fenêtre avec des modèles prédéfinis ; tous les champs (nom, URL de base, modèle principal, clé API, modèle vision, contexte max, modèles de secours, sortie JSON structurée) restent modifiables.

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

- **Asynchrone** : l'import (et `POST /api/resources/:id/format`) répond immédiatement avec `formatStatus: "pending"` ; l'interface interroge la ressource jusqu'à `ready` ou `error` et affiche la progression. Aucun appel IA n'est fait pour une image ou un fichier sans texte extrait.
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

## Option Ollama (100 % local)

Ollama permet de faire tourner l'IA sur votre machine, sans clé ni compte.

1. Installez Ollama depuis <https://ollama.com/download> (l'application écoute sur `http://localhost:11434`).
2. Téléchargez un modèle léger :

   ```powershell
   ollama pull llama3.2:3b      # ~2 Go, suffisant pour QCM, textes à trous, corrections simples
   # ou le modèle par défaut de .env.example :
   ollama pull llama3.1:8b
   # optionnel, pour corriger les photos de brouillon :
   ollama pull llava:7b
   ```

3. Activez Ollama :
   - sur une base **existante** : page **Paramètres IA** → activez Ollama et, si besoin, remontez-le dans l'ordre d'activation ;
   - ou dans `.env` avant un `npm run seed` / `npm run db:reset` :

     ```dotenv
     OLLAMA_ENABLED=true
     OLLAMA_BASE_URL=http://localhost:11434/v1
     OLLAMA_MODEL=llama3.2:3b
     OLLAMA_VISION_MODEL=llava:7b
     ```

   Si la base est déjà seedée et que vous modifiez le modèle Ollama dans `.env`, renseignez-le plutôt dans Paramètres IA → Ollama → « Modèle principal » (ou réinitialisez avec `npm run db:reset`).

## Sauvegarde et restauration

Tout l'état de l'application tient dans deux éléments de `data/` :

- `data/app.db` : la base SQLite (matières, chapitres, ressources, extraits, questions, séries, exercices, discussions, XP, réglages IA) ;
- `data/uploads/` : les fichiers importés (PDF, images, fichiers originaux).

**Sauvegarde** (arrêtez d'abord l'application pour un fichier `app.db` cohérent) :

```powershell
# Application arrêtée
Copy-Item data\app.db C:\Sauvegardes\studyai\app.db
Copy-Item data\uploads C:\Sauvegardes\studyai\uploads -Recurse
```

**Restauration** (application arrêtée) :

```powershell
Copy-Item C:\Sauvegardes\studyai\app.db data\app.db -Force
Remove-Item data\app.db-wal, data\app.db-shm -ErrorAction SilentlyContinue
Remove-Item data\uploads -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item C:\Sauvegardes\studyai\uploads data\uploads -Recurse
```

Puis relancez `npm run dev`. Les clés des providers intégrés ne sont pas dans `data/` (elles restent dans `.env`, à conserver de votre côté). En revanche, **`data/app.db` contient les clés des providers ajoutés depuis Paramètres IA** : traitez la sauvegarde de la base comme une donnée sensible. En cas de restauration, supprimez les éventuels fichiers `data/app.db-wal` et `data/app.db-shm` laissés par la base précédente.
