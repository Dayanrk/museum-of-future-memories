# Étape 2 — Catalogue du serveur MCP du musée

Serveur : **`musee-souvenirs-futur`**, catalogue des 100 faits en lecture seule.
Source des données : `site/contenu/faits.json`, lu à chaque appel (jamais modifié).

**En résumé :** 3 outils, 1 ressource, 1 prompt et des instructions serveur. Tout est en lecture seule, sur des données publiques.

## Choix d'ensemble

| Critère | Décision |
|---|---|
| 1 — Outils orientés tâche | Trois outils, un par tâche de visiteur : chercher, lire, préparer un parcours. Aucun ne recopie un endpoint : le site n'en a pas, et chacun fait en un appel ce qui demanderait sinon de tout lire et de filtrer soi-même. |
| 2 — Jeu réduit | 3 outils seulement, aux rôles distincts (voir « Qui fait quoi »). Pas de toolsets : avec trois outils, tous en lecture seule, les regrouper n'apporterait rien. |
| 3 — Noms | Préfixe `musee_` + verbe + objet, en ASCII, moins de 30 caractères. |
| 10 — Un niveau de risque par outil | Les trois outils ne font que lire. Aucun exécuteur générique, aucune requête libre. |
| 11 — Bonne primitive | **Outils** pour ce que le modèle décide d'appeler. **Ressource** `musee://plan` pour le contexte que l'application peut attacher. **Prompt** `preparer_visite`, déclenché par l'utilisateur. **Instructions serveur** pour la règle réel / imaginé. |
| 15 — Métadonnées honnêtes | Chaque description dit exactement ce que fait l'outil et ses limites, y compris que les textes des faits réels n'ont pas encore de sources. Aucune consigne cachée ni visant un autre serveur. Les renvois entre outils ne visent que les outils de ce serveur, pour aider à choisir le bon. |

### Qui fait quoi

| Besoin de l'agent | Outil |
|---|---|
| « Quelles réussites… ? », trouver un numéro | `musee_chercher_faits` |
| Texte complet d'un ou plusieurs faits connus | `musee_lire_faits` |
| Une sélection prête pour une visite | `musee_proposer_parcours` |

### Éléments communs

- **Nature d'un fait.** Chaque fait porte `nature` : `réel` ou `imaginé`, déduit du champ `imagine` de `faits.json`, jamais du numéro. Un fait imaginé porte aussi `mention: "Souvenir du futur — fait imaginé, pas un événement réel."`, reprise mot pour mot dans le texte renvoyé.
- **Lien.** `lien` = `<MUSEE_URL_SITE>index.html#fait-N`, le format d'adresse de la vitrine (`site/vitrine.js`, l. 109–115 et 136–140). Par défaut `MUSEE_URL_SITE` vaut `http://127.0.0.1:5200/`, le serveur du musée (`serveur/`), qui sert le site depuis le 4 décembre 2026 (5173 à la conception) ; une fois le site en ligne, il suffit de changer la variable.
- **Sortie.** Chaque outil déclare un `outputSchema`, renvoie un `structuredContent` qui le respecte et ajoute un bloc texte Markdown court qui en est le miroir (critère 7).
- **Ordre.** Les faits sont toujours rendus dans l'ordre de la visite (numéro croissant).
- **Annotations** (identiques pour les trois outils, critère 9) : `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` (catalogue fermé, aucun accès extérieur), plus un `title` propre à chaque outil.
- **Niveau de risque** : lecture de données publiques. Aucune confirmation nécessaire.
- **Droits requis** : lecture du seul fichier `site/contenu/faits.json`. Aucun accès réseau sortant, aucune écriture.
- **Catalogue momentanément illisible.** `faits.json` est mis à jour en ce moment même par une autre tâche, qui ajoute les images. Si une lecture tombe pendant une écriture, le serveur garde la dernière version valide et le signale dans ses logs. S'il n'en a aucune, il renvoie l'erreur `catalogue_illisible` (voir les erreurs).

## Outil 1 — `musee_chercher_faits`

- **Titre :** Chercher des faits du musée
- **Description :**
  > Cherche parmi les 100 faits du Musée des Souvenirs du Futur (réussites de 2006 à 2046) avec des filtres combinables : mot-clé, thème, étage, années, nature réelle ou imaginée. À utiliser pour répondre à « quelles réussites… ? » ou pour trouver le numéro d'un fait. Pour le texte complet de faits dont tu connais le numéro, utilise musee_lire_faits ; pour une sélection prête pour une visite, musee_proposer_parcours. Renvoie les faits dans l'ordre de la visite, 20 par page par défaut (50 au plus), avec next_cursor s'il en reste. Le mot-clé est cherché dans le titre, le texte et le lieu, sans tenir compte des accents ni des majuscules ; il ne trouve que les mots présents (« Afrique » ne trouve pas « Guinée »). Format concis : numéro, titre, année, thème, étage, nature et lien ; format détaillé : ajoute le lieu et le résumé.

