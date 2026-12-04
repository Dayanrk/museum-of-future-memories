# Changelog

Toutes les modifications notables du serveur MCP du musée. Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versions [semver](https://semver.org/lang/fr/).

Une modification du nom, de la description, du schéma ou des annotations d'un outil est une modification de définition : elle passe par une nouvelle version, une ligne ici et la mise à jour de `tests/catalogue-outils.json`.

## [0.1.0] — 2026-12-04

### Ajouté
- Outils en lecture seule `musee_chercher_faits`, `musee_lire_faits` et `musee_proposer_parcours`.
- Ressource `musee://plan` et prompt `preparer_visite`.
- Transport stdio (révisions 2026-07-28 et 2025-11-25) et Streamable HTTP avec jeton obligatoire, contrôle Host/Origin, limite de débit, taille maximale des requêtes et `/sante`.
- Exécution sous le modèle de permissions de Node (lecture du code et du catalogue seulement).
- Journal JSON sur stderr, traces OpenTelemetry facultatives (`MUSEE_OTEL=console`).
- 58 tests, suite de conformité officielle, test de charge et évaluations agentiques.
- Licence MIT (fichier `LICENSE` à la racine du dépôt).
