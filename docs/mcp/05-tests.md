# Étape 5 — Tests du serveur MCP du musée

Tous les résultats ci-dessous ont été obtenus le 4 décembre 2026, sur macOS avec Node 25.8.1. Les commandes se lancent depuis `mcp/`.

## Tests automatiques : 58 sur 58

Commande : `npm test`.

| Fichier | Tests | Ce qu'ils couvrent |
|---|---|---|
| `tests/outils.test.ts` | 21 | Les 3 outils, la ressource et le prompt : filtres, accents, pagination et curseur, formats, erreurs correctives, voisins, mention des faits imaginés, nettoyage du contenu, images. |
| `tests/protocole.test.ts` | 16 | Révisions 2026-07-28 et 2025-11-25, capacités exactes, `resultType`, indications de cache, **instantané du catalogue validé**, métadonnées sans consigne cachée, catalogue cassé, pureté de stdout, arrêt quand stdin se ferme, spans OpenTelemetry rattachés au `traceparent`. |
| `tests/http.test.ts` | 14 | Client réel sur `/mcp`, `/sante`, 404, Origin et Host étrangers (403), 405, en-têtes contraires au corps (400, `-32020`), 413, limite de débit (429 et stdio), refus d'écouter hors de la machine. |
| `tests/securite.test.ts` | 7 | Fonctionnement sous `--permission` ; écriture, autre lecture, processus et réseau refusés ; jeton HTTP obligatoire. |

Les tests tournent sur un petit catalogue de test (`tests/donnees/`), pour ne pas dépendre du contenu du musée, qui évolue. Un test vérifie aussi que le vrai `faits.json` se lit en entier.

## Suite de conformité officielle

Commande : `@modelcontextprotocol/conformance` 0.1.16, révision 2025-11-25.

- **Résultat : réussie** (code de sortie 0), avec 7 scénarios réussis : `server-initialize`, `ping`, `tools-list`, `resources-list`, `prompts-list`, et les 2 contrôles de `dns-rebinding-protection`.
- **Échecs attendus :** les 23 autres scénarios visent un serveur de démonstration (outils `test_*`, ressources `test://…`) ou des fonctions dépréciées ou non déclarées (sampling, logging, complétion, abonnements). Chaque échec est un « introuvable » ou un `-32601`, aucun n'est un défaut du protocole. La liste et ses raisons sont dans `tests/conformite-echecs-attendus.yml`. Si l'un de ces scénarios se mettait à passer, la CI échouerait : la liste doit rester exacte.
- **Limite :** la version publiée de la suite ne connaît pas encore la révision 2026-07-28 (« Unknown spec version »). Le comportement 2026-07-28 est couvert par les tests du serveur.
- **Lanceur :** la suite ne sait pas envoyer de jeton. Elle tourne donc contre `tests/serveur-conformite.ts`, qui monte le même serveur derrière les mêmes contrôles Host/Origin, sans la couche jeton (testée à part).

## Test de fumée avec l'Inspector officiel

Commande : `@modelcontextprotocol/inspector` 2.17.0, en CLI, sur le serveur stdio lancé avec `--permission`.

- `tools/list` renvoie exactement `musee_chercher_faits`, `musee_lire_faits`, `musee_proposer_parcours`.
- `tools/call musee_lire_faits numeros=[12]` renvoie « Le boson de Higgs », sans erreur.

## Test de charge du vrai transport HTTP

Commande : `bash tests/charge.sh`, qui utilise l'Inspector officiel en mode `--load` sur le serveur HTTP lancé avec le jeton et les permissions Node.

| Mesure | Référence (`tests/charge-reference.json`) | Seuil |
|---|---|---|
| Appels en 10 s, 20 en parallèle | ≈ 18 700, soit ≈ 1 870 par seconde | — |
| Erreurs | 0 | 0 |
| p50 | 9,4 ms | — |
| p99 | 22,6 ms | ≤ 250 ms |

Une deuxième exécution, comparée à la référence avec une régression tolérée de 50 % sur p50 et p99, est passée (code 0). En CI, seuls les seuils absolus s'appliquent, parce que la machine diffère.

## Évaluations agentiques

Commande : `node tests/evals.ts --sortie tests/resultats-evals.json`.

L'agent est Claude Code 2.1.336 en mode non interactif, avec le modèle `sonnet`. Il n'a **que ce serveur MCP** comme outil : aucun outil intégré, et il tourne depuis un dossier neutre, donc sans accès direct à `faits.json`. Le serveur est lancé comme dans le README, avec `--permission`. Les tâches et les réponses attendues sont dans `evals.md`. La notation est automatique : mots-clés attendus, nombre de liens, mention des faits imaginés, nombre d'appels.

**Résultat : 10 tâches réussies sur 10**, y compris les deux tâches réservées. En moyenne : 1,3 appel par tâche, 16 222 tokens, 0 erreur d'outil au total.

