# Étape 4 — Sécurité du serveur MCP du musée

Revue des critères 13, 14, 16 à 26 et 35 à 38, le 4 décembre 2026. Chaque protection est prouvée par un test (`mcp/tests/`) ou par une ligne de code.

## Modèle de menace

| Question | Réponse pour ce serveur |
|---|---|
| Que protège-t-on ? | Pas de données privées : le catalogue est public (site public, dépôt GitHub public). On protège la machine qui fait tourner le serveur, l'intégrité de ce que l'agent reçoit et la disponibilité. |
| Qui peut appeler ? | En stdio : l'hôte qui lance le processus. En HTTP : quiconque atteint le port. Par défaut, seulement la machine elle-même (127.0.0.1). |
| D'où vient le contenu renvoyé ? | De `site/contenu/faits.json`, écrit par l'équipe et versionné dans git, mais modifié en ce moment par d'autres tâches automatisées (ajout d'images). |
| Que peut faire un appelant malveillant ? | Lire le catalogue public, et tenter d'épuiser le serveur ou d'injecter des arguments piégés. Aucune écriture, aucune commande, aucun appel sortant n'existe. |

**« Lethal trifecta » (critère 18) :** le serveur ne réunit aucun des trois éléments. Il n'a ni données privées, ni canal d'envoi vers l'extérieur. Son seul contenu provient de l'équipe elle-même. Aucune action n'a d'impact, donc aucune confirmation n'est nécessaire.

## Revue critère par critère

