"""
Image de fond de la page d'accueil : la façade du musée au crépuscule, fenêtres éclairées.
Rendu en arrière-plan, sans modifier museum.blend :

  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/rendu_accueil.py -- --sortie site/assets

Écrit hero-face.png (vue de face), hero-trois-quarts.png (trois quarts) et hero-face-haut.png
(de face, légère plongée). Options : --vues hero-face-haut --res 2560x1440 --samples 32
"""
import bpy, sys, os, math
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
base = os.path.dirname(bpy.data.filepath)
def arg(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default
SORTIE = os.path.join(base, arg("--sortie", "site/assets"))
VUES_DEMANDEES = [v for v in arg("--vues", "").split(",") if v]   # vide = toutes
RES = arg("--res", "1920x1080")
SAMPLES = arg("--samples", 32)
os.makedirs(SORTIE, exist_ok=True)
sc = bpy.context.scene
coll = bpy.data.collections.new("ACCUEIL_TMP")
sc.collection.children.link(coll)

# ciel de crépuscule : horizon orangé, zénith bleu nuit
w = sc.world
nt = w.node_tree
for nd in list(nt.nodes):
    if nd.type not in ("OUTPUT_WORLD",):
        nt.nodes.remove(nd)
out = next(nd for nd in nt.nodes if nd.type == "OUTPUT_WORLD")
tc = nt.nodes.new("ShaderNodeTexCoord")
sep = nt.nodes.new("ShaderNodeSeparateXYZ")
cr = nt.nodes.new("ShaderNodeValToRGB")
bg = nt.nodes.new("ShaderNodeBackground")
nt.links.new(tc.outputs["Generated"], sep.inputs[0])
nt.links.new(sep.outputs["Z"], cr.inputs["Fac"])
nt.links.new(cr.outputs["Color"], bg.inputs["Color"])
nt.links.new(bg.outputs[0], out.inputs["Surface"])
el = cr.color_ramp.elements
el[0].position, el[0].color = 0.0, (0.62, 0.32, 0.20, 1)
el[1].position, el[1].color = 0.62, (0.015, 0.025, 0.07, 1)
mid = el.new(0.16)
mid.color = (0.20, 0.17, 0.30, 1)
bg.inputs["Strength"].default_value = 1.0

# soleil couchant rasant, venant du sud-ouest
for ob in bpy.data.objects:
    if ob.type == "LIGHT" and ob.data.type == "SUN":
        d = Vector((0.55, 0.8, -0.13)).normalized()
        ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        ob.data.energy, ob.data.color = 2.2, (1.0, 0.58, 0.32)
    if ob.name == "Lumiere_Escalier":
        ob.data.energy = 2500


def light(name, kind, loc, energy, color, size=1.0, target=None, spot=None):
    ld = bpy.data.lights.new(name, kind)
    ld.energy, ld.color = energy, color
    ld.shadow_soft_size = size
    if spot:
        ld.spot_size, ld.spot_blend = math.radians(spot), 0.6
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    if target:
        ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    coll.objects.link(ob)


# salles éclairées derrière les fenêtres de la façade sud et du pavillon
chaud = (1.0, 0.72, 0.42)
for n in range(3):
    z = n * 6 + 3.6
    for x, y in ((-7, -44), (0, -44), (7, -44), (-17, -31), (17, -31), (-29, -31), (29, -31)):
        light(f"Acc_Salle_{n}_{x}_{y}", "POINT", (x, y, z), 1400 if n != 1 else 700, chaud, 1.2)
# projecteurs au sol qui éclairent la façade du pavillon et le dôme
for x in (-11, -4, 4, 11):
    light(f"Acc_Projo_{x}", "SPOT", (x * 1.1, -60, -0.4), 9000, (1.0, 0.82, 0.6), 0.3,
          target=(x, -50.6, 13), spot=55)
light("Acc_Projo_Dome", "SPOT", (0, -64, 0.0), 14000, (1.0, 0.85, 0.65), 0.3, target=(0, -43, 29), spot=22)

# ------------------------------------------------------------------ abords « à la française » (rendu seulement)
import bmesh, random
random.seed(2046)


def mat(nom, rgb, rough=0.85, varier=0.0, echelle=60.0):
    m = bpy.data.materials.new(nom)
    m.use_nodes = True
    nt = m.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = rough
    if varier:     # légère variation de teinte (bruit) pour casser l'aplat
        nz = nt.nodes.new("ShaderNodeTexNoise")
        nz.inputs["Scale"].default_value = echelle
        mr = nt.nodes.new("ShaderNodeMapRange")
        mr.inputs["To Min"].default_value, mr.inputs["To Max"].default_value = 1 - varier, 1 + varier
        mx = nt.nodes.new("ShaderNodeMix")
        mx.data_type, mx.blend_type = "RGBA", "MULTIPLY"
        mx.inputs["Factor"].default_value = 1.0
        mx.inputs[6].default_value = (*rgb, 1)
        nt.links.new(nz.outputs["Fac"], mr.inputs["Value"])
        cv = nt.nodes.new("ShaderNodeCombineColor")
        for k in range(3):
            nt.links.new(mr.outputs["Result"], cv.inputs[k])
        nt.links.new(cv.outputs[0], mx.inputs[7])
        nt.links.new(mx.outputs[2], p.inputs["Base Color"])
    return m


def objet(nom, me, m, loc=(0, 0, 0), scale=(1, 1, 1)):
    if m and not me.materials:
        me.materials.append(m)
    ob = bpy.data.objects.new(nom, me)
    ob.location, ob.scale = loc, scale
    coll.objects.link(ob)
    return ob


def dalle(nom, x0, x1, y0, y1, z, m):
    me = bpy.data.meshes.new(nom)
    me.from_pydata([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], [], [(0, 1, 2, 3)])
    return objet(nom, me, m)


def boite(nom, x0, x1, y0, y1, z0, z1, m):
    me = bpy.data.meshes.new(nom)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bm.to_mesh(me)
    bm.free()
    return objet(nom, me, m, ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), (x1 - x0, y1 - y0, z1 - z0))