- **Paramètres** (tous facultatifs, `additionalProperties: false`) :

  | Nom | Type et contraintes | Sens |
  |---|---|---|
  | `mot_cle` | chaîne, 2 à 80 caractères | Mot ou expression cherché dans le titre, le texte et le lieu. |
  | `theme` | `Planète` · `Santé` · `Sciences` · `Technologies & IA` | Salle thématique. |
  | `etage` | `Rez-de-chaussée` (2006–2016) · `1er étage` (2016–2026) · `2e étage` (2026–2046) | Étage, donc période. |
  | `annee_min` | entier, 2006 à 2046 | Première année incluse. |
  | `annee_max` | entier, 2006 à 2046 | Dernière année incluse. |
  | `nature` | `tous` (défaut) · `réel` · `imaginé` | Réussites réelles, souvenirs du futur imaginés, ou les deux. |
  | `limite` | entier, 1 à 50, défaut 20 | Nombre de faits par page. |
  | `curseur` | chaîne opaque | Valeur `next_cursor` de la page précédente, avec les mêmes filtres. |
  | `format` | `concis` (défaut) · `détaillé` | Quantité de détails par fait. |

  Pas de filtre « période » : il ferait double emploi avec l'étage et permettrait des combinaisons contradictoires (critère 5).

- **Réponse** (`structuredContent`) :
  ```json
  {
    "total": 6,
    "faits": [
      { "numero": 4, "titre": "L’hépatite C devient guérissable", "annee": 2013,
        "theme": "Santé", "etage": "Rez-de-chaussée", "nature": "réel",
        "lien": "http://127.0.0.1:5200/index.html#fait-4" }
    ],
    "has_more": false,
    "next_cursor": null,
    "conseil": null
  }
  ```
  En format `détaillé`, chaque fait ajoute `lieu` et `resume`. `conseil` ne sert que pour une recherche vide, par exemple : « Aucun fait ne correspond. Retire le filtre `etage` ou élargis les années (2006–2046). »

- **Pagination sans état :** `next_cursor` encode la position et une empreinte des filtres. Le serveur ne garde rien entre deux appels (critère 34 sans objet).

- **Erreurs** (dans le résultat, `isError: true`, critère 8) :

  | Cas | Message renvoyé à l'agent |
  |---|---|
  | `annee_min` > `annee_max` | « `annee_min` (2030) est après `annee_max` (2010). Inverse-les, par exemple `annee_min: 2010, annee_max: 2030`. » |
  | Curseur illisible ou venant d'une autre recherche | « Ce curseur ne correspond pas à cette recherche. Relance la recherche sans `curseur`, avec les mêmes filtres. » |
  | Catalogue illisible et aucune version valide en mémoire | « Le catalogue du musée est momentanément illisible (mise à jour en cours). Réessaie dans quelques secondes. » |

## Outil 2 — `musee_lire_faits`

- **Titre :** Lire des faits du musée
- **Description :**
  > Renvoie le contenu complet d'un à dix faits du musée dont tu connais le numéro (1 à 100) : titre, année, lieu, thème, étage, période, texte, nature réelle ou imaginée, lien direct dans le musée, image s'il y en a une, et faits voisins dans l'ordre de la visite. À utiliser après musee_chercher_faits, ou quand l'utilisateur cite un numéro. Un fait de nature « imaginé » est un souvenir du futur inventé pour le musée, pas un événement réel. Les textes des faits réels n'ont pas encore de sources vérifiées : les dates et les chiffres sont à confirmer avant d'être cités comme certains.

- **Paramètres** (`additionalProperties: false`) :

  | Nom | Type et contraintes | Sens |
  |---|---|---|
  | `numeros` | liste de 1 à 10 entiers distincts, chacun de 1 à 100 (obligatoire) | Numéros des faits à lire. Une liste évite un appel par fait. |

