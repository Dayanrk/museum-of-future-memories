# Serveur MCP du Musée des Souvenirs du Futur

Serveur [MCP](https://modelcontextprotocol.io) en **lecture seule** qui donne à un agent IA (Claude, ChatGPT, Copilot…) accès aux 100 faits du musée : réussites réelles de 2006 à 2026 et « souvenirs du futur » imaginés de 2027 à 2046.

- Version : **0.1.0** · Révisions MCP servies : **2026-07-28** et **2025-11-25**
- Données : `site/contenu/faits.json`, lu à chaque appel et jamais modifié.
- Licence : [MIT](../LICENSE).

## Ce qu'il expose

| Élément | Nom | Pour quoi faire |
|---|---|---|
| Outil | `musee_chercher_faits` | Chercher des faits par mot-clé, thème, étage, années, nature réelle ou imaginée (paginé). |
| Outil | `musee_lire_faits` | Lire le contenu complet d'un à dix faits par leur numéro, avec lien et voisins. |
| Outil | `musee_proposer_parcours` | Choisir de 3 à 20 faits pour une visite, répartis sur les années. |
| Ressource | `musee://plan` | Plan du musée : étages, thèmes, numérotation, sens de « réel » et « imaginé ». |
| Prompt | `preparer_visite` | Préparer une visite adaptée à un public (classe, adultes…). |

Les trois outils sont annotés en lecture seule (`readOnlyHint: true`, `openWorldHint: false`). Chaque fait imaginé porte la mention « Souvenir du futur — fait imaginé, pas un événement réel. ».

## Installation

Prérequis : **Node.js ≥ 25**. Le serveur s'exécute directement en TypeScript, sans compilation, et utilise le modèle de permissions de Node.

```bash
cd mcp
npm install
npm test        # 58 tests
```

Dans les commandes ci-dessous, remplace `/CHEMIN/museum-of-future-memories` par le chemin absolu du dépôt sur ta machine.

### Claude Code

```bash
claude mcp add musee -e MUSEE_URL_SITE=http://127.0.0.1:5200/ -- node --permission --allow-fs-read=/CHEMIN/museum-of-future-memories/mcp --allow-fs-read=/CHEMIN/museum-of-future-memories/site/contenu/faits.json /CHEMIN/museum-of-future-memories/mcp/src/stdio.ts
```

### Claude Desktop, VS Code, Cursor (stdio)

Ajoute le bloc suivant à la configuration MCP de l'application. Pour Claude Desktop : Réglages › Développeur › Modifier la configuration.

```json
{
  "mcpServers": {
    "musee-souvenirs-futur": {
      "command": "node",
      "args": [
        "--permission",
        "--allow-fs-read=/CHEMIN/museum-of-future-memories/mcp",
        "--allow-fs-read=/CHEMIN/museum-of-future-memories/site/contenu/faits.json",
        "/CHEMIN/museum-of-future-memories/mcp/src/stdio.ts"
      ],
      "env": { "MUSEE_URL_SITE": "http://127.0.0.1:5200/" }
    }
  }
}
```

VS Code range ce bloc dans `.vscode/mcp.json`, sous la clé `servers` au lieu de `mcpServers`.

### Streamable HTTP

Pour un hôte qui se connecte par URL :

```bash
export MUSEE_MCP_JETON=$(openssl rand -hex 32)   # obligatoire, 32 caractères au moins
npm run start:http                               # http://127.0.0.1:8787/mcp
```

Le client doit envoyer `Authorization: Bearer <jeton>`. Avec Claude Code :

```bash
claude mcp add --transport http musee http://127.0.0.1:8787/mcp --header "Authorization: Bearer $MUSEE_MCP_JETON"
```

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `MUSEE_URL_SITE` | `http://127.0.0.1:5200/` | Adresse du site, pour les liens `index.html#fait-N` et les images. Par défaut, le serveur du musée (`cd serveur && npm start`). Une fois le site en ligne, mets son URL. |
| `MUSEE_FAITS` | `../site/contenu/faits.json` | Catalogue à lire. Si tu le changes, change aussi `--allow-fs-read`. |
| `MUSEE_APPELS_PAR_MINUTE`, `MUSEE_RAFALE` | 120, 40 | Limite de débit (par processus en stdio, par adresse en HTTP). |
| `MUSEE_MCP_JETON` | aucun | **Obligatoire en HTTP.** Jeton exigé dans `Authorization: Bearer`. |
| `MUSEE_MCP_HOTE`, `MUSEE_MCP_PORT` | `127.0.0.1`, `8787` | Adresse d'écoute HTTP. |
| `MUSEE_MCP_HOTES_AUTORISES` | noms locaux | Noms d'hôte acceptés dans `Host`. Obligatoire pour écouter ailleurs qu'en local (protection contre le DNS rebinding). |
| `MUSEE_MCP_ORIGINES_AUTORISEES` | origines locales | Origines de navigateur acceptées. |
| `MUSEE_LOG` | `info` | Niveau du journal (`debug`, `info`, `warn`, `error`). |
| `MUSEE_OTEL` | aucun | `console` : écrit un span OpenTelemetry par appel dans le journal. |

Une valeur invalide (URL, nombre, jeton trop court) arrête le serveur au démarrage avec un message qui dit quoi corriger.

## Permissions et données

- **Droits nécessaires :** lire `mcp/` et `site/contenu/faits.json`. Rien d'autre : `npm start` et les configurations ci-dessus lancent Node avec `--permission`, qui refuse toute écriture, toute autre lecture, tout processus enfant et, en stdio, tout accès réseau.
- **Aucun identifiant, aucune clé d'API**, aucun appel vers l'extérieur.
- **Aucun état entre les appels** : pas de session, pas de handle. Le curseur de pagination contient tout ce qu'il faut.

### Confidentialité

- **Données traitées :** le catalogue public du musée, et les arguments des appels (filtres, numéros).
- **Données conservées :** aucune par le serveur. Son journal technique, sur la sortie d'erreur, note pour chaque appel l'outil, les filtres (du mot-clé, seulement la longueur), l'issue et la durée. Il ne contient ni le texte cherché, ni adresse IP, ni donnée personnelle. Sa conservation dépend de l'application qui lance le serveur.
- **Comptes des visiteurs :** le serveur n'y a pas accès. Ils restent dans le navigateur de chaque visiteur.

## Compatibilité

| Élément | Statut (4 décembre 2026) |
|---|---|
| MCP 2026-07-28 | Testé : stdio, HTTP, en mémoire. |
| MCP 2025-11-25 (`initialize`) | Testé : stdio et en mémoire ; suite de conformité officielle (7 scénarios applicables réussis). |
| HTTP+SSE (2024) | Non servi (déprécié). |
| Claude Code 2.1 | Testé en stdio et en HTTP avec jeton (`tests/evals.ts`, `tests/clients-reels.ts`). |
| MCP Inspector 2.17 (CLI) | Testé en stdio et en HTTP avec jeton (`tests/clients-reels.ts`). |
| Serveur du musée (`serveur/`) | Testé : les liens et les images renvoyés s'ouvrent sur le site qu'il sert. |
| Claude Desktop, VS Code, Cursor | À tester. |
| macOS, Node 25.8 | Testé. Linux : CI prête (Node 25 et 26), pas encore exécutée. Windows : non testé. |

## Limites connues

- **Contenu non vérifié.** Les textes des faits réels n'ont pas encore de sources vérifiées : le serveur le dit à l'agent, mais une date ou un chiffre peut être faux.
- **Mot-clé littéral.** Tous les mots du mot-clé doivent figurer dans le fait : « Afrique » ne trouve pas « Guinée ».
- **Limite de débit par instance.** Derrière plusieurs instances HTTP, il faut une limite partagée à l'entrée.
- **Liens en local.** Avec la valeur par défaut, les liens pointent vers `127.0.0.1:5200` et ne s'ouvrent que si le serveur du musée tourne sur la même machine (`cd serveur && npm start`). Pour des liens partageables, il faut mettre le site en ligne et régler `MUSEE_URL_SITE`.
- **`--allow-net` expérimental.** Node 25 affiche un avertissement en mode HTTP (sur stderr, sans effet sur le protocole).

## Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| L'hôte ne voit aucun outil | Chemin relatif ou Node < 25 | Chemins absolus partout ; `node -v` doit afficher v25 ou plus. |
| `ERR_ACCESS_DENIED` dans le journal | `--allow-fs-read` ne couvre pas le catalogue | Ajoute le chemin de `faits.json` (ou de `MUSEE_FAITS`). |
| « Le catalogue du musée est momentanément illisible » | `faits.json` en cours d'écriture ou invalide | Réessaie ; vérifie le JSON du fichier. |
| HTTP : `MUSEE_MCP_JETON est obligatoire` | Jeton absent | `export MUSEE_MCP_JETON=$(openssl rand -hex 32)`. |
| HTTP : 403 `Invalid Host` ou `Invalid Origin` | Accès par un autre nom que localhost | Renseigne `MUSEE_MCP_HOTES_AUTORISES` ou `MUSEE_MCP_ORIGINES_AUTORISEES`. |
| HTTP : 429 | Limite de débit atteinte | Attends le délai de `Retry-After`, ou augmente `MUSEE_APPELS_PAR_MINUTE`. |

## Développement

| Commande | Effet |
|---|---|
| `npm test` | Tests unitaires, protocole, HTTP et sécurité. |
| `npm run verifier-types` | Vérification TypeScript. |
| `npm run audit` | Audit des dépendances. |
| `npm run sbom` | Nomenclature logicielle CycloneDX. |
| `bash tests/charge.sh` | Test de charge HTTP avec l'Inspector officiel, comparé à `tests/charge-reference.json`. |
| `node tests/evals.ts` | 10 évaluations par un agent Claude réel. Consomme des tokens sur ton compte. |
| `node tests/clients-reels.ts` | Bout en bout : site servi par `serveur/`, Inspector et Claude Code en stdio et en HTTP, liens vérifiés. `--sans-agent` pour ne pas consommer de tokens. |

Toute modification d'un nom, d'une description, d'un schéma ou d'une annotation d'outil fait échouer le test d'instantané (`tests/catalogue-outils.json`). C'est voulu : un changement de définition passe par une nouvelle version et une mise à jour du CHANGELOG. Après validation, on régénère l'instantané avec `MAJ_INSTANTANE=1 npm test`.

La démarche suivie et la preuve de chaque critère de qualité sont dans [`docs/mcp/`](../docs/mcp/), en particulier [`CONFORMITE.md`](../docs/mcp/CONFORMITE.md).