| Tâche | Réussie | Appels | Outils utilisés | Erreurs d'outil | Tokens | Durée |
|---|---|---|---|---|---|---|
| E1 | oui | 1 | chercher_faits | 0 | 13 396 | 5,3 s |
| E2 | oui | 1 | lire_faits | 0 | 12 802 | 5 s |
| E3 | oui | 2 | chercher_faits, lire_faits | 0 | 19 372 | 6,2 s |
| E4 | oui | 1 | proposer_parcours | 0 | 14 971 | 11,1 s |
| E5 | oui | 1 | chercher_faits | 0 | 13 687 | 5,9 s |
| E6 | oui | 1 | chercher_faits | 0 | 13 239 | 5,7 s |
| E7 | oui | 1 | chercher_faits | 0 | 12 850 | 4,5 s |
| E8 *(réservée)* | oui | 2 | chercher_faits ×2 | 0 | 31 933 | 9,9 s |
| E9 | oui | 1 | lire_faits | 0 | 13 518 | 5,9 s |
| E10 *(réservée)* | oui | 2 | proposer_parcours ×2 | 0 | 16 448 | 14 s |

Constats en relisant les réponses :

- **Faits imaginés.** Dans toutes les tâches où des faits imaginés apparaissent, l'agent les signale (« souvenir du futur imaginé », étiquettes ✅ RÉEL et 🔮 IMAGINÉ). Aucun fait imaginé n'est présenté comme réel.
- **Prudence sur les faits réels.** L'agent reprend de lui-même l'avertissement des descriptions (E8 : « confirmez les dates et les chiffres avant de les citer »).
- **Peu d'appels.** E9 a été traitée en un seul appel de lecture avec les deux numéros, et E7 en un seul appel de recherche.
- **Tâche réservée E8 (Afrique).** L'agent a contourné la limite du mot-clé littéral avec deux recherches et a trouvé les 8 faits attendus.
- **Limite de la mesure.** Un seul modèle et un seul hôte, une seule exécution par tâche, notation par mots-clés. Le référentiel recommande de relancer l'ensemble à chaque changement de description, et sur chaque modèle et chaque client visés.

## Tests de bout en bout avec de vrais clients (backend terminé)

Lancés le 4 décembre 2026, une fois le serveur du musée (`serveur/`, comptes visiteurs et site) terminé. Commande : `node tests/clients-reels.ts`.

Le script démarre le serveur du musée sur un port libre, avec une base en mémoire : il n'écrit rien dans les vraies données. Il démarre aussi le serveur MCP en HTTP avec un jeton, puis interroge le MCP avec de vrais clients.

**Résultat : 22 vérifications réussies sur 22.**

| Client | Transport | Vérifié |
|---|---|---|
| — | — | Le site démarre sur le serveur du musée ; `/api/sante` répond 200. |
| MCP Inspector 2.17 (CLI) | stdio, sous `--permission` | `tools/list` (les 3 outils) ; recherche Santé 2010–2015 → faits 4, 5, 8, 9, 10, 11 ; lecture des faits 1 (réel) et 71 (imaginé) ; parcours de 5 faits ; ressource `musee://plan` ; prompt `preparer_visite`. |
| MCP Inspector 2.17 (CLI) | HTTP avec jeton | Les mêmes six vérifications. Une requête sans jeton est refusée. |
| — | — | Les liens `index.html#fait-N` et les images renvoyés par le MCP s'ouvrent sur le site servi par le backend (200, `image/webp`). Les 100 faits ont maintenant une image. |
| Claude Code 2.1.336 (sonnet) | stdio | Question réelle (« visite pour une classe de 5e sur la santé, 5 faits avec liens, dire lesquels sont imaginés ») : 1 appel (`musee_proposer_parcours`), 0 erreur, 5 liens, tous ouverts sur le site. Les 2 faits imaginés sont étiquetés « IMAGINÉ ». |
| Claude Code 2.1.336 (sonnet) | HTTP avec jeton | Même question, même résultat : 1 appel, 0 erreur, 5 liens ouverts. |

Constats en lisant la réponse de Claude Code :

- **Ce qui marche.** Il sépare les réussites réelles des souvenirs du futur, reprend l'avertissement sur les sources non vérifiées et ajoute une question pour la classe.
- **Liens locaux.** Il signale de lui-même que les liens pointent vers `127.0.0.1` et ne s'ouvriront pas sur les appareils des élèves. Cela confirme l'intérêt de mettre le site en ligne (`SUGGESTIONS.md`, n° 2).
- **Adresse par défaut changée.** Le serveur du musée sert désormais le site sur le port 5200 : c'est devenu l'adresse par défaut des liens du MCP (`MUSEE_URL_SITE`), au lieu de 5173.

## Intégration continue

`.github/workflows/mcp.yml`, sur Node 25 et 26 : vérification des types, tests, audit des dépendances, suite de conformité, test de fumée Inspector, test de charge. Les actions sont épinglées par empreinte de commit.

**Pas encore exécutée :** le travail n'est ni commité ni poussé.

## Tests manuels restant à faire

Claude Code et l'Inspector sont testés (section précédente). Les hôtes suivants restent à la charge de l'utilisateur, critère 45 `en attente` :

1. **Claude Desktop :** ajouter la configuration stdio du README, redémarrer, puis demander « Quelles réussites en santé entre 2010 et 2015 ? ». Attendu : faits 4, 5, 8, 9, 10, 11, avec des liens.
2. **VS Code (Copilot, mode agent) :** même configuration dans `.vscode/mcp.json`, même question.
3. **Mode HTTP dans un hôte :** `npm run start:http` avec un jeton, puis `claude mcp add --transport http …` (voir le README).
