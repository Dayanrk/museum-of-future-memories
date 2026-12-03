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

def look(loc, target):
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

def shot(name, w, h):
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.filepath = OUT + name
    t = time.time()
    bpy.ops.render.render(write_still=True)
    log[name] = round(time.time() - t, 1)

def set_coll_hidden(names, state):
    for n in names:
        c = next((c for c in bpy.data.collections if c.name.startswith(n)), None)
        if c:
            c.hide_render = state

def set_reperes(state):
    for c in bpy.data.collections:
        if c.name.endswith("_Reperes"):
            c.hide_render = state

try:
    # 1. coupe frontale (façades avant masquées)
    facades = [o for o in bpy.data.objects if o.name.endswith("_Facade_Avant")]
    for o in facades:
        o.hide_render = True
    cd.type = "ORTHO"; cd.ortho_scale = 112; cd.clip_end = 1000
    look((0, -160, 45), (0, 14, 16))
    shot("verif_1_coupe.png", 1800, 900)
    for o in facades:
        o.hide_render = False

    # 2. plan du niveau N1 vu de dessus (niveaux supérieurs masqués)
    upper = ["N2_", "N3_", "N4_", "Toit_", "Escalier_Honneur", "Ascenseur"]
    set_coll_hidden(upper, True)
    cd.type = "ORTHO"; cd.ortho_scale = 100; cd.clip_start = 0.1
    look((0, 17, 60), (0, 17, 0))
    cam.rotation_euler = (0, 0, 0)
    shot("verif_2_plan_N1.png", 1800, 700)
    set_coll_hidden(upper, False)

    # 3. grand escalier vu depuis le rez-de-chaussée
    cd.type = "PERSP"; cd.lens = 14; cd.clip_start = 0.1
    look((-10.5, 17.2, 1.7), (3, 28, 13))
    shot("verif_3_escalier.png", 1280, 720)

    # 4. palier 2026 vu depuis le niveau N2
    cd.lens = 18
    look((0, 17.5, 13.7), (0, 33.6, 17.0))
    shot("verif_4_palier_2026.png", 1280, 720)

    # 5. salle Santé N1 (archives) et N3 (souvenirs)
    cd.lens = 16
    look((-39, 1.2, 7.7), (-39, 13, 6.8))
    shot("verif_5_salle_N1.png", 1280, 720)
    look((-39, 1.2, 19.7), (-39, 13, 18.8))
    shot("verif_6_salle_N3.png", 1280, 720)
except Exception:
    log["traceback"] = traceback.format_exc()
finally:
    sc.camera = prev_cam
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cd)
    with open(OUT + "verif_log.json", "w") as f:
        json.dump(log, f, indent=1)