| N° | Constat et mesure | Preuve |
|---|---|---|
| 13 | Chaque appel est validé par le SDK contre un schéma strict (`z.strictObject` : types, bornes, enums, aucun paramètre inconnu) avant d'atteindre le code. Aucune donnée de l'appelant ne va vers un shell, du SQL ou un chemin de fichier : le seul fichier lu est fixé par la configuration. Les chemins d'image venant des données sont filtrés (relatifs, sans `..`, extension d'image). | `mcp/src/serveur.ts` l. 284, 376, 422 ; `mcp/src/catalogue.ts` l. 79 ; tests « rejette un paramètre inconnu ou hors bornes… », « donne l’image en URL, jamais un chemin hors du site » |
| 14 | Le contenu est nettoyé (caractères de contrôle et de direction invisibles retirés), borné (titre 200, résumé 1 200 caractères) et rendu dans des champs structurés distincts. Chaque fait imaginé porte une mention fixe, qui ne vient pas des données. Les entrées invalides du fichier sont écartées. | `mcp/src/catalogue.ts` l. 63 ; tests « nettoie les caractères de contrôle… », « écarte les entrées invalides… » |
| 15 | Métadonnées relues : aucune consigne cachée ; les seuls identifiants cités sont les outils et les champs de ce serveur. Un test le vérifie à chaque exécution. | test « aucune instruction cachée ni caractère invisible… » |
| 16 | Les définitions sont figées par un instantané : toute modification fait échouer `npm test` et oblige à une nouvelle version. Les listes ne changent jamais à chaud (`listChanged: false`). | `mcp/tests/catalogue-outils.json`, test « est identique à l’instantané validé… » |
| 17 | Moindre privilège **imposé par Node** : `npm start` lance le serveur avec `--permission`, avec pour seul droit la lecture de son code et de `faits.json`. Écrire, lire un autre fichier, lancer un processus ou ouvrir une connexion est refusé par le runtime, même en cas de faille dans le code. Le serveur n'a aucun identifiant ni aucune clé. | `mcp/package.json` (scripts `start`, `start:http`) ; tests « le serveur fonctionne avec la seule permission… » et les 4 tests « …est arrêté » |
| 18 | Sans objet en pratique : trifecta absente, aucune action à fort impact (voir plus haut). | Analyse ci-dessus |
| 20 | stdio par défaut. En HTTP : écoute sur 127.0.0.1 ; `Origin` et `Host` vérifiés (403) ; refus de démarrer sur une autre adresse sans liste de noms d'hôte. Jeton `MUSEE_MCP_JETON` **exigé par défaut** (au moins 32 caractères, comparaison à temps constant ; décision ci-dessous). | `mcp/src/http.ts` l. 81–84, 133 ; tests « Origin inconnue : 403 », « Host inconnu… : 403 », « refuse d’écouter hors de la machine… », « refuse de démarrer sans jeton », « exige le jeton : 401 sans ou avec un faux… » |
| 21 | Ni conteneur ni exécution de code ou de commandes. L'isolation est assurée par le modèle de permissions de Node (critère 17). À revoir si le serveur HTTP est déployé en conteneur. | — |
| 22 | Aucun secret nécessaire. Le seul secret, le jeton HTTP, vient de l'environnement, n'est jamais journalisé et n'est jamais renvoyé. Aucun paramètre n'est recopié en en-tête (`x-mcp-header` inutilisé). | test « exige le jeton : 401… » (vérifie aussi que le jeton n'apparaît pas dans la réponse) |
| 24 | Chaque appel d'outil écrit une ligne d'audit JSON : horodatage, outil, arguments résumés (sans texte libre), utilisateur (`anonyme`), décision (`public`), issue, durée. Le **stockage immuable** et l'**alerte sur anomalie** relèvent du déploiement : en local, le journal reste sur la sortie d'erreur de l'hôte. | `mcp/src/serveur.ts` l. 189 ; test « les journaux vont sur stderr, en JSON » |
| 25 | Dépendances épinglées à la version exacte, verrouillées par empreinte sha512 (`package-lock.json`, 27 empreintes), `npm audit` : 0 vulnérabilité. SBOM CycloneDX (`npm run sbom`, 11 composants). Le serveur n'est pas publié : pas de version signée. Audit et tests branchés en CI : `.github/workflows/mcp.yml`. | `npm audit` du 4 décembre 2026 ; `mcp/package-lock.json` |
| 26 | Aucune donnée personnelle collectée. Le journal ne garde ni le texte des recherches (seulement sa longueur), ni les adresses IP : la limite de débit les garde en mémoire et ne les écrit jamais. Aucune mémoire ni historique de l'hôte n'est lu. Voir « Données et confidentialité » plus bas. | `mcp/src/journal.ts` l. 39 |
| 19, 23, 35–38 | `n/a` : aucun utilisateur côté serveur, aucun appel sortant, aucune autorisation, aucune API tierce relayée (voir `01-analyse.md`). | — |

## Données et confidentialité

À reprendre dans le README (étape 6).

- **Données traitées :** le catalogue public du musée, et les arguments des appels (filtres et numéros).
- **Données conservées :** aucune par le serveur. Le journal technique (stderr) contient, pour chaque appel, l'outil, les filtres (sans le texte d'un mot-clé), l'issue et la durée. Sa conservation dépend de l'hôte qui lance le serveur ; en local, il n'est pas conservé au-delà de la session.
- **Données personnelles :** aucune. Le serveur n'a pas accès aux comptes des visiteurs, qui restent dans leur navigateur.

## Décision sur le jeton HTTP (critère 20)

Le 4 décembre 2026, l'utilisateur a choisi d'**exiger le jeton par défaut**. Le mode HTTP refuse de démarrer sans `MUSEE_MCP_JETON` (32 caractères au moins) et répond 401 à toute requête sur `/mcp` sans le bon jeton. Le mode stdio n'est pas concerné : seul l'hôte qui lance le processus peut lui parler. `/sante` reste ouvert : il ne renvoie que l'état et le nombre de faits.

## Risques résiduels

1. **Contenu non vérifié.** Les textes des faits réels n'ont pas de sources (`SUGGESTIONS.md`, n° 1). Le serveur le dit dans ses descriptions et ses instructions, mais un agent peut quand même répéter une date ou un chiffre faux.
2. **Fichier partagé.** Une tâche qui écrirait un contenu malveillant dans `faits.json` le ferait servir aux agents. Le nettoyage retire les caractères invisibles, mais pas une phrase d'instruction écrite en clair. Le fichier est versionné dans git : une revue des modifications avant publication réduit ce risque.
3. **Limite de débit par instance.** Derrière plusieurs instances HTTP, il faudra une limite partagée à l'entrée.
4. **Journal non immuable** en local (critère 24, `en attente` jusqu'au déploiement).
