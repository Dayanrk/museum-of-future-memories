"""
Plans vus de haut : où se trouvent les 100 faits (pastilles FAIT 1 … FAIT 100 posées par blender/faits.py).
Une image par étage, toiture et étages du dessus masqués, caméra à la verticale (sans perspective, nord en haut).
Rendu en arrière-plan, sans modifier museum.blend :

  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/rendu_plan_faits.py -- --sortie blender/apercus/v5_faits

Écrit plan_N0.png, plan_N1.png, plan_N2.png (bruts). La planche légendée est faite ensuite par outils/planche_faits.py.
"""
import bpy, os, sys

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
def arg(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default
base = os.path.dirname(bpy.data.filepath)
SORTIE = os.path.join(base, arg("--sortie", "blender/apercus/v5_faits"))
TAILLE = arg("--taille", 2400)
CADRE = 98.0                 # mètres couverts par l'image (le palais fait 72 m, plus le pavillon d'entrée au sud)
CENTRE = (0.0, -7.0)
os.makedirs(SORTIE, exist_ok=True)
sc = bpy.context.scene

GROUPES = ["Etage_0_RDC_2006-2016", "Etage_1_1er_2016-2026", "Etage_2_2e_2026-2046", "Toiture_Combles"]
# ce qui cacherait l'étage vu de haut : plafonds peints, lustres, cartels-hologrammes suspendus
PLAFOND = ("N1_Decor_plafond", "N1_Decor_ciel", "N1_Decor_dorure", "N1_Decor_bougie", "N1_Decor_cristal", "N1_Lustre", "HOLO_EXP_")

cd = bpy.data.cameras.new("CAM_Plan")
cd.type, cd.ortho_scale = "ORTHO", CADRE
cd.clip_start, cd.clip_end = 1, 500
cam = bpy.data.objects.new("CAM_Plan", cd)
sc.collection.objects.link(cam)
cam.location, cam.rotation_euler = (CENTRE[0], CENTRE[1], 150), (0, 0, 0)
sc.camera = cam

sc.render.engine = "BLENDER_EEVEE"
sc.eevee.taa_render_samples = arg("--samples", 16)
if hasattr(sc.eevee, "use_raytracing"):
    sc.eevee.use_raytracing = False
sc.render.resolution_x = sc.render.resolution_y = TAILLE
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"
sc.view_settings.view_transform = "Standard"       # couleurs franches pour les pastilles
bg = next(nd for nd in sc.world.node_tree.nodes if nd.type == "BACKGROUND")
bg.inputs[0].default_value, bg.inputs[1].default_value = (1, 1, 1, 1), 0.45     # lumière douce partout, peu d'ombres
for ob in bpy.data.objects:
    if ob.type == "LIGHT":
        if ob.data.type == "SUN":
            ob.data.energy = 1.6
            ob.rotation_euler = (0.35, 0.0, 0.6)          # soleil presque à la verticale : ombres courtes
        else:
            ob.hide_render = True
    if ob.name.startswith(PLAFOND):
        ob.hide_render = True

for k in range(3):
    for i, nom in enumerate(GROUPES):
        c = bpy.data.collections.get(nom)
        if c:
            c.hide_render = i > k
    for i in range(3):
        c = bpy.data.collections.get(f"N{i}_Faits")
        if c:
            c.hide_render = i != k
    sc.render.filepath = os.path.join(SORTIE, f"plan_N{k}.png")
    bpy.ops.render.render(write_still=True)
