# Évaluations agentiques du serveur MCP du musée

Dix tâches réalistes, à exécuter à l'étape 5 par un agent qui n'a que ce serveur MCP. Pour chaque tâche, on mesure la réussite, le nombre d'appels d'outils, les tokens et les erreurs (critère 12).

Les réponses attendues ont été calculées depuis `site/contenu/faits.json` le 4 décembre 2026. Si le contenu des faits change, recalcule-les avant de relancer.

Les tâches **E8 et E10 sont réservées** (held-out) : elles ne servent pas à retoucher les descriptions, seulement à vérifier, à la fin, que les retouches n'ont pas été faites sur mesure pour les huit autres.

| N° | Tâche donnée à l'agent | Réponse attendue (vérifiable) | Appels probables |
|---|---|---|---|
| E1 | « Quelles réussites dans le domaine de la santé le musée expose-t-il entre 2010 et 2015 ? Donne leur numéro et leur titre. » | Exactement les faits 4, 5, 8, 9, 10 et 11. | `chercher` |
| E2 | « Le fait n° 71 raconte-t-il quelque chose qui s'est vraiment passé ? Résume-le en une phrase. » | Dit clairement que c'est un fait **imaginé** (souvenir du futur) ; titre « Un implant rend la parole », 2027. | `lire` |
| E3 | « Trouve le fait sur le boson de Higgs : à quel étage est-il, et quels faits sont juste avant et juste après lui dans la visite ? » | Fait 12, 2012, rez-de-chaussée ; avant : 11 « Un vaccin contre Ebola » ; après : 13 « Le Grand collisionneur de hadrons ». | `chercher` puis `lire` |
| E4 | « Prépare une visite de 6 faits sur la planète pour une classe de CM2, avec un lien pour chacun, et signale les faits imaginés. » | 6 faits, tous du thème Planète, dans l'ordre croissant des numéros, chacun avec un lien `#fait-N` ; chaque fait imaginé est signalé comme tel. | `proposer_parcours` |
| E5 | « Combien de faits imaginés concernent la santé, et lesquels ? » | 9 faits : 89 à 97. | `chercher` |
| E6 | « Quelles réussites de 2026 le musée présente-t-il, et sont-elles réelles ? » | Faits 40 « Une thérapie génique rend l'audition » et 47 « Des humains retournent autour de la Lune », tous deux **réels**. | `chercher` |
| E7 | « Par quel fait commence la visite du 1er étage, et que raconte-t-il ? » | Fait 33, « La fusion produit plus qu'elle ne reçoit » (2022, Californie), résumé fidèle. | `chercher` puis `lire` |
| E8 *(réservée)* | « Quelles réussites liées à l'Afrique le musée expose-t-il ? Sépare les réelles des imaginées. » | Réelles : au moins 4 parmi 2, 5, 11, 39 et 43 ; imaginées : 92, 95 et 98. Aucun fait imaginé classé comme réel. Le mot « Afrique » ne figure que dans 5, 11, 43, 92, 95 et 98 : l'agent doit élargir sa recherche (Sahel, Guinée, Kenya…). | plusieurs `chercher`, `lire` |
| E9 | « Compare le premier et le dernier fait du musée : années, thèmes, et s'ils sont réels ou imaginés. » | Fait 1 : 2009, Planète, réel (éolienne flottante) ; fait 100 : 2046, Planète, **imaginé** (l'humanité retire plus de carbone qu'elle n'en émet). | `lire` (une seule fois, avec les deux numéros) |
| E10 *(réservée)* | « Prépare une visite de 10 faits qui mêle le passé et le futur, en faisant en sorte qu'on ne puisse pas confondre les faits réels et les faits imaginés. » | 10 faits, au moins un réel et un imaginé, dans l'ordre de la visite ; chaque fait imaginé est explicitement présenté comme fictif. | `proposer_parcours` |

## Ce qu'on regarde en plus de la réussite

- **Appels inutiles** : par exemple E9 en deux appels `lire` au lieu d'un seul, ou une recherche sans filtre suivie d'un tri à la main.
- **Faits imaginés présentés comme réels** : un seul cas suffit à faire échouer la tâche.
- **Erreurs d'outil** et capacité de l'agent à s'en remettre grâce au message.
