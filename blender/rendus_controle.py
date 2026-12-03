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
    # 1. vue aérienne extérieure (toit visible) : silhouette du palais
    cd.type = "PERSP"; cd.lens = 28
    look((70, -110, 70), (0, -5, 5))
    shot("v2_1_aerien_exterieur.png", 1600, 900)

    # 2. même vue, toit masqué : on voit le 2e étage et le jardin
    hide(["Toit"], True)
    shot("v2_2_aerien_sans_toit.png", 1600, 900)

    # 3. plan du rez-de-chaussée vu de dessus
    hide(["N1_", "N2_", "Ascenseur"], True)
    cd.type = "ORTHO"; cd.ortho_scale = 100
    cam.location = (0, -7, 80); cam.rotation_euler = (0, 0, 0)
    shot("v2_3_plan_N0.png", 1400, 1400)
    hide(["N1_", "N2_", "Ascenseur"], False)
    hide(["Toit"], False)

    # 4. jardin à hauteur d'œil
    cd.type = "PERSP"; cd.lens = 16
    look((0, -17, 1.7), (0, 10, 5))
    shot("v2_4_jardin.png", 1280, 720)

    # 5. palier 2026 vu depuis la galerie du 2e étage
    cd.lens = 16
    look((0, -23.0, 13.7), (0, -34, 10.2))
    shot("v2_5_palier_2026.png", 1280, 720)

    # 6. galerie ouest (Technologies & IA) au rez-de-chaussée et au 2e étage
    cd.lens = 16
    look((-29, -19, 1.7), (-29, 10, 1.2))
    shot("v2_6_galerie_N0.png", 1280, 720)
    look((-29, -19, 13.7), (-29, 10, 13.2))
    shot("v2_7_galerie_N2.png", 1280, 720)
except Exception:
    log["traceback"] = traceback.format_exc()
finally:
    hide(["Toit", "N1_", "N2_", "Ascenseur"], False)
    sc.camera = prev_cam
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cd)
    with open(OUT + "verif_v2_log.json", "w") as f:
        json.dump(log, f, indent=1)
