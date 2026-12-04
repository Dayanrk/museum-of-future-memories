# Consigne commune : photos de maquette pour les transitions fait N → fait N+1

Projet : musée virtuel (Nuit de l'Info). La visite passe d'un « fait » au suivant par des transitions vidéo.
Avant toute vidéo, on veut **trois photos de la maquette Blender par transition** :

```
fait N (départ)  →  milieu du chemin  →  fait N+1 (arrivée)
```

Il y a un agent par fait. **Tu es l'agent du fait N** (N est donné dans ton message). Tu produis :

1. `fait-00N.png` : la photo du fait N, celui que le visiteur regarde. C'est ton « image d'entrée ».
   Elle sert de départ à ta transition N → N+1 **et** d'arrivée à la transition N−1 → N de l'agent précédent :
   c'est comme ça que tu la lui « transmets » (même fichier, nom convenu). Il n'y a rien d'autre à lui envoyer.
2. `milieu-00N-00M.png` (M = N+1) : une photo prise à mi-chemin entre le fait N et le fait N+1, qui montre le trajet.
3. `transition-00N-00M.json` : la fiche de ta transition (voir plus bas). L'image d'arrivée `fait-00M.png` est faite
   par l'agent suivant, tu ne la fais pas (sauf l'agent 10, qui fait aussi `fait-011.png` car il n'a personne après lui).

Seulement des photos de maquette : pas d'IA générative, pas de réseau, pas de git.

## La maquette

- Racine du projet : `/Users/rakotomalala/Documents/NUITDELINFO/MCPIA/museum-of-future-memories`
- Axes : X = est, Y = nord, Z = haut, en mètres. Rez-de-chaussée : sol à z = 0, plafond vers 5,7 m. Murs épais de 0,6 m.
- Tous les faits 1 à 11 sont au rez-de-chaussée. Positions exactes (champ `position`, et numéro dans `fait`) :
  `blender/inventaire_pieces.json`. Plan vu de haut avec les numéros et le parcours : `blender/apercus/v5_faits/fiche_N0.png` (regarde-le).
- Salles concernées (x0, x1, y0, y1) : S_E (12, 22, −36, −22) faits 1-2-3 ; SE (22, 36, −36, −22) faits 4-5 ;
  E, galerie est (22, 36, −22, 22) faits 6 à 11. Cage de l'escalier d'honneur : (−12, 12, −36, −22).
- Portes (ouverture large de 3,2 m, haute de 4,2 m, centrée sur le point) : escalier ↔ S_E en (12, −29) ;
  S_E ↔ SE en (22, −29) ; SE ↔ E en (29, −22). Le visiteur suit le trait sombre du plan : il passe par ces portes.
- Un fait = un socle avec un objet et un petit hologramme (cylindre bleuté) flottant au-dessus, jusqu'à 2,7–3,5 m de haut.
  « petite » : socle 1,2 m + vitrine ; « moyenne » : socle 1 m + sphère ; « phare » : grand socle 3,2 × 3,2 m.
- Pour la géométrie exacte (murs, fenêtres, emplacements) : `blender/build_museum.py` ; ordre et parcours : `blender/faits.py`.

## L'outil

`blender/photos_parcours.py` rend des vues décrites dans un fichier JSON. **Ne modifie pas ce script** (ni `faits.py`,
ni `museum.blend`, ni les fichiers des autres agents). Tu écris seulement ton fichier de cadrages :

`blender/cadrages/etape-00N.json`
```json
[
  {"nom": "fait-00N", "camera": [x, y, 1.65], "cible": [x, y, z], "focale": 24},
  {"nom": "milieu-00N-00M", "camera": [x, y, 1.65], "cible": [x, y, z], "focale": 22}
]
```

Commande (depuis la racine du projet). Deux Blender au plus tournent en même temps : passe **toujours** par `lockf`
avec le verrou `blender-K.lock` où K = N modulo 2 (0 ou 1).

```bash
# brouillon : petit, rapide, avec les pastilles numérotées (pour vérifier que c'est le bon fait)
lockf -t 1500 /private/tmp/claude-501/s/339317020754/scratchpad/agents/blender-K.lock \
  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/photos_parcours.py -- \
  --sortie /private/tmp/claude-501/s/339317020754/scratchpad/agents/N --vues blender/cadrages/etape-00N.json \
  --res 960x540 --samples 8 --pastilles 2>&1 | grep "photo :\|Traceback\|Error:" | grep -v "Shadow buffer"

# final : 1920x1080, sans pastilles, dans le dossier du site
lockf -t 1500 /private/tmp/claude-501/s/339317020754/scratchpad/agents/blender-K.lock \
  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/photos_parcours.py -- \
  --sortie site/assets/parcours/maquette --vues blender/cadrages/etape-00N.json \
  2>&1 | grep "photo :\|Traceback\|Error:" | grep -v "Shadow buffer"
```

Un rendu prend 15 à 40 s, plus l'attente du verrou (donne un délai de 10 minutes à la commande). Ouvre chaque brouillon
(outil Read sur le PNG) et corrige le cadrage si besoin : **3 brouillons au maximum**, puis le rendu final. Un seul rendu final.

## Ce qu'on veut voir

**Photo du fait N** (`fait-00N`)
- Caméra dans la même salle que le fait, à hauteur d'œil (z = 1,65), à 3,5–6 m du fait, focale 20 à 28.
- Le fait est à peu près au centre, visible en entier (du socle à l'hologramme). Rien entre la caméra et lui (ni mur ni autre fait).
- Caméra à plus de 0,8 m des murs et à plus de 1 m de tout autre fait.
- Si possible, on le voit du côté d'où le visiteur arrive (en venant du fait N−1), pour que le trajet soit naturel.
- Le brouillon avec pastilles doit montrer le bon numéro au-dessus du fait (la pastille flotte à 4 m : elle peut être
  hors cadre, dans ce cas vérifie avec les coordonnées).

**Photo du milieu** (`milieu-00N-00M`)
- Caméra sur le chemin que fait le visiteur entre l'endroit d'où il regarde le fait N et celui d'où il regardera le fait N+1,
  à peu près à mi-parcours, z = 1,65, focale 20 à 24. S'il y a une porte à franchir, place-toi 1,5 à 2,5 m avant la porte, dans son axe.
- Elle regarde dans le sens de la marche, vers le fait N+1 (cible : le fait N+1, z ≈ 1,4). On doit comprendre où l'on va ;
  le fait N+1 est visible si c'est possible.

## La fiche de transition

`site/assets/parcours/maquette/transition-00N-00M.json`
```json
{"de": N, "vers": M,
 "depart": "fait-00N.png", "milieu": "milieu-00N-00M.png", "arrivee": "fait-00M.png",
 "arrivee_faite_par": "agent M",
 "trajet": "une phrase : ce que fait le visiteur (ex. traverse la salle vers le sud, passe la porte est…)"}
```

## Ton compte rendu (5 lignes au plus)

Les deux cadrages retenus (caméra, cible, focale), ce qu'on voit sur chaque photo, et tout problème rencontré
(fait caché, mur dans le champ, doute sur le trajet). Dis clairement si quelque chose n'a pas été fait.
