# Musée des Souvenirs du Futur

Un musée numérique gratuit, réalisé pour la Nuit de l'Info 2026 : quarante ans de réussites humaines, de 2006 à 2046, exposées dans un palais classique à la française.

## Le site

Le site est fait en HTML, CSS et un peu de JavaScript, sans framework ni étape de construction. Il se trouve dans le dossier [`site/`](site/).

- `index.html` : l'accueil, une vue immersive du musée au crépuscule. On clique sur la porte pour entrer, et on peut alors créer un compte pour être informé des nouveautés du futur.
- `visite.html` : la visite du 1er étage, en photos, avec un mode texte qui liste toutes les réussites exposées.

Pour l'ouvrir en local :

```bash
python3 -m http.server 5173 --directory site
```

Puis ouvrir <http://localhost:5173>.

Le compte est pour l'instant enregistré seulement dans le navigateur du visiteur, avec `localStorage` : le site n'a pas de serveur.

## Le bâtiment

Le musée est modélisé dans Blender (`museum.blend`). Tout est construit et rendu par des scripts Python, rangés dans [`blender/`](blender/) :

- `build_museum.py` et `facades_xvii.py` : le palais et ses façades de style XVIIe siècle ;
- `etages.py` et `interieur_etage.py` : les étages et le décor des salles ;
- `rendu_accueil.py` : la vue de l'accueil, avec les jardins, les parterres et les bosquets ;
- `photos_etage.py` : les photos de la visite.

Les scripts se lancent en arrière-plan, sans modifier le fichier `.blend` :

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/photos_etage.py
```

L'image de l'accueil part d'un rendu Blender, retravaillé ensuite par un modèle d'IA générative (Higgsfield) pour un rendu d'architecte plus réaliste. Les différents essais sont rangés dans `site/assets/reel/`.