def forme(nom, fn, m, **kw):
    me = bpy.data.meshes.new(nom)
    bm = bmesh.new()
    fn(bm, **kw)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(me)
    bm.free()
    me.materials.append(m)
    return me


for nom in ("XVII_gazon", "XVII_pave"):          # remplacés par les abords ci-dessous
    if nom in bpy.data.objects:
        bpy.data.objects[nom].hide_render = True

ZS = -0.60
M_grav = mat("M_Acc_Gravier", (0.43, 0.39, 0.33), 0.95, 0.12, 300)
M_pel = mat("M_Acc_Pelouse", (0.075, 0.15, 0.045), 0.9, 0.18, 8)
M_pier = mat("M_Acc_Pierre", (0.66, 0.61, 0.53), 0.7)
M_if = mat("M_Acc_If", (0.02, 0.06, 0.025), 0.8, 0.15, 5)
M_fe = mat("M_Acc_Feuillage", (0.045, 0.10, 0.035), 0.85, 0.25, 1.5)
M_tr = mat("M_Acc_Tronc", (0.10, 0.07, 0.05), 0.9)

# terrain lointain : herbe qui se fond dans la brume du soir avec la distance (fausse perspective aérienne)
M_ter = mat("M_Acc_Terrain", (0.05, 0.095, 0.035), 0.95)
nt = M_ter.node_tree
geo, dis, mr, mx = (nt.nodes.new(t) for t in ("ShaderNodeNewGeometry", "ShaderNodeVectorMath", "ShaderNodeMapRange", "ShaderNodeMix"))
dis.operation = "DISTANCE"
dis.inputs[1].default_value = (0, -128, 0)
mr.inputs["From Min"].default_value, mr.inputs["From Max"].default_value = 180, 1400
mx.data_type = "RGBA"
mx.inputs[6].default_value = (0.05, 0.095, 0.035, 1)
mx.inputs[7].default_value = (0.55, 0.36, 0.30, 1)
nt.links.new(geo.outputs["Position"], dis.inputs[0])
nt.links.new(dis.outputs["Value"], mr.inputs["Value"])
nt.links.new(mr.outputs["Result"], mx.inputs["Factor"])
pr = nt.nodes["Principled BSDF"]
nt.links.new(mx.outputs[2], pr.inputs["Base Color"])
nt.links.new(mx.outputs[2], pr.inputs["Emission Color"])
nt.links.new(mr.outputs["Result"], pr.inputs["Emission Strength"])
dalle("Acc_Terrain", -3000, 3000, -3000, 3000, -0.66, M_ter)