- **Réponse :**
  ```json
  {
    "faits": [
      { "numero": 71, "titre": "Un implant rend la parole", "annee": 2027, "lieu": "Monde",
        "theme": "Technologies & IA", "etage": "2e étage", "periode": "2026–2046",
        "nature": "imaginé",
        "mention": "Souvenir du futur — fait imaginé, pas un événement réel.",
        "resume": "En 2027, des personnes paralysées…",
        "lien": "http://127.0.0.1:5200/index.html#fait-71",
        "image": null,
        "precedent": { "numero": 70, "titre": "…" },
        "suivant": { "numero": 72, "titre": "…" } }
    ],
    "introuvables": []
  }
  ```
  `image` vaut `{ "url": …, "description": … }` quand `faits.json` donne une image (aujourd'hui le fait 1 seulement) : on renvoie l'adresse et le texte alternatif, jamais l'image elle-même (critère 6). `mention` vaut `null` pour un fait réel. `precedent` et `suivant` valent `null` aux deux bouts de la visite.

- **Erreurs :**

  | Cas | Comportement |
  |---|---|
  | Certains numéros absents du catalogue | Pas d'erreur : les faits trouvés sont renvoyés et les absents listés dans `introuvables`. |
  | Aucun numéro trouvé | `isError` : « Aucun de ces numéros n'est dans le catalogue (faits présents : 1 à 100). Utilise musee_chercher_faits pour trouver un numéro. » |
  | Catalogue illisible | Même message que l'outil 1. |

## Outil 3 — `musee_proposer_parcours`

- **Titre :** Proposer un parcours de visite
- **Description :**
  > Choisit une sélection de 3 à 20 faits du musée pour une visite, répartie sur les années et rangée dans l'ordre de la visite, avec pour chacun son texte et son lien. Filtres facultatifs : thème, étage, nature réelle ou imaginée. À utiliser pour préparer une visite de classe, une visite courte ou une visite thématique. Le choix est déterministe : les mêmes filtres donnent toujours le même parcours. Pour obtenir tous les faits qui répondent à des critères, utilise plutôt musee_chercher_faits. Les faits imaginés portent une mention qui les signale comme souvenirs du futur.

- **Paramètres** (`additionalProperties: false`) :

  | Nom | Type et contraintes | Sens |
  |---|---|---|
  | `nombre_faits` | entier, 3 à 20, défaut 8 | Taille du parcours. |
  | `theme` | même liste que l'outil 1 | Limiter à une salle thématique. |
  | `etage` | même liste que l'outil 1 | Limiter à un étage. |
  | `nature` | `tous` (défaut) · `réel` · `imaginé` | Passé réel, futur imaginé, ou les deux. |

- **Sélection :** on garde les faits qui passent les filtres, on les trie par année, on en prend `nombre_faits` à intervalles réguliers (premier et dernier compris), puis on les remet dans l'ordre de la visite. S'il y a moins de candidats que demandé, on les prend tous et `remarque` l'indique.

- **Réponse :**
  ```json
  {
    "etapes": [
      { "ordre": 1, "numero": 2, "titre": "La Grande Muraille verte", "annee": 2007,
        "theme": "Planète", "etage": "Rez-de-chaussée", "nature": "réel", "mention": null,
        "resume": "…", "lien": "http://127.0.0.1:5200/index.html#fait-2" }
    ],
    "total_candidats": 26,
    "remarque": null
  }
  ```

- **Erreurs :** aucun candidat (par exemple `etage: "Rez-de-chaussée"` et `nature: "imaginé"`) → `isError` : « Aucun fait ne correspond à ces filtres : le rez-de-chaussée ne contient que des faits réels. Retire `etage` ou mets `nature: "tous"`. » Le message nomme le filtre en cause d'après les données, pas d'après une règle écrite en dur. Catalogue illisible : même message que l'outil 1.

## Ressource `musee://plan`

Texte Markdown, calculé depuis `faits.json` à chaque lecture : les 3 étages et leurs périodes, les 4 thèmes, le nombre de faits par étage, par thème et par nature, la logique de numérotation (l'ordre de la visite), le sens de « réel » et « imaginé », et le format des liens. C'est un contexte que l'application peut joindre à la conversation sans que le modèle ait à appeler un outil.

## Prompt `preparer_visite`

Déclenché par l'utilisateur, par exemple par une commande slash dans Claude Desktop.

| Argument | Obligatoire | Sens |
|---|---|---|
| `public` | oui | À qui s'adresse la visite, par exemple « une classe de CM2 » ou « des adultes pressés ». |
| `theme` | non | Thème souhaité. |
| `nombre_faits` | non | Nombre de faits, 8 par défaut. |

Il produit un message qui demande à l'agent de préparer la visite pour ce public avec `musee_proposer_parcours`, d'adapter le vocabulaire, de signaler chaque fait imaginé et de donner les liens.

## Instructions serveur

> Catalogue en lecture seule des 100 réussites du Musée des Souvenirs du Futur, de 2006 à 2046. Chaque fait porte une nature : « réel » pour une réussite qui a eu lieu, « imaginé » pour un souvenir du futur inventé pour le musée. Présente toujours un fait imaginé comme fictif. Les textes des faits réels n'ont pas encore de sources vérifiées. Pour ouvrir un fait dans le musée, donne son lien.

## Ce qui reste hors du catalogue

- **Réglages d'accessibilité.** Ils sont écrits dans le code de `site/compte.js` (l. 25–50), pas dans un fichier de données. Les recopier dans le serveur créerait une seconde source qui finirait par diverger. Ajouté à `SUGGESTIONS.md` (n° 5).
- **Comptes, favoris, progression** : impossibles sans serveur (`SUGGESTIONS.md`, n° 4).
