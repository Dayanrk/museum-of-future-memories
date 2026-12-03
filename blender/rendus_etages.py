"""Rendus de contrôle « maison de poupée » : chaque étage vu d'en haut, toiture et étages du dessus masqués,
plus la vue éclatée. Écrit les PNG dans OUT (variable globale, sinon blender/apercus/v4_etages/)."""
import bpy, os, json, time, traceback
from mathutils import Vector

OUT = globals().get("OUT") or os.path.join(os.path.dirname(bpy.data.filepath), "blender", "apercus", "v4_etages") + "/"
os.makedirs(OUT, exist_ok=True)
GROUPES = ["Etage_0_RDC_2006-2016", "Etage_1_1er_2016-2026", "Etage_2_2e_2026-2046", "Toiture_Combles"]
DZ = 14.0
sc = bpy.context.scene
log = {}


def vue(mode):
    for k, name in enumerate(GROUPES):
        show = True if mode in ("TOUT", "ECLATE") else k <= int(mode[1])
        c = bpy.data.collections.get(name)
        if c:
            c.hide_render = not show
        p = bpy.data.objects.get("PIVOT_" + name)
        if p:
            p.location.z = k * DZ if mode == "ECLATE" else 0.0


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
cd.clip_start, cd.clip_end = 0.1, 1000


def look(loc, target, lens):
    cd.lens = lens
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def shot(name, w=1600, h=900):
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.filepath = OUT + name
    t = time.time()
    bpy.ops.render.render(write_still=True)
    log[name] = round(time.time() - t, 1)


try:
    for mode, name in (("E0", "1_coupe_rez_de_chaussee.png"), ("E1", "2_coupe_1er_etage.png"),
                       ("E2", "3_coupe_2e_etage.png")):
        vue(mode)
        look((-72, -100, 92), (0, -9, 2 + 6 * int(mode[1])), 30)
        shot(name)
    vue("E2")
    look((-60, -36, 40), (-29, -6, 12), 28)          # gros plan : galerie ouest du 2e (hologrammes)
    shot("4_coupe_2e_galerie_ouest.png")
    vue("ECLATE")
    look((-150, -195, 140), (0, -10, 28), 30)
    shot("5_vue_eclatee.png")
except Exception:
    log["traceback"] = traceback.format_exc()
finally:
    vue("TOUT")
    sc.camera = prev_cam
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cd)
    with open(OUT + "rendus_etages_log.json", "w") as f:
        json.dump(log, f, indent=1)
