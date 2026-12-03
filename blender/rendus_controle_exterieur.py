import bpy, math, json, time, traceback
from mathutils import Vector

OUT = "/private/tmp/claude-501/s/929607044380/scratchpad/"
sc = bpy.context.scene
log = {}
prev_cam = sc.camera
cd = bpy.data.cameras.new("VERIF_TMP")
cam = bpy.data.objects.new("VERIF_TMP", cd)
sc.collection.objects.link(cam)
sc.camera = cam
sc.render.engine = "BLENDER_EEVEE"
try:
    sc.eevee.taa_render_samples = 16
except Exception:
    pass
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
cd.clip_start = 0.1
cd.clip_end = 1000

def look(loc, target):
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

def shot(name, w, h):
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.filepath = OUT + name
    t = time.time()
    bpy.ops.render.render(write_still=True)
    log[name] = round(time.time() - t, 1)

def hide(prefixes, state):
    for c in bpy.data.collections:
        if any(c.name.startswith(p) for p in prefixes):
            c.hide_render = state

try:
    cd.type = "PERSP"
    # 1. vue aérienne sud-ouest : tout le palais
    cd.lens = 30
    look((-95, -125, 60), (0, -6, 8))
    shot("v3_1_aerien_sud_ouest.png", 1600, 900)
    # 2. pavillon d'entrée depuis la cour d'honneur (hauteur d'œil)
    cd.lens = 22
    look((0, -88, 1.1), (0, -50, 13))
    shot("v3_2_pavillon_entree.png", 1600, 900)
    # 3. façade sud-ouest et angle, de près
    cd.lens = 28
    look((-52, -62, 2.5), (-30, -36.3, 10))
    shot("v3_3_facade_angle.png", 1600, 900)
    # 4. façade sur jardin (nord) depuis le jardin
    cd.lens = 16
    look((0, -17, 1.7), (0, 22, 9))
    shot("v3_4_jardin_facade.png", 1600, 900)
    # 5. toitures vues du nord-est
    cd.lens = 30
    look((85, 95, 58), (0, 0, 14))
    shot("v3_5_toits_nord_est.png", 1600, 900)
    # 6. intérieur : galerie du 2e étage (croisées vues de l'intérieur)
    cd.lens = 16
    look((-29, -19, 13.7), (-29, 10, 13.2))
    shot("v3_6_galerie_N2.png", 1280, 720)
except Exception:
    log["traceback"] = traceback.format_exc()
finally:
    hide(["Toit", "N1_", "N2_", "Ascenseur"], False)
    sc.camera = prev_cam
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cd)
    with open(OUT + "verif_v2_log.json", "w") as f:
        json.dump(log, f, indent=1)
