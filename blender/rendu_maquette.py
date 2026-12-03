"""
Le musée en « maquette » isolée, pour la page d'accueil : lumière de jour, posé sur un socle avec ses parterres,
fond TRANSPARENT (PNG RGBA), vue de face légèrement plongeante avec une longue focale (effet illustration 3D).
Rendu en arrière-plan, sans modifier museum.blend :

  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/rendu_maquette.py -- \
      --sortie site/assets/maquette.png [--res 3000x1800 --samples 32]
"""
import bpy, bmesh, sys, os, math
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
def arg(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default

base = os.path.dirname(bpy.data.filepath)
SORTIE = os.path.join(base, arg("--sortie", "site/assets/maquette.png"))
RES = arg("--res", "3000x1800")
SAMPLES = arg("--samples", 32)
sc = bpy.context.scene
coll = bpy.data.collections.new("MAQUETTE_TMP")
sc.collection.children.link(coll)


def mat(nom, rgb, rough=0.85):
    m = bpy.data.materials.new(nom)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = rough
    return m


def objet(nom, me, m=None, loc=(0, 0, 0), scale=(1, 1, 1)):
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


# le terrain et le parvis disparaissent : il ne reste que le palais (avec son jardin intérieur)
for nom in ("XVII_gazon", "XVII_pave"):
    if nom in bpy.data.objects:
        bpy.data.objects[nom].hide_render = True

# socle de maquette : dalle de pierre claire, dessus en gravier, parterres et ifs devant l'entrée
ZS = -0.60
M_socle = mat("M_Maq_Socle", (0.55, 0.51, 0.45), 0.6)
M_grav = mat("M_Maq_Gravier", (0.64, 0.59, 0.51), 0.95)
M_pel = mat("M_Maq_Pelouse", (0.16, 0.30, 0.10), 0.9)
M_pier = mat("M_Maq_Bordure", (0.86, 0.83, 0.77), 0.6)
M_if = mat("M_Maq_If", (0.05, 0.14, 0.05), 0.8)
X0, X1, Y0, Y1 = -50.0, 50.0, -80.0, 46.0
boite("Maq_Socle", X0, X1, Y0, Y1, ZS - 2.4, ZS - 0.02, M_socle)
dalle("Maq_Gravier", X0, X1, Y0, Y1, ZS, M_grav)
cone_me = bpy.data.meshes.new("Maq_If")
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=0.85, radius2=0.0, depth=3.0)
for f in bm.faces:
    f.smooth = True
bm.to_mesh(cone_me)
bm.free()
cone_me.materials.append(M_if)
for sx in (-1, 1):
    for (a, b) in ((10.0, 25.0), (28.0, 43.0)):
        x0, x1 = sorted((sx * a, sx * b))
        y0, y1 = -72.0, -57.0
        boite(f"Maq_Bordure_{sx}_{a}", x0 - 0.35, x1 + 0.35, y0 - 0.35, y1 + 0.35, ZS, ZS + 0.14, M_pier)
        dalle(f"Maq_Parterre_{sx}_{a}", x0, x1, y0, y1, ZS + 0.15, M_pel)
        for cx in (x0 + 1.1, x1 - 1.1):
            for cy in (y0 + 1.1, y1 - 1.1):
                objet(f"Maq_If_{cx:.0f}_{cy:.0f}", cone_me, None, (cx, cy, ZS + 0.15 + 1.5))

# lumière de jour douce : ciel clair uniforme + soleil chaud venant de l'avant gauche
w = sc.world
nt = w.node_tree
bg = next(nd for nd in nt.nodes if nd.type == "BACKGROUND")
for lk in list(bg.inputs[0].links):
    nt.links.remove(lk)
bg.inputs[0].default_value = (0.80, 0.84, 0.90, 1)
bg.inputs[1].default_value = 0.6
for ob in bpy.data.objects:
    if ob.type == "LIGHT" and ob.data.type == "SUN":
        d = Vector((0.78, 0.50, -0.42)).normalized()     # lumière rasante : relief de la façade
        ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        ob.data.energy, ob.data.color = 3.6, (1.0, 0.95, 0.88)
        if hasattr(ob.data, "angle"):
            ob.data.angle = math.radians(3)

# en plein jour les lampes intérieures ne comptent pas : sans ombres, elles laissent la réserve
# d'ombres au soleil (sinon « Shadow buffer full » en haute définition et le relief disparaît)
for ob in bpy.data.objects:
    if ob.type == "LIGHT" and ob.data.type != "SUN":
        ob.data.use_shadow = False
if hasattr(sc.eevee, "shadow_pool_size"):
    sc.eevee.shadow_pool_size = "1024"

sc.render.engine = "BLENDER_EEVEE"
sc.eevee.taa_render_samples = SAMPLES
if hasattr(sc.eevee, "use_raytracing"):
    sc.eevee.use_raytracing = True
sc.render.film_transparent = True
sc.view_settings.exposure = -0.3
for look in ("AgX - Medium High Contrast", "AgX - High Contrast"):
    try:
        sc.view_settings.look = look
        break
    except TypeError:
        pass
sc.render.resolution_x, sc.render.resolution_y = map(int, RES.split("x"))
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGBA"

# longue focale, de loin et un peu d'en haut : perspective douce, façon illustration
cd = bpy.data.cameras.new("CAM_Maquette")
cd.lens, cd.clip_start, cd.clip_end = 60, 1.0, 2000
cam = bpy.data.objects.new("CAM_Maquette", cd)
coll.objects.link(cam)
sc.camera = cam
cam.location = (0, -330, 85)
cam.rotation_euler = (Vector((0, -20, 8)) - cam.location).to_track_quat("-Z", "Y").to_euler()
sc.render.filepath = SORTIE
bpy.ops.render.render(write_still=True)
