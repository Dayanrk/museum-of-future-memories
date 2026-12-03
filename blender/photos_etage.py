"""
Photos fixes de l'intérieur d'un étage (début et fin de la visite), rendues en arrière-plan :

  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/photos_etage.py -- \
      --sortie videos/visite_1er_etage/photos [--seules debut_2,fin_1]

Mêmes réglages de lumière que la vidéo (ciel neutre faible, lustres sans ombres), 1920x1080, 16 échantillons.
"""
import bpy, sys, os, json, time
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
def arg(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default

base = os.path.dirname(bpy.data.filepath)
SORTIE = os.path.join(base, arg("--sortie", "videos/visite_1er_etage/photos"))
SEULES = [s for s in arg("--seules", "").split(",") if s]
os.makedirs(SORTIE, exist_ok=True)
Z = 6.0 + 1.6     # 1er étage, hauteur d'œil

# nom -> (position caméra x, y), (point visé x, y, z), focale
VUES = {
    "debut_1_entree_planete":  ((12.8, -29.0), (22.0, -29.0, 7.4), 20),   # salle Planète sud-est, porte vers la Santé
    "debut_2_salon_sante":     ((23.5, -27.5), (31.0, -31.0, 7.6), 20),   # salon d'angle sud-est (Santé)
    "debut_3_galerie_sante":   ((29.0, -19.0), (29.0, 10.0, 7.3), 20),    # galerie est (Santé)
    "fin_1_galerie_technos":   ((-29.0, 19.0), (-29.0, -10.0, 7.3), 20),  # galerie ouest (Technologies & IA)
    "fin_2_salon_planete":     ((-23.0, -27.0), (-31.0, -31.0, 8.0), 17), # salon d'angle sud-ouest (Planète)
    "fin_3_derniere_salle":    ((-13.8, -27.6), (-22.0, -30.2, 7.4), 20), # dernière salle, regard vers l'ouest
}

sc = bpy.context.scene
cd = bpy.data.cameras.new("CAM_Photos")
cd.clip_start, cd.clip_end = 0.05, 500
cam = bpy.data.objects.new("CAM_Photos", cd)
sc.collection.objects.link(cam)
sc.camera = cam

sc.render.engine = "BLENDER_EEVEE"
sc.eevee.taa_render_samples = arg("--samples", 16)
if hasattr(sc.eevee, "use_raytracing"):
    sc.eevee.use_raytracing = True
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1920, 1080, 100
bg = next(nd for nd in sc.world.node_tree.nodes if nd.type == "BACKGROUND")
bg.inputs[0].default_value = (0.55, 0.62, 0.75, 1)
bg.inputs[1].default_value = 0.25
for ob in bpy.data.objects:
    if ob.type == "LIGHT" and "_Lustre_" in ob.name:
        ob.data.use_shadow = False
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"

tm = {}
for nom, ((x, y), cible, lens) in VUES.items():
    if SEULES and not any(nom.startswith(s) for s in SEULES):
        continue
    cd.lens = lens
    cam.location = (x, y, Z)
    cam.rotation_euler = (Vector(cible) - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = os.path.join(SORTIE, nom + ".png")
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    tm[nom] = round(time.time() - t0, 1)
with open(os.path.join(SORTIE, "photos.json"), "w") as fh:
    json.dump({"secondes": tm}, fh, indent=1)
