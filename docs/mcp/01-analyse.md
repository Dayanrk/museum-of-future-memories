# Étape 1 — Analyse du projet pour un serveur MCP

Projet : **Musée des Souvenirs du Futur** (`museum-of-future-memories`), analysé le 4 décembre 2026.
Référentiel : 50 critères du skill `mcp-site` (`references/criteres-qualite-mcp.md`).

## Ce qu'est le site

| Élément | Constat | Où |
|---|---|---|
| Pile technique | HTML, CSS et JavaScript, sans framework ni étape de construction. | `site/`, `README.md` |
| Serveur | Aucun. Le site est servi en local par `python3 -m http.server`. | `.claude/launch.json` |
| Mise en ligne | Pas d'hébergement. Le code est sur un dépôt GitHub public (vidéos et rendus exclus). | `.gitignore` |
| Contenu | 100 faits, une seule source : `site/contenu/faits.json`. Champs : `fait` (1–100), `etage`, `periode`, `theme`, `lieu`, `annee`, `titre`, `resume`, `statut`, `imagine` (36 faits, 2027–2046), `image` et `image_alt` (fait 1 seulement pour l'instant). | `site/contenu/faits.json` |
| Organisation | 3 étages (rez-de-chaussée 2006–2016, 1er 2016–2026, 2e 2026–2046) × 4 thèmes (Planète, Santé, Sciences, Technologies & IA). L'ordre des numéros est l'ordre de la visite. | `faits.json`, `blender/inventaire_pieces.json` |
| Affichage d'un fait | Vitrine sur une seule page, adresse partageable `index.html#fait-N`. | `site/vitrine.js` (l. 26–30, 109–140) |
| Compte visiteur | Facultatif, **stocké uniquement dans le navigateur** (`localStorage`, mots de passe PBKDF2) : réglages d'accessibilité, progression, favoris, billet souvenir. Le fichier est conçu pour être branché plus tard sur un serveur. | `site/compte.js` (l. 1–13) |
| Accessibilité | Questionnaire de besoins (vue, audition, mouvement, lecture, clavier) qui règle le site ; lecture à voix haute ; mode texte. Les réponses ne sont jamais enregistrées (RGPD). | `site/compte.js` (l. 25–50), `site/visite-compte.js` |
| Données sensibles | Aucune côté serveur. Les seules données personnelles (comptes) restent dans le navigateur du visiteur. | `site/compte.js` |
| Appels sortants | Aucun. | — |
| Tests, CI, déploiement | Aucun. | — |
| Fiabilité du contenu | Les faits 2006–2024 ont été « écrits de mémoire, à relire avant publication » ; seuls 2025–2026 ont été vérifiés sur le web. Aucune source dans `faits.json`. Les faits 65–100 sont imaginés et marqués `imagine: true`. | `docs/liste-faits-2006-2026.md` (l. 7–8) |

Travail en cours à ne pas perturber : des images d'objets sont en train d'être générées pour les faits (`site/assets/trophees/objets/`), et `faits.json` reçoit des champs `image` au fil de l'eau. Le serveur MCP ne modifiera donc ni ce fichier ni ces images : il lira `faits.json` à chaque appel, ce qui lui fait suivre automatiquement les mises à jour.

## Les tâches des vrais visiteurs

Ce que font les visiteurs, ou ce qu'un agent pourrait faire pour eux :

1. **Trouver des réussites** par thème, période, étage, année ou mot-clé (« les réussites en santé entre 2010 et 2015 »).
2. **Lire un fait** en entier et obtenir le lien direct pour l'ouvrir dans le musée.
3. **Préparer une visite** : un parcours de quelques faits sur un thème, dans l'ordre de la visite, pour une classe ou un temps limité.
4. **Savoir si un fait est réel ou imaginé** : les 36 « souvenirs du futur » ne doivent jamais être présentés comme vrais.
5. **Choisir ses réglages d'accessibilité** selon ses besoins.
6. **Retrouver sa progression, ses favoris, son billet souvenir** — aujourd'hui impossible hors du navigateur où ils ont été créés.

## Verdict d'utilité : utile, mais bloqué au-delà du catalogue

- **Utile sur le catalogue (tâches 1 à 5).** Les 100 faits forment un contenu riche, structuré et filtrable. Un agent qui prépare une visite de classe ou répond à une question a intérêt à interroger un catalogue structuré plutôt qu'à lire des pages. Surtout, le serveur peut **garantir** que chaque fait imaginé est signalé comme tel : sans lui, un agent qui lit le texte « En 2027, un implant rend la parole » risque de le présenter comme un fait réel.
- **Bloqué pour tout ce qui est personnel (tâche 6).** Les comptes vivent dans le navigateur : aucun serveur, donc aucun agent, ne peut y accéder. Aucun outil personnel n'est possible sans backend.
- **Valeur à relativiser.** Les données sont publiques et en lecture seule : le serveur n'ajoute pas d'action nouvelle, il rend le contenu plus facile et plus sûr à exploiter par un agent. Le contenu 2006–2024 n'étant pas encore vérifié, le serveur diffuserait aussi d'éventuelles erreurs de dates ou de chiffres (voir `SUGGESTIONS.md`, n° 1).

Les améliorations qui lèvent les blocages sont dans [`SUGGESTIONS.md`](SUGGESTIONS.md).

## Architecture retenue (confirmée le 4 décembre 2026)

| Choix | Proposition | Raison |
|---|---|---|
| Périmètre | Catalogue en lecture seule (tâches 1 à 5). | Seul périmètre réellement débloqué aujourd'hui. |
| Langage | **TypeScript** (Node 25 installé), SDK officiel v2 `@modelcontextprotocol/server` (2.4.0). | Le site est en JavaScript ; SDK de niveau 1. Support exact de la révision 2026-07-28 à vérifier à l'étape 3. |
| Emplacement | **Service à part**, dossier `mcp/` à la racine du dépôt. | Le site est statique : il n'y a pas d'application où monter une route `/mcp`. |
| Source des données | Lecture de `site/contenu/faits.json` à chaque appel (avec cache invalidé si le fichier change). | Source unique, aucune copie qui dériverait ; suit le travail en cours. |
| Transport | **stdio** pour la démo, **et** un mode Streamable HTTP prêt à déployer (choix de l'utilisateur). | stdio est le transport recommandé en local (critère 20). Le mode HTTP servira quand le site sera en ligne ; d'ici là, il écoute sur 127.0.0.1. |
| Révisions servies | 2026-07-28 et, si le SDK le permet, 2025-11-25. | Les clients migrent lentement (critère 28). |
| Autorisation | **Aucune.** | Données entièrement publiques, aucune action ni donnée personnelle : rien à protéger par OAuth. |
| Publication | Usage local et démo pour le jury ; pas de registre ni d'annuaire pour l'instant. | Hackathon d'une nuit ; publier suppose un site en ligne et un dossier de référencement. |

## Applicabilité des critères

Passés à `n/a` dans `CONFORMITE.md`, pour le périmètre « catalogue en lecture seule » (à revoir si des comptes serveur sont ajoutés) :

| N° | Critère | Raison |
|---|---|---|
| 19 | Isolation des utilisateurs | Aucun utilisateur côté serveur : tout le monde voit les mêmes données publiques. |
| 23 | Anti-SSRF | Aucun outil n'appelle d'URL : le serveur lit un fichier local. |
| 35 | Ressource OAuth 2.1 | Aucune donnée ni action non publique. |
| 36 | Pas de relais de jeton | Aucune autorisation implémentée. |
| 37 | Scopes minimaux | Aucune autorisation implémentée. |
| 38 | Anti « confused deputy » | Le serveur ne relaie aucune API tierce. |
| 42 | Écritures rejouables | Aucun outil d'écriture. |

Après les choix du 4 décembre :

- **Publication locale** : 47 et 50 passent à `n/a`.
- **stdio + HTTP** : 20, 32 et 33 s'appliquent ; 44 (endpoint joignable) restera `en attente` tant que le site n'est pas déployé ; 21 (conteneur) sera tranché à l'étape 4.
