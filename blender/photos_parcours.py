"""
Photos de la maquette pour les étapes de la visite : l'entrée (hall d'accueil) et les faits (FAIT 1 … FAIT 100).
Ces photos servent de base aux images de départ et d'arrivée des transitions (entrée → fait 1 → fait 2 …).
Rendu en arrière-plan, sans modifier museum.blend :

  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/photos_parcours.py -- \
      --sortie site/assets/parcours/maquette --etapes entree,1

Écrit entree.png et fait-001.png. Options : --etapes entree,1,2,5-8   --res 1920x1080   --samples 32
           --pastilles  (affiche la pastille numérotée au-dessus du fait, pour vérifier qu'on photographie le bon)

Cadrages libres (un fichier par transition, pour ne pas se marcher dessus à plusieurs) :
      --vues blender/cadrages/etape-002.json
  où le fichier contient une liste : [{"nom": "fait-002", "camera": [x, y, z], "cible": [x, y, z], "focale": 22}, …]
  (chaque vue donne nom.png ; avec --vues, --etapes ne rend rien sauf si on le précise).

Cadrage d'un fait : par défaut la caméra se place à hauteur d'œil, à 4,6 m, du côté du milieu de la salle,
et regarde le fait. On peut imposer un cadrage à la main dans CADRAGES.
"""
import bpy, sys, os, math, json
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
base = os.path.dirname(bpy.data.filepath)
def arg(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default
SORTIE = os.path.join(base, arg("--sortie", "site/assets/parcours/maquette"))
RES = arg("--res", "1920x1080")
SAMPLES = arg("--samples", 32)
PASTILLES = "--pastilles" in argv
os.makedirs(SORTIE, exist_ok=True)
sc = bpy.context.scene
H, OEIL = 6.0, 1.65

VUES = json.load(open(arg("--vues", ""), encoding="utf-8")) if "--vues" in argv else []
etapes = []
for bout in [b for b in arg("--etapes", "" if VUES else "entree,1").split(",") if b]:
    if "-" in bout:
        a, b = bout.split("-")
        etapes += list(range(int(a), int(b) + 1))
    else:
        etapes.append(bout if bout == "entree" else int(bout))

# salles (les mêmes que build_museum.py) : code -> x0, x1, y0, y1
SALLES = {"SO": (-36, -22, -36, -22), "S_O": (-22, -12, -36, -22), "S_E": (12, 22, -36, -22), "SE": (22, 36, -36, -22),
          "E": (22, 36, -22, 22), "NE": (22, 36, 22, 36), "N": (-22, 22, 22, 36), "NO": (-36, -22, 22, 36), "O": (-36, -22, -22, 22)}
# cadrages réglés à la main : étape -> (position caméra, point visé, focale)
CADRAGES = {
    "entree": ((0, -49.6, 1.7), (0, -30, 2.4), 17),        # sur le seuil, regard vers l'escalier d'honneur (même vue que le hall du site)
    1: ((17.9, -30.4, OEIL), (14.3, -24.6, 1.5), 25),      # fait 1 : première vitrine de la salle Planète, vue de trois quarts
}

# ------------------------------------------------------------------ réglages communs
for ob in bpy.data.objects:
    if ob.name.startswith("REP_"):                     # pas d'étiquettes de maquette au sol
        ob.hide_render = True
for k in range(3):
    c = bpy.data.collections.get(f"N{k}_Faits")
    if c:
        c.hide_render = not PASTILLES
        for ob in c.objects:
            if ob.name.startswith("PARCOURS_"):
                ob.hide_render = True
bg = next(nd for nd in sc.world.node_tree.nodes if nd.type == "BACKGROUND")
bg.inputs[0].default_value = (0.20, 0.17, 0.30, 1)      # ciel du soir, faible : il ne fait que teinter les fenêtres
bg.inputs[1].default_value = 0.35
for ob in bpy.data.objects:
    if ob.type == "LIGHT" and ob.data.type == "SUN":
        ob.data.energy, ob.data.color = 0.6, (1.0, 0.58, 0.32)

coll = bpy.data.collections.new("PARCOURS_TMP")
sc.collection.children.link(coll)
CHAUD = (1.0, 0.76, 0.50)
def lumiere(nom, loc, energie, taille=3.0, couleur=CHAUD):
    ld = bpy.data.lights.new(nom, "AREA")
    ld.energy, ld.color, ld.size = energie, couleur, taille
    ob = bpy.data.objects.new(nom, ld)
    ob.location = loc                                   # une lumière « AREA » éclaire vers le bas par défaut
    coll.objects.link(ob)

# hall d'accueil et cage de l'escalier d'honneur (mêmes lumières que blender/rendu_entree.py)
for x in (-7, 0, 7):
    for y in (-46.5, -40.5):
        lumiere(f"Par_Hall_{x}_{y}", (x, y, 5.5), 260)
lumiere("Par_Escalier", (0, -29, 5.6), 1100, 8.0, (1.0, 0.82, 0.6))
# une lumière de plafond au milieu de chaque salle des étages photographiés (deux dans les galeries)
niveaux = {0} | {int(bpy.data.objects[f"FAIT_{n:03d}"].location.z // H) for n in etapes if n != "entree"} | {int(v["camera"][2] // H) for v in VUES}
for k in niveaux:
    for code, (x0, x1, y0, y1) in SALLES.items():
        longue = max(x1 - x0, y1 - y0) > 20
        for t in ((0.25, 0.75) if longue else (0.5,)):
            x = x0 + (x1 - x0) * (t if x1 - x0 > y1 - y0 else 0.5)
            y = y0 + (y1 - y0) * (t if y1 - y0 >= x1 - x0 else 0.5)
            lumiere(f"Par_N{k}_{code}_{t}", (x, y, k * H + 5.5), 420 if longue else 320, 4.0)

sc.render.engine = "BLENDER_EEVEE"
sc.eevee.taa_render_samples = SAMPLES
if hasattr(sc.eevee, "use_raytracing"):
    sc.eevee.use_raytracing = True
sc.render.resolution_x, sc.render.resolution_y = map(int, RES.split("x"))
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"

cd = bpy.data.cameras.new("CAM_Parcours")
cd.clip_start, cd.clip_end = 0.05, 600
cam = bpy.data.objects.new("CAM_Parcours", cd)
coll.objects.link(cam)
sc.camera = cam


def cadrage_auto(n):
    p = bpy.data.objects[f"FAIT_{n:03d}"]
    x, y, z0 = p.location.x, p.location.y, (p.location.z // H) * H
    x0, x1, y0, y1 = SALLES[p["salle"]]
    d = Vector(((x0 + x1) / 2 - x, (y0 + y1) / 2 - y))
    d = d.normalized() if d.length > 0.5 else Vector((0, -1))
    cx = min(max(x + d.x * 4.6, x0 + 0.9), x1 - 0.9)
    cy = min(max(y + d.y * 4.6, y0 + 0.9), y1 - 0.9)
    return (cx, cy, z0 + OEIL), (x, y, z0 + 1.45), 22


a_rendre = [("entree" if e == "entree" else f"fait-{e:03d}", *(CADRAGES.get(e) or cadrage_auto(e))) for e in etapes]
a_rendre += [(v["nom"], v["camera"], v["cible"], v.get("focale", 22)) for v in VUES]
for nom, loc, cible, focale in a_rendre:
    cd.lens = focale
    cam.location = loc
    cam.rotation_euler = (Vector(cible) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = os.path.join(SORTIE, nom + ".png")
    bpy.ops.render.render(write_still=True)
    print("photo :", sc.render.filepath)
