# Musée des Souvenirs du Futur

Un musée numérique gratuit, réalisé pendant la **Nuit de l'Info 2026**, la nuit du 3 au 4 décembre 2026. Le sujet était un musée des réussites de l'humanité, ouvert à toutes et tous.

Le visiteur revient de 2046 et parcourt quarante ans de réussites, exposées dans un palais classique à la française de trois étages :

- **2006 à 2026** : de vraies réussites (sciences, santé, planète, technologies) ;
- **2027 à 2046** : des « souvenirs du futur » imaginés, toujours signalés comme fictifs.

Le projet comprend :

- un site web sans framework ;
- un serveur Node sans dépendance pour les comptes visiteurs ;
- un serveur [MCP](https://modelcontextprotocol.io) qui permet à un assistant IA d'explorer le musée ;
- le modèle 3D du bâtiment, construit par scripts dans Blender.

---

## Lancer le projet

**Prérequis :** [Node.js](https://nodejs.org) **25** ou plus récent (Node 24 suffit pour le site seul) et un navigateur récent. Il n'y a rien d'autre à installer.

```bash
./lancer.sh
```

Puis ouvrir **<http://127.0.0.1:5200>**. `Ctrl+C` arrête tout.

| Commande | Ce qu'elle lance |
|---|---|
| `./lancer.sh` | Le site et l'API des comptes visiteurs sur `http://127.0.0.1:5200`. |
| `./lancer.sh mcp` | Pareil, plus le serveur MCP en HTTP sur `http://127.0.0.1:8787/mcp`. Le script affiche le jeton d'accès et la commande pour l'essayer. |
| `./lancer.sh tests` | Tous les tests automatiques : 28 pour le serveur du site, 58 pour le serveur MCP. |

Si le port est déjà pris : `MUSEE_PORT=5300 ./lancer.sh`.

<details>
<summary>Sans le script (Windows, ou pour lancer chaque partie à la main)</summary>

```bash
# Le site et les comptes visiteurs : aucune dépendance à installer
cd serveur
npm start                  # http://127.0.0.1:5200

# Les tests du serveur du site
cd serveur
npm test

# Le serveur MCP : les dépendances s'installent une seule fois
cd mcp
npm ci
npm test
npm start                  # en stdio, pour un client MCP comme Claude Desktop ou Claude Code

# Le site seul, sans comptes sur le serveur (ils restent alors dans le navigateur)
python3 -m http.server 5173 --directory site
```

</details>

La base des comptes se crée toute seule dans `serveur/donnees/musee.sqlite`. Ce dossier est exclu de git, car il contient des données personnelles.

---

## Parcours de démonstration

Quelques minutes suffisent pour tout voir :

1. **L'accueil** (`index.html`) montre le musée au crépuscule, en plein écran. **Cliquer sur la porte** déclenche une courte vidéo d'entrée vers le hall, sans changer de page.
2. Dans le hall, **« Commencer la visite »** ouvre la vitrine des **100 faits**, un par un. Chaque fait est présenté comme un trophée : la maquette de l'objet sur un socle, et à côté son cartel (numéro, salle, titre, lieu, année, texte). On passe d'un fait à l'autre avec les flèches **← →**, et **Échap** ramène au hall. L'adresse suit le fait (`#fait-12`) : on peut la partager.
3. Les faits 65 à 100 portent la mention **« Souvenir du futur — fait imaginé »**.
4. **Créer un compte** est facultatif : la visite reste libre. Le compte garde les réglages d'accessibilité, la progression (on reprend au dernier fait vu), les favoris et un **billet souvenir**. Tout cela se retrouve dans l'espace visiteur (`compte.html`).
5. **Accessibilité :** un questionnaire de besoins règle le site (« je vois mal », « les mouvements me gênent »…), sans enregistrer les réponses. On peut aussi choisir les réglages un par un :
   - contraste renforcé ;
   - aucune animation ;
   - police très lisible ;
   - repère de focus très visible ;
   - lecture à voix haute ;
   - mode texte ;
   - taille du texte.
6. `visite.html` propose la visite du 1er étage en photos, avec un mode texte qui liste toutes les pièces.
7. En bas de chaque page : **mentions légales**, **politique de confidentialité** et **cookies et stockage** (`mentions-legales.html`, `confidentialite.html`). La seconde montre en direct ce que le musée a écrit dans le navigateur et permet de tout effacer.

---

## Architecture

```
                        navigateur
                            │  HTTP, même origine
                            ▼
   serveur/  (node:http, node:sqlite, node:crypto, aucune dépendance)
      ├── /api/…  comptes, sessions, réglages, progression, favoris ──► donnees/musee.sqlite
      └── /…      fichiers du site ──────────────────────────────────► site/
                                                                          │
   site/contenu/faits.json  ◄── source unique des 100 faits ──────────────┤
                            ▲                                             │
   mcp/  (serveur MCP, lecture seule) ─── lit faits.json, renvoie des liens vers le site
                            ▲
                 assistant IA (Claude, ChatGPT, Copilot…)

   blender/  (scripts Python) ──► museum.blend ──► images de site/assets/
```

**Choix structurants :**

- **Pas de framework ni d'étape de construction.** Le site est en HTML, CSS et JavaScript simples ; les serveurs sont en TypeScript, exécuté directement par Node (suppression des types), et `tsc` ne sert qu'à vérifier les types. N'importe quel fichier se lit et se modifie sans chaîne d'outils.
- **Une seule source pour le contenu.** `site/contenu/faits.json` est lu par la vitrine du site comme par le serveur MCP.
- **Amélioration progressive des comptes.** `site/compte.js` expose une seule API (`window.Musee`). Au chargement, il détecte le serveur : si `/api/session` répond, les comptes sont sur le serveur ; sinon, le site garde le compte dans le navigateur (`localStorage`). Les pages n'ont pas à le savoir.
- **Le serveur du site n'a aucune dépendance npm.** Il n'utilise que les modules intégrés de Node : `node:http`, `node:sqlite` et `node:crypto`.

---

## Organisation du dépôt

| Dossier ou fichier | Contenu |
|---|---|
| [`site/`](site/) | Le site : pages, styles, scripts, images et vidéos (`assets/`), contenu des faits (`contenu/faits.json`). `_v1/` et `_v2/` sont d'anciennes versions de l'accueil, gardées pour mémoire. |
| [`serveur/`](serveur/) | Le serveur du site et de l'API des comptes, avec ses tests. Détails : [`serveur/README.md`](serveur/README.md). |
| [`mcp/`](mcp/) | Le serveur MCP, avec ses tests. Détails : [`mcp/README.md`](mcp/README.md). |
| [`docs/mcp/`](docs/mcp/) | La démarche suivie pour le serveur MCP et la preuve de chacun des 50 critères de qualité (`CONFORMITE.md`). |
| [`docs/rgpd/`](docs/rgpd/) | La mise en conformité RGPD : inventaire technique, corrections, grille d'audit, visite témoin (`README.md`) et registre des traitements (`registre.md`). |
| [`docs/`](docs/) | Les listes de faits proposées et validées : 2006–2026 et 2026–2046. |
| [`blender/`](blender/) | Les scripts qui construisent et rendent le modèle 3D, avec des aperçus de contrôle (`apercus/`). Les fichiers `*_v1_*`, `*_v2_*`… sont des étapes antérieures, gardées pour mémoire. |
| `museum.blend` | Le modèle 3D du palais. |
| [`outils/`](outils/) | Scripts Python d'appoint : saisie des faits, planches de contrôle, raccord des vidéos de transition. |
| `lancer.sh` | Lancement en une commande. |
| `.github/workflows/` | Intégration continue : types et tests du serveur du site (`serveur.yml`) et du serveur MCP (`mcp.yml`). |

---

## Guide de lecture du code

Pour comprendre le projet en lisant peu de fichiers, dans cet ordre :

| Fichier | Ce qu'on y voit |
|---|---|
| `site/index.html` | La page unique de l'accueil : façade, hall, vidéo de transition et vitrine des faits, empilés en plans. |
| `site/accueil.js` | Le passage d'un lieu à l'autre par vidéo, sans changer de page, avec l'historique du navigateur (`#hall`) et le respect de `prefers-reduced-motion`. |
| `site/vitrine.js` | La visite par faits : chargement de `faits.json`, navigation au clavier, adresse `#fait-N`. |
| `site/compte.js` | La couche compte et accessibilité : réglages appliqués avant l'affichage (chargé sans `defer`), mode serveur ou mode local, questionnaire de besoins. |
| `serveur/src/api.ts` | Les routes de l'API et leurs protections (sessions, CSRF, débit). |
| `serveur/src/base.ts` | Le schéma SQLite et la minimisation des données. |
| `serveur/src/validation.ts` | La validation de toutes les entrées. |
| `mcp/src/serveur.ts` | Les trois outils, la ressource et le prompt du serveur MCP. |
| `mcp/src/catalogue.ts` | La lecture sûre de `faits.json`, la recherche et la pagination sans état. |
| `blender/build_museum.py` | La construction du palais par script ; il appelle `facades_xvii.py`, `etages.py`, `interieur_etage.py` et `faits.py`. |

---

## Serveur du site et comptes visiteurs

Le dossier `serveur/` sert le site et une API JSON sous `/api` : inscription, connexion, réglages, progression, favoris, changement de mot de passe, export et suppression des données.

- **Mots de passe** hachés avec scrypt (N = 2^15, r = 8, p = 3), avec un temps de réponse identique que l'adresse existe ou non.
- **Sessions :** jeton aléatoire de 256 bits dans un cookie `HttpOnly` et `SameSite=Lax`. La base n'en garde que l'empreinte SHA-256.
- **Protections :** contre le CSRF (contrôle de l'en-tête `Origin` et corps JSON obligatoire) et contre l'abus (limitation de débit). Toutes les entrées sont validées et toutes les requêtes SQL sont paramétrées.
- **RGPD :** seules les données nécessaires sont gardées. Le visiteur peut exporter, corriger et supprimer ses données ; un compte sans visite pendant 2 ans est supprimé automatiquement. Les réponses au questionnaire de besoins, qui seraient des données de santé, ne sont jamais envoyées. Aucun tiers : polices hébergées avec le site, `Content-Security-Policy: default-src 'self'`, aucun traceur soumis à consentement, donc aucun bandeau. Démarche complète : [`docs/rgpd/`](docs/rgpd/).
- **Tests :** 38 tests de bout en bout, sur un vrai serveur avec une base en mémoire, dont des vérifications RGPD sur les fichiers du site.

Détails, liste des routes et réglages : [`serveur/README.md`](serveur/README.md).

## Serveur MCP

Le dossier `mcp/` permet à un assistant IA d'utiliser le musée. Il est en **lecture seule** et expose :

- trois outils : chercher des faits, lire des faits, proposer un parcours de visite ;
- une ressource : le plan du musée ;
- un prompt : préparer une visite pour un public donné.

Il signale toujours les faits imaginés comme fictifs, et ses liens ouvrent les faits sur le site.

- **Construction :** avec le SDK officiel (TypeScript, révisions MCP 2026-07-28 et 2025-11-25), en stdio et en Streamable HTTP. Le mode HTTP exige un jeton.
- **Sandbox :** il s'exécute sous le modèle de permissions de Node : il ne peut lire que son code et `faits.json`, sans écriture, sans réseau en stdio et sans processus enfant.
- **Tests :**
  - 58 tests automatiques et la suite de conformité officielle ;
  - un test de charge ;
  - 10 évaluations par un vrai agent, toutes réussies ;
  - des tests de bout en bout avec l'Inspector officiel et Claude Code, contre le site servi par `serveur/`.
- **Démarche :** il a été conçu à partir d'un référentiel de 50 critères de qualité tirés de la spécification MCP, d'Anthropic, d'OpenAI, de l'OWASP et de travaux de recherche. La preuve de chaque critère est dans [`docs/mcp/CONFORMITE.md`](docs/mcp/CONFORMITE.md).

Installation dans un client MCP : [`mcp/README.md`](mcp/README.md).

## Le bâtiment (Blender)

Le palais est modélisé dans **Blender 5.3** (`museum.blend`) : un grand palais carré de trois étages autour d'un jardin, avec des façades de style Grand Siècle. Il compte quatre ailes thématiques (Planète, Santé, Sciences, Technologies & IA) et 100 emplacements numérotés dans l'ordre de la visite.

Tout est construit et rendu par des scripts Python (`blender/`), lancés en arrière-plan sans modifier le fichier `.blend` :

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/photos_etage.py
```

| Script | Rôle |
|---|---|
| `build_museum.py` | Reconstruit toute la maquette ; il appelle `facades_xvii.py`, `etages.py`, `interieur_etage.py` et `faits.py`. |
| `etages.py`, `panneau_etages.py` | Range la maquette par étage, et ajoute dans Blender un panneau pour voir un étage en coupe (touche N). |
| `rendu_accueil.py`, `rendu_entree.py` | Rendent l'image de l'accueil et celle du hall. |
| `photos_etage.py`, `photos_parcours.py` | Rendent les photos de la visite. |
| `rendu_plan_faits.py` | Rend les plans vus de haut, avec l'emplacement des 100 faits. |

Les scripts de `outils/` sont facultatifs. Ils demandent Python 3 avec Pillow, et pour `raccorder_transition.py`, ffmpeg, numpy, scipy et scikit-image.

## Outils d'IA utilisés

- **Images et vidéos.** Les images de l'accueil, du hall et des 100 objets partent de rendus Blender, retravaillés par des modèles génératifs (Higgsfield) pour un rendu de maquette d'architecte. Les vidéos de transition ont été générées de la même façon, puis recalées sur les images fixes par `outils/raccorder_transition.py`. Les essais sont dans `site/assets/reel/` et `site/assets/trophees/essais/`.
- **Code.** Une partie du code et de la documentation a été écrite avec l'aide d'un assistant de programmation, Claude Code.
- **Textes des faits.** Les textes des faits 2006–2024 ont été rédigés avec l'aide de l'IA et restent à vérifier (voir les limites ci-dessous).

---

## Limites connues

- **Contenu à vérifier.** Les textes des faits réels n'ont pas encore de sources. Seuls les faits de 2025 et 2026 ont été vérifiés sur le web (`docs/liste-faits-2006-2026.md`).
- **Site non mis en ligne.** Il tourne en local. Les liens renvoyés par le serveur MCP pointent donc vers `127.0.0.1`.
- **Pas de mot de passe oublié :** il faudrait envoyer des e-mails, ce que le serveur ne fait pas.
- **Limite de débit par processus.** Les compteurs vivent en mémoire : avec plusieurs instances, il faudrait un reverse proxy.
- **Données personnelles hors de portée du MCP.** Le serveur MCP n'a pas accès aux comptes. Il faudrait lui ajouter une autorisation OAuth (voir `docs/mcp/SUGGESTIONS.md`).
- **`lancer.sh` est un script bash** (macOS, Linux). Sous Windows, il faut suivre les commandes manuelles plus haut.

## Licence

[MIT](LICENSE).