dalle("Acc_Cour", -64, 64, -150, 52, ZS, M_grav)

# parterres : deux de chaque côté de l'allée centrale, bordure de pierre, ifs taillés aux angles
cone = forme("Acc_If", bmesh.ops.create_cone, M_if, cap_ends=True, segments=20, radius1=0.85, radius2=0.0, depth=3.0)
boule = forme("Acc_Houppier", bmesh.ops.create_uvsphere, M_fe, u_segments=18, v_segments=10, radius=1.0)
fut = forme("Acc_Tronc", bmesh.ops.create_cone, M_tr, cap_ends=True, segments=8, radius1=0.28, radius2=0.2, depth=1.0)
for sx in (-1, 1):
    for (a, b) in ((10.0, 25.0), (28.0, 43.0)):
        x0, x1 = sorted((sx * a, sx * b))
        y0, y1 = -71.0, -56.0
        boite(f"Acc_Bordure_{sx}_{a}", x0 - 0.35, x1 + 0.35, y0 - 0.35, y1 + 0.35, ZS, ZS + 0.14, M_pier)
        dalle(f"Acc_Parterre_{sx}_{a}", x0, x1, y0, y1, ZS + 0.15, M_pel)
        for cx in (x0 + 1.1, x1 - 1.1):
            for cy in (y0 + 1.1, y1 - 1.1):
                objet(f"Acc_If_{cx:.0f}_{cy:.0f}", cone, None, (cx, cy, ZS + 0.15 + 1.5))

# bosquets : masses d'arbres ronds sur les côtés et derrière le palais (cachent le bord du terrain)
def arbre(x, y):
    r = random.uniform(3.6, 5.4)
    h = random.uniform(2.8, 4.2)
    objet(f"Acc_Fut_{x:.0f}_{y:.0f}", fut, None, (x, y, ZS + h / 2), (1, 1, h))
    objet(f"Acc_Arbre_{x:.0f}_{y:.0f}", boule, None, (x, y, ZS + h + r * 0.8), (r, r, r * random.uniform(0.85, 1.05)))

pas = 8.5
for sx in (-1, 1):
    y = -76.0
    while y < 100:
        x = 54.0
        while x < 125:
            arbre(sx * (x + random.uniform(-2, 2)), y + random.uniform(-2, 2))
            x += pas
        y += pas
y = 56.0
while y < 115:
    x = -120.0
    while x < 121:
        arbre(x + random.uniform(-2, 2), y + random.uniform(-2, 2))
        x += pas
    y += pas

sc.render.engine = "BLENDER_EEVEE"
sc.eevee.taa_render_samples = SAMPLES
if hasattr(sc.eevee, "use_raytracing"):
    sc.eevee.use_raytracing = True
sc.render.resolution_x, sc.render.resolution_y = map(int, RES.split("x"))
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"

cd = bpy.data.cameras.new("CAM_Accueil")
cam = bpy.data.objects.new("CAM_Accueil", cd)
coll.objects.link(cam)
sc.camera = cam
cd.clip_end = 1500
VUES = (("hero-face", (0, -97, 1.3), (0, -50, 13.5), 28),
        ("hero-trois-quarts", (34, -100, 1.6), (-4, -45, 12.5), 30),
        ("hero-face-haut", (0, -128, 30), (0, -40, 14.0), 30))    # de face, légère plongée (page d'accueil v2)
for name, loc, target, lens in VUES:
    if VUES_DEMANDEES and name not in VUES_DEMANDEES:
        continue
    if name == "hero-face-haut":
        # vue plongeante : on voit surtout le bas du ciel, on resserre donc le dégradé pour qu'il tienne dans le cadre
        el[0].position, el[0].color = 0.0, (0.72, 0.40, 0.24, 1)
        mid.position, mid.color = 0.035, (0.30, 0.20, 0.32, 1)
        el[-1].position, el[-1].color = 0.15, (0.025, 0.035, 0.10, 1)
    name += ".png"
    cd.lens = lens
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = os.path.join(SORTIE, name)
    bpy.ops.render.render(write_still=True)
