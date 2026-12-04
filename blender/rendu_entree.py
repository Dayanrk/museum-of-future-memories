"""
Capture de l'intérieur de l'entrée (hall d'accueil du rez-de-chaussée), vue depuis la porte du pavillon,
au crépuscule, lumières allumées. Sert de base à l'image de fin de la transition « façade → entrée ».
Rendu en arrière-plan, sans modifier museum.blend :

  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/rendu_entree.py -- --sortie site/assets/entree

Écrit hall-depuis-porte.png (et les autres vues de VUES). Options : --vues hall-depuis-porte --res 1920x1080 --samples 32
"""
import bpy, sys, os
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
base = os.path.dirname(bpy.data.filepath)
def arg(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default
SORTIE = os.path.join(base, arg("--sortie", "site/assets/entree"))
VUES_DEMANDEES = [v for v in arg("--vues", "").split(",") if v]
RES = arg("--res", "1920x1080")
SAMPLES = arg("--samples", 32)
os.makedirs(SORTIE, exist_ok=True)
sc = bpy.context.scene

# pas d'étiquettes de maquette (« N0 · Hall d'accueil » au sol, repères des salles)
for ob in bpy.data.objects:
    if ob.name.startswith("REP_"):
        ob.hide_render = True

# ciel du soir, faible : il ne fait que teinter les fenêtres et la porte
bg = next(nd for nd in sc.world.node_tree.nodes if nd.type == "BACKGROUND")
bg.inputs[0].default_value = (0.20, 0.17, 0.30, 1)
bg.inputs[1].default_value = 0.35
for ob in bpy.data.objects:
    if ob.type == "LIGHT" and ob.data.type == "SUN":
        ob.data.energy, ob.data.color = 0.6, (1.0, 0.58, 0.32)

coll = bpy.data.collections.new("ENTREE_TMP")
sc.collection.children.link(coll)
def light(name, kind, loc, energy, color, size=1.0, target=None):
    ld = bpy.data.lights.new(name, kind)
    ld.energy, ld.color = energy, color
    if kind == "AREA":
        ld.size = size
    else:
        ld.shadow_soft_size = size
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    if target:
        ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    coll.objects.link(ob)

chaud = (1.0, 0.76, 0.50)
# hall : grands plafonniers diffus (comme des lustres) + lumière dans la cage de l'escalier d'honneur
for x in (-7, 0, 7):
    for y in (-46.5, -40.5):
        light(f"Ent_Plafond_{x}_{y}", "AREA", (x, y, 5.5), 260, chaud, 3.0, target=(x, y, 0))
light("Ent_Escalier", "AREA", (0, -29, 5.6), 1100, (1.0, 0.82, 0.6), 8.0, target=(0, -29, 0))
light("Ent_Banque", "POINT", (7.5, -44, 2.4), 60, chaud, 0.5)

sc.render.engine = "BLENDER_EEVEE"
sc.eevee.taa_render_samples = SAMPLES
if hasattr(sc.eevee, "use_raytracing"):
    sc.eevee.use_raytracing = True
if hasattr(sc.eevee, "shadow_pool_size"):
    sc.eevee.shadow_pool_size = "1024"
sc.render.resolution_x, sc.render.resolution_y = map(int, RES.split("x"))
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"

cd = bpy.data.cameras.new("CAM_Entree")
cd.clip_start, cd.clip_end = 0.05, 600
cam = bpy.data.objects.new("CAM_Entree", cd)
coll.objects.link(cam)
sc.camera = cam
# nom -> position caméra, point visé, focale
VUES = (("hall-depuis-porte", (0, -49.6, 1.7), (0, -30, 2.4), 17),     # sur le seuil, regard vers l'escalier d'honneur
        ("seuil-dehors", (0, -60, 1.7), (0, -50, 2.6), 24))             # devant la porte, juste avant d'entrer
for name, loc, target, lens in VUES:
    if VUES_DEMANDEES and name not in VUES_DEMANDEES:
        continue
    cd.lens = lens
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = os.path.join(SORTIE, name + ".png")
    bpy.ops.render.render(write_still=True)
