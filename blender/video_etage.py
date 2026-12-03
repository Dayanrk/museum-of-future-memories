"""
Vidéo de visite d'un étage, rendue par Blender en arrière-plan (sans toucher à museum.blend) :

  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/video_etage.py -- \
      --etage 1 --duree 55 --fps 24 --res 1280x720 --samples 4 --rt 0 --sortie videos/visite_1er_etage

- Caméra à hauteur d'œil (1,60 m) qui fait le tour complet de l'étage par les portes d'enfilade :
  Planète (salle sud-est), Santé (aile est), Sciences (aile nord), Technologies & IA (aile ouest),
  arrivée dans la salle Planète sud-ouest, face à l'escalier d'honneur.
- Les images PNG sont écrites dans <sortie>/images/ ; une image déjà rendue n'est pas refaite
  (on peut relancer après une interruption). Assemblage ensuite avec ffmpeg.
- --test N : rend seulement N images réparties sur le trajet, pour mesurer le temps.
- --photos nom:image,... : rend seulement ces images (ex. en 1920x1080, 16 échantillons) dans <sortie>/photos/.
"""
import bpy, sys, os, math, time, json
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
def arg(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default

ETAGE = arg("--etage", 1)
DUREE = arg("--duree", 60.0)
FPS = arg("--fps", 24)
RES = arg("--res", "1280x720")
SAMPLES = arg("--samples", 8)
RT = arg("--rt", 1)
TEST = arg("--test", 0)
base = os.path.dirname(bpy.data.filepath)
SORTIE = os.path.join(base, arg("--sortie", f"videos/visite_etage_{ETAGE}"))
IMG = os.path.join(SORTIE, "images")
os.makedirs(IMG, exist_ok=True)

H, EYE = 6.0, 1.6
Z = ETAGE * H + EYE

# ------------------------------------------------------------------ trajet (centre des enfilades)
# Chaque porte est franchie par un petit segment perpendiculaire au mur (D = 1,4 m de part et d'autre) :
# la courbe lissée passe alors exactement au centre de la porte, bien droite ; les virages se font
# dans les salles. (Version précédente : le virage coupait l'angle au ras du chambranle.)
D = 1.4
WAY = [(12.8, -29.0),                                        # entrée de la salle Planète sud-est
       (22 - D, -29.0), (22 + D, -29.0),                     # porte vers l'angle sud-est (Santé)
       (29.0, -22 - D), (29.0, -22 + D),                     # porte vers la galerie est
       (29.0, 22 - D), (29.0, 22 + D),                       # porte vers l'angle nord-est (Sciences)
       (22 + D, 29.0), (22 - D, 29.0),                       # porte vers la galerie nord
       (-22 + D, 29.0), (-22 - D, 29.0),                     # porte vers l'angle nord-ouest (Technologies & IA)
       (-29.0, 22 + D), (-29.0, 22 - D),                     # porte vers la galerie ouest
       (-29.0, -22 + D), (-29.0, -22 - D),                   # porte vers l'angle sud-ouest (Planète)
       (-22 - D, -29.0), (-22 + D, -29.0),                   # porte vers la salle Planète sud-ouest
       (-14.5, -29.0)]                                       # arrivée, face à l'escalier d'honneur


def chaikin(pts, it=4):
    for _ in range(it):
        out = [pts[0]]
        for a, b in zip(pts, pts[1:]):
            out += [a.lerp(b, 0.25), a.lerp(b, 0.75)]
        out.append(pts[-1])
        pts = out
    return pts


P = chaikin([Vector((x, y, Z)) for x, y in WAY])
CUM = [0.0]
for a, b in zip(P, P[1:]):
    CUM.append(CUM[-1] + (b - a).length)
LONG = CUM[-1]


def at(s):
    # au-delà des extrémités on prolonge la dernière direction : le regard « 7 m devant » reste
    # horizontal jusqu'au bout (sinon il pique vers le sol pendant l'arrivée)
    if s >= LONG:
        return P[-1] + (P[-1] - P[-2]).normalized() * (s - LONG)
    if s <= 0.0:
        return P[0] + (P[1] - P[0]).normalized() * s
    lo, hi = 0, len(CUM) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        lo, hi = (mid, hi) if CUM[mid] <= s else (lo, mid)
    seg = CUM[hi] - CUM[lo]
    return P[lo].lerp(P[hi], (s - CUM[lo]) / seg if seg else 0.0)


def smooth(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


# profil de vitesse : démarrage 2,5 s, arrivée 3 s, pause finale 1,5 s
N = int(round(DUREE * FPS))
T_ACC, T_DEC, T_HOLD = 2.5, 3.0, 1.5
T_MOVE = DUREE - T_HOLD
v = LONG / (T_MOVE - T_ACC / 2 - T_DEC / 2)


def dist(t):
    if t <= T_ACC:
        return 0.5 * v * t * t / T_ACC
    if t <= T_MOVE - T_DEC:
        return v * (t - T_ACC / 2)
    if t <= T_MOVE:
        r = T_MOVE - t
        return LONG - 0.5 * v * r * r / T_DEC
    return LONG


# ------------------------------------------------------------------ caméra
sc = bpy.context.scene
cd = bpy.data.cameras.new("CAM_Video_Visite")
cd.lens, cd.clip_start, cd.clip_end = 20, 0.05, 500
cam = bpy.data.objects.new("CAM_Video_Visite", cd)
sc.collection.objects.link(cam)
sc.camera = cam
prev = None
for f in range(1, N + 1):
    t = (f - 1) / FPS
    s = dist(t)
    pos = at(s)
    ahead = at(s + 7.0) - pos       # regard 7 m devant : rotation douce (≈1°/image max)
    ahead.z -= 0.3
    d = ahead.normalized() if ahead.length > 1e-3 else Vector((1, 0, 0))
    e = d.to_track_quat("-Z", "Y").to_euler("XYZ", prev) if prev else d.to_track_quat("-Z", "Y").to_euler("XYZ")
    prev = e
    cam.location, cam.rotation_euler = pos, e
    cam.keyframe_insert("location", frame=f)
    cam.keyframe_insert("rotation_euler", frame=f)

# ------------------------------------------------------------------ rendu (réglages « intérieur »)
sc.frame_start, sc.frame_end = 1, N
sc.render.fps = FPS
sc.render.resolution_x, sc.render.resolution_y = map(int, RES.split("x"))
sc.render.resolution_percentage = 100
sc.render.engine = "BLENDER_EEVEE"
sc.eevee.taa_render_samples = SAMPLES
for attr, val in (("use_raytracing", bool(RT)), ("use_motion_blur", False)):
    if hasattr(sc.eevee, attr):
        setattr(sc.eevee, attr, val)
sc.render.use_motion_blur = False
bg = next(nd for nd in sc.world.node_tree.nodes if nd.type == "BACKGROUND")
bg.inputs[0].default_value = (0.55, 0.62, 0.75, 1)    # ciel plus neutre et plus faible : intérieur chaud
bg.inputs[1].default_value = 0.25
for ob in bpy.data.objects:                             # lustres sans ombres portées (rendu bien plus rapide)
    if ob.type == "LIGHT" and "_Lustre_" in ob.name:
        ob.data.use_shadow = False
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"
sc.render.use_overwrite = False
sc.render.use_placeholder = True    # plusieurs Blender peuvent rendre la même séquence en parallèle
sc.render.filepath = os.path.join(IMG, "img_")

info = {"etage": ETAGE, "images": N, "longueur_m": round(LONG, 1), "vitesse_m_s": round(v, 2)}
PHOTOS = arg("--photos", "")        # ex. --photos debut_1:1,fin_1:1320 -> <sortie>/photos/debut_1.png ...
if PHOTOS:
    os.makedirs(os.path.join(SORTIE, "photos"), exist_ok=True)
    tm = {}
    for item in PHOTOS.split(","):
        nom, f = item.split(":")
        sc.frame_set(int(f))
        sc.render.filepath = os.path.join(SORTIE, "photos", nom + ".png")
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        tm[nom] = round(time.time() - t0, 1)
    info["photos_secondes"] = tm
    with open(os.path.join(SORTIE, "photos", "photos.json"), "w") as fh:
        json.dump(info, fh, indent=1)
elif TEST:
    tm = {}
    for k in range(TEST):
        f = 1 + int(k * (N - 1) / max(1, TEST - 1))
        sc.frame_set(f)
        sc.render.filepath = os.path.join(SORTIE, f"test_rt{RT}_s{SAMPLES}_{f:04d}.png")
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        tm[f] = round(time.time() - t0, 2)
    info["test_secondes"] = tm
    with open(os.path.join(SORTIE, f"test_rt{RT}_s{SAMPLES}.json"), "w") as fh:
        json.dump(info, fh, indent=1)
else:
    with open(os.path.join(SORTIE, "rendu.json"), "w") as fh:
        json.dump(info, fh, indent=1)
    bpy.ops.render.render(animation=True)
