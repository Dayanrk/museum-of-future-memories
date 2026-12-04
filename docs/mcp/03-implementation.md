# Étape 3 — Implémentation du serveur MCP du musée

Code : dossier [`mcp/`](../../mcp/). Le catalogue implémenté est celui validé le 4 décembre 2026 (`02-conception.md`). Le test d'instantané `tests/catalogue-outils.json` empêche toute dérive silencieuse de ses noms, descriptions, schémas et annotations.

## Socle vérifié avant d'écrire le code

- **Spécification :** révision 2026-07-28, la plus récente (protocole sans état, `server/discover`, en-têtes `Mcp-Method`/`Mcp-Name`).
- **SDK :** officiel v2, de niveau 1 : `@modelcontextprotocol/server` 2.4.0 et `@modelcontextprotocol/node` 2.1.2, épinglés à la version exacte. Il implémente la révision 2026-07-28 et sert aussi les clients 2025 depuis la même fabrique. Documentation lue sur `ts.sdk.modelcontextprotocol.io/v2`.
- **TypeScript sans compilation :** Node exécute directement les fichiers `.ts` (suppression des types). Node ≥ 25 est requis pour le modèle de permissions avec `--allow-net` (critère 17). `npm run verifier-types` lance `tsc` pour la vérification.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/catalogue.ts` | Lecture de `site/contenu/faits.json` : validation, nettoyage, cache invalidé quand le fichier change, repli sur la dernière version valide. Recherche, curseur, sélection du parcours, plan du musée. |
| `src/serveur.ts` | Fabrique `creerServeur` : les 3 outils, la ressource `musee://plan`, le prompt `preparer_visite`, les instructions, les capacités et les indications de cache. Enveloppe commune des outils : débit, annulation, journal d'audit, erreurs sans détail technique. |
| `src/stdio.ts` | Point d'entrée stdio (`serveStdio`). |
| `src/http.ts` | Point d'entrée Streamable HTTP (`createMcpHandler`), avec en façade : contrôle Host/Origin, limite de débit par adresse, taille maximale des requêtes, délais, `/sante`. |
| `src/journal.ts` | Journal JSON sur stderr ; résumé des arguments sans texte libre. |
| `src/limiteur.ts` | Seau à jetons. |
| `src/telemetrie.ts` | Traces OpenTelemetry facultatives (`MUSEE_OTEL=console`). |
| `tests/` | 58 tests (`npm test`) et deux catalogues de test. |

## Lancer le serveur

```bash
cd mcp
npm install
npm start              # stdio, pour Claude Desktop ou Claude Code (Node --permission : lecture seule)
MUSEE_MCP_JETON=$(openssl rand -hex 32) npm run start:http   # Streamable HTTP sur http://127.0.0.1:8787/mcp
npm test
```

Exemple de configuration pour un hôte en stdio, avec des chemins absolus :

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

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `MUSEE_FAITS` | `../site/contenu/faits.json` (relatif à `mcp/src/`) | Catalogue à lire. |
| `MUSEE_URL_SITE` | `http://127.0.0.1:5200/` | Base des liens `index.html#fait-N` et des images. Port 5173 à l'origine ; 5200 depuis que le serveur du musée (`serveur/`) sert le site. |
| `MUSEE_APPELS_PAR_MINUTE`, `MUSEE_RAFALE` | 120, 40 | Limite de débit (par processus en stdio, par adresse en HTTP). |
| `MUSEE_MCP_HOTE`, `MUSEE_MCP_PORT` | `127.0.0.1`, `8787` | Adresse d'écoute en HTTP. |
| `MUSEE_MCP_HOTES_AUTORISES` | vide = noms locaux | Noms d'hôte acceptés dans `Host`. **Obligatoire** pour écouter ailleurs qu'en local : sinon le serveur refuse de démarrer. |
| `MUSEE_MCP_ORIGINES_AUTORISEES` | vide = origines locales | Origines de navigateur acceptées. |
| `MUSEE_MCP_JETON` | aucun | **Obligatoire en HTTP** (32 caractères au moins) : jeton à envoyer dans `Authorization: Bearer`. |
| `MUSEE_LOG` | `info` | Niveau du journal (`debug`, `info`, `warn`, `error`). |
| `MUSEE_OTEL` | vide | `console` : écrit un span par appel d'outil dans le journal. |

## Décisions prises pendant l'implémentation

- **Capacités sans `listChanged`.** Le SDK annonce `listChanged: true` par défaut. Le serveur le désactive : ses listes ne changent jamais pendant qu'il tourne, et toute nouvelle définition passe par une nouvelle version (critères 16 et 30).
- **Mot-clé.** Tous les mots du mot-clé doivent figurer dans le fait. La description du paramètre le précise ; la description de l'outil validée reste inchangée.
- **Traces.** La version 2.4.0 du SDK n'émet pas encore de spans elle-même. Le serveur crée donc ses propres spans `tools/call <outil>`, rattachés au `traceparent` reçu dans `params._meta`, sans y mettre les arguments.
- **Limite de débit en processus.** Elle suffit pour une instance unique. Derrière plusieurs instances, il faudra une limite partagée à l'entrée, par exemple dans un reverse proxy.

## Matrice de compatibilité

| Élément | Statut au 4 décembre 2026 |
|---|---|
| Révision 2026-07-28 | Testée : stdio, HTTP et en mémoire (`tests/protocole.test.ts`, `tests/http.test.ts`). |
| Révision 2025-11-25 (`initialize`) | Testée en stdio et en mémoire. |
| Transport HTTP+SSE (2024) | Non servi : déprécié, et absent du SDK v2. |
| macOS, Node 25.8 | Testé. |
| Linux, Windows | Non testés : rien de propre à un système dans le code. |
| Claude Desktop, Claude Code, VS Code | À tester dans chaque hôte (étape 5). |

## Porte de sortie

Le 4 décembre 2026, en local :

- **stdio, deux révisions.** Le serveur démarre en stdio en 2026-07-28 comme en 2025-11-25. Il expose exactement les 3 outils du catalogue, et chaque outil, la ressource et le prompt ont été appelés avec succès sur le vrai catalogue :
  - recherche « Santé 2010–2015 » : faits 4, 5, 8, 9, 10, 11 ;
  - lecture : faits 12 et 71, avec leurs voisins ;
  - parcours Planète : 6 faits.
- **HTTP.** `/sante` répond `ok` avec 100 faits. Une Origin ou un Host étrangers reçoivent 403, un GET sur `/mcp` reçoit 405, des en-têtes contraires au corps reçoivent 400 (`-32020`).
