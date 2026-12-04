"""
Maquette grise du « Musée des Souvenirs du Futur » (Nuit de l'Info 2026) — version 2.

Grand palais CARRÉ de 3 étages autour d'un JARDIN central.
  N0  Rez-de-chaussée  2006–2016  (Archives : objet réel + petit hologramme explicatif)
  N1  1er étage        2016–2026  (Archives)
      Palier 2026 : palier intermédiaire de l'escalier d'honneur, entre N1 et N2 (la Faille)
  N2  2e étage         2026–2046  (Souvenirs : hologrammes seuls)
  Jardin central : le Jardin de 2046, conclusion de la visite (accessible depuis le rez-de-chaussée)

Chaque côté du carré garde le même thème à tous les étages :
  Sud = Planète | Est = Santé | Nord = Sciences (maths, physique, espace) | Ouest = Technologies & IA
Le pavillon d'entrée (au sud) contient le hall d'accueil ; derrière lui, la cage de l'escalier d'honneur.
100 pièces : 32 (N0) + 32 (N1) + 36 (N2).

Relancer le script reconstruit tout (il supprime d'abord la collection « MUSEE »).
Axes : X = est, Y = nord, Z = hauteur, origine au centre du jardin. Unités : mètres.
"""
import bpy, bmesh, math, json, os, tempfile
from mathutils import Matrix, Vector

# ------------------------------------------------------------------ paramètres
H = 6.0            # hauteur d'un étage (sol à sol)
SLAB = 0.3         # épaisseur des planchers
T = 0.6            # épaisseur des murs
HT = T / 2
OUT = 36           # demi-côté extérieur du carré (72 m x 72 m)
IN = 22            # demi-côté du jardin (44 m x 44 m) -> ailes de 14 m de profondeur
PAV_Y0 = -50       # pavillon d'entrée : x -12..12, y -50..-36
STEPS, RUN = 15, 0.45
RISE = (H / 2) / STEPS
ROOF_Z = 3 * H

LEVELS = [  # index, code, libellé, période, ère
    (0, "N0", "Rez-de-chaussée", "2006–2016", "archive"),
    (1, "N1", "1er étage", "2016–2026", "archive"),
    (2, "N2", "2e étage", "2026–2046", "souvenir"),
]
THEMES = {"S": "Planète", "E": "Santé", "N": "Sciences", "W": "Technologies & IA"}

# salles : code, x0, x1, y0, y1, côté (thème), type
ROOMS = [
    ("SO",  -36, -22, -36, -22, "S", "coin"),     # coin sud-ouest
    ("S_O", -22, -12, -36, -22, "S", "petite"),   # aile sud, partie ouest
    ("S_E",  12,  22, -36, -22, "S", "petite"),   # aile sud, partie est
    ("SE",   22,  36, -36, -22, "E", "coin"),
    ("E",    22,  36, -22,  22, "E", "galerie"),
    ("NE",   22,  36,  22,  36, "N", "coin"),
    ("N",   -22,  22,  22,  36, "N", "galerie"),
    ("NO",  -36, -22,  22,  36, "W", "coin"),
    ("O",   -36, -22, -22,  22, "W", "galerie"),
]
LOG_PATH = globals().get("LOG_PATH") or os.path.join(tempfile.gettempdir(), "museum_build_log.json")
log = {"objets": 0, "pieces": 0, "cameras": 0}

# ------------------------------------------------------------------ nettoyage
def purge():
    root = bpy.data.collections.get("MUSEE")
    if root:
        def walk(c):
            yield c
            for ch in c.children:
                yield from walk(ch)
        colls = list(walk(root))
        for c in colls:
            for ob in list(c.objects):
                bpy.data.objects.remove(ob, do_unlink=True)
        for c in reversed(colls):
            bpy.data.collections.remove(c)
    for block in (bpy.data.meshes, bpy.data.curves, bpy.data.cameras, bpy.data.lights):
        for d in list(block):
            if d.users == 0:
                block.remove(d)

# ------------------------------------------------------------------ outils
def new_coll(name, parent):
    c = bpy.data.collections.new(name)
    parent.children.link(c)
    return c

def material(name, color, alpha=1.0, emit=None, strength=0.0, rough=0.6, metal=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    nt = m.node_tree
    p = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if p is None:
        p = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None) or nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(p.outputs[0], out.inputs[0])
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Alpha"].default_value = alpha
    if emit:
        p.inputs["Emission Color"].default_value = (*emit, 1)
        p.inputs["Emission Strength"].default_value = strength
    m.diffuse_color = (*color, alpha)
    if alpha < 1:
        for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            try:
                setattr(m, attr, val)
            except Exception:
                pass
    return m

FACES = lambda i: [(i, i + 3, i + 2, i + 1), (i + 4, i + 5, i + 6, i + 7), (i, i + 1, i + 5, i + 4),
                   (i + 1, i + 2, i + 6, i + 5), (i + 2, i + 3, i + 7, i + 6), (i + 3, i, i + 4, i + 7)]

class MB:
    """Accumule plusieurs boîtes dans un seul objet maillage."""
    def __init__(self):
        self.v, self.f = [], []

    def box(self, x0, x1, y0, y1, z0, z1):
        x0, x1 = sorted((x0, x1)); y0, y1 = sorted((y0, y1)); z0, z1 = sorted((z0, z1))
        if x1 - x0 < 1e-4 or y1 - y0 < 1e-4 or z1 - z0 < 1e-4:
            return
        i = len(self.v)
        self.v += [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                   (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        self.f += FACES(i)

    def build(self, name, coll, mat):
        if not self.v:
            return None
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        me.update()
        me.materials.append(mat)
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        log["objets"] += 1
        return ob

def bm_obj(name, coll, mat, bm, loc=(0, 0, 0), parent=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    if parent:
        ob.parent = parent
    ob.location = loc
    log["objets"] += 1
    return ob

def box_obj(name, coll, mat, size, loc, parent=None):
    mb = MB()
    sx, sy, sz = size
    mb.box(-sx / 2, sx / 2, -sy / 2, sy / 2, 0, sz)
    ob = mb.build(name, coll, mat)
    if parent:
        ob.parent = parent
    ob.location = loc
    return ob

def cyl_obj(name, coll, mat, r, depth, loc, parent=None, seg=32):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r, depth=depth)
    bmesh.ops.translate(bm, vec=(0, 0, depth / 2), verts=bm.verts)
    return bm_obj(name, coll, mat, bm, loc, parent)

def sphere_obj(name, coll, mat, r, loc, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=r)
    return bm_obj(name, coll, mat, bm, loc, parent)

def label(name, coll, mat, body, loc, size=0.9, rot=(0, 0, 0)):
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = body
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.size = size
    cu.materials.append(mat)
    ob = bpy.data.objects.new(name, cu)
    ob.location = loc
    ob.rotation_euler = rot
    coll.objects.link(ob)
    log["objets"] += 1
    return ob

def camera(name, coll, loc, rot=(math.pi / 2, 0, 0), lens=18):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.clip_end = 500
    ob = bpy.data.objects.new(name, cd)
    ob.location = loc
    ob.rotation_euler = rot
    coll.objects.link(ob)
    log["cameras"] += 1
    return ob

OPENINGS = []   # baies de tous les murs, relues par facades_xvii.py (façades) et interieur_etage.py

def add_wall(mb, axis, fixed, a, b, z0, z1, openings=(), ext=None):
    """Mur le long de X (axis='x', à Y=fixed) ou de Y (axis='y', à X=fixed).
    openings : (centre, largeur, bas, haut) avec bas/haut relatifs à z0.
    ext : côté façade (+1 / -1 selon l'axe normal) ; si donné, les baies sont enregistrées."""
    for c, w, zb, zt in openings:     # toutes les baies ; ext=None pour les cloisons intérieures
        OPENINGS.append({"axis": axis, "fixed": fixed, "ext": ext, "z0": z0,
                         "c": c, "w": w, "zb": zb, "zt": zt})
    def seg(s, e, zs, ze):
        if axis == "x":
            mb.box(s, e, fixed - HT, fixed + HT, zs, ze)
        else:
            mb.box(fixed - HT, fixed + HT, s, e, zs, ze)
    cur = a
    for c, w, zb, zt in sorted(openings, key=lambda o: o[0]):
        s, e = c - w / 2, c + w / 2
        seg(cur, s, z0, z1)
        seg(s, e, z0, z0 + zb)
        seg(s, e, z0 + zt, z1)
        cur = e
    seg(cur, b, z0, z1)

WIN_TOP = 4.6                                # haut des fenêtres (plus bas au 2e étage, sous l'entablement)
WIN = lambda c: (c, 2.2, 1.0, WIN_TOP)      # fenêtre haute
DOOR = lambda c: (c, 3.2, 0.0, 4.2)         # porte d'enfilade
GDOOR = lambda c: (c, 3.0, 0.0, 4.4)        # porte-fenêtre vers le jardin
def wins(a, b, step=6.0, margin=3.0):
    n = int((b - a - 2 * margin) // step) + 1
    start = (a + b) / 2 - (n - 1) * step / 2
    return [start + i * step for i in range(n)]

# ------------------------------------------------------------------ construction
purge()
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
root = bpy.data.collections.new("MUSEE")
scene.collection.children.link(root)

M = {
    "sol": [material(f"M_Sol_N{i}", c, rough=0.4) for i, c in enumerate(
        [(0.55, 0.62, 0.70), (0.58, 0.68, 0.58), (0.66, 0.58, 0.76)])],
    "mur": material("M_Mur_Pierre", (0.86, 0.83, 0.77), rough=0.7),
    "facade": material("M_Facade", (0.80, 0.76, 0.68), rough=0.7),
    "toit": material("M_Toit_Ardoise", (0.35, 0.37, 0.40), rough=0.6),
    "escalier": material("M_Escalier_Marbre", (0.90, 0.89, 0.86), rough=0.3),
    "garde": material("M_Garde_Corps", (0.12, 0.12, 0.13), rough=0.4, metal=0.8),
    "verre": material("M_Verre", (0.75, 0.88, 0.95), alpha=0.18, rough=0.05),
    "socle": material("M_Socle", (0.95, 0.95, 0.93), rough=0.5),
    "objet": material("M_Objet_Reel", (0.90, 0.45, 0.15), rough=0.5),
    "projecteur": material("M_Projecteur", (0.25, 0.20, 0.12), rough=0.3, metal=0.9),
    "holo": material("M_Hologramme", (0.30, 0.85, 1.0), alpha=0.35, emit=(0.30, 0.85, 1.0), strength=4.0),
    "texte": material("M_Repere_Texte", (0.08, 0.08, 0.10)),
    "mobilier": material("M_Mobilier", (0.45, 0.32, 0.20), rough=0.6),
    "cuivre": material("M_Cuivre_Coupole", (0.30, 0.55, 0.48), rough=0.4, metal=0.6),
    "pelouse": material("M_Pelouse", (0.25, 0.50, 0.20), rough=0.9),
    "allee": material("M_Allee_Gravier", (0.80, 0.75, 0.62), rough=0.9),
    "eau": material("M_Eau", (0.20, 0.45, 0.60), alpha=0.7, rough=0.05),
    "tronc": material("M_Tronc", (0.35, 0.25, 0.15), rough=0.9),
    "feuillage": material("M_Feuillage", (0.20, 0.42, 0.18), rough=0.9),
}

def holo_fresnel(m):
    """Hologramme : centre presque transparent, bords lumineux, fines lignes horizontales."""
    nt = m.node_tree
    if nt.nodes.get("Holo_Bord"):
        return
    p = next(nd for nd in nt.nodes if nd.type == "BSDF_PRINCIPLED")
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.name = "Holo_Bord"
    lw.inputs["Blend"].default_value = 0.3
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["To Min"].default_value, mr.inputs["To Max"].default_value = 0.05, 0.75
    nt.links.new(lw.outputs["Facing"], mr.inputs["Value"])
    nt.links.new(mr.outputs["Result"], p.inputs["Alpha"])
    wv = nt.nodes.new("ShaderNodeTexWave")
    wv.wave_type, wv.bands_direction = "BANDS", "Z"
    wv.inputs["Scale"].default_value = 18.0
    tc = nt.nodes.new("ShaderNodeTexCoord")
    nt.links.new(tc.outputs["Object"], wv.inputs["Vector"])
    m2 = nt.nodes.new("ShaderNodeMapRange")
    m2.inputs["To Min"].default_value, m2.inputs["To Max"].default_value = 1.0, 3.0
    nt.links.new(wv.outputs["Fac"], m2.inputs["Value"])
    nt.links.new(m2.outputs["Result"], p.inputs["Emission Strength"])

holo_fresnel(M["holo"])

cam_coll = new_coll("Cameras_360", root)
stair_coll = new_coll("Escalier_Honneur", root)
inventaire = []

def ring_slab(mb, z0, z1, stair_full):
    """Plancher en anneau autour du jardin + pavillon + cage d'escalier."""
    if stair_full:
        mb.box(-OUT, OUT, -OUT, -IN, z0, z1)
    else:
        mb.box(-OUT, -12, -OUT, -IN, z0, z1)
        mb.box(12, OUT, -OUT, -IN, z0, z1)
    mb.box(-OUT, OUT, IN, OUT, z0, z1)
    mb.box(-OUT, -IN, -IN, IN, z0, z1)
    mb.box(IN, OUT, -IN, IN, z0, z1)
    mb.box(-12, 12, PAV_Y0, -OUT, z0, z1)
    if not stair_full:   # galerie en U autour du vide de l'escalier
        mb.box(-12, -8.7, -OUT, -IN, z0, z1)
        mb.box(8.7, 12, -OUT, -IN, z0, z1)
        mb.box(-8.7, 8.7, -25.3, -IN, z0, z1)

def piece(ec, pid, x, y, z0, code, periode, ere, side, room, slot, taille):
    a = bpy.data.objects.new(pid, None)
    a.empty_display_type = "PLAIN_AXES"
    a.empty_display_size = 0.6
    a.location = (x, y, z0)
    ec.objects.link(a)
    a["niveau"], a["periode"], a["ere"] = code, periode, ere
    a["theme"], a["salle"], a["emplacement"], a["taille"] = THEMES[side], room, slot, taille
    if ere == "archive":
        if taille == "petite":
            box_obj(f"{pid}_Socle", ec, M["socle"], (1.2, 1.2, 0.9), (0, 0, 0), a)
            box_obj(f"{pid}_Vitrine", ec, M["verre"], (1.2, 1.2, 0.9), (0, 0, 0.9), a)
            box_obj(f"{pid}_Objet", ec, M["objet"], (0.35, 0.35, 0.35), (0, 0, 1.05), a)
            cyl_obj(f"{pid}_Holo", ec, M["holo"], 0.35, 0.6, (0, 0, 2.1), a)
        elif taille == "moyenne":
            box_obj(f"{pid}_Socle", ec, M["socle"], (1.0, 1.0, 1.0), (0, 0, 0), a)
            sphere_obj(f"{pid}_Objet", ec, M["objet"], 0.4, (0, 0, 1.4), a)
            cyl_obj(f"{pid}_Holo", ec, M["holo"], 0.4, 0.8, (0, 0, 2.0), a)
        else:
            box_obj(f"{pid}_Socle", ec, M["socle"], (3.2, 3.2, 0.4), (0, 0, 0), a)
            box_obj(f"{pid}_Objet", ec, M["objet"], (2.2, 1.6, 1.4), (0, 0, 0.4), a)
            cyl_obj(f"{pid}_Holo", ec, M["holo"], 1.0, 1.2, (0, 0, 2.3), a)
        a["presentation"] = "objet + hologramme explicatif"
    else:
        if taille == "phare":
            cyl_obj(f"{pid}_Projecteur", ec, M["projecteur"], 1.6, 0.15, (0, 0, 0), a)
            cyl_obj(f"{pid}_Holo", ec, M["holo"], 1.4, 3.4, (0, 0, 0.15), a)
        else:
            cyl_obj(f"{pid}_Projecteur", ec, M["projecteur"], 0.7, 0.12, (0, 0, 0), a)
            cyl_obj(f"{pid}_Holo", ec, M["holo"], 0.6, 1.9, (0, 0, 0.12), a)
        a["presentation"] = "hologramme seul"
    log["pieces"] += 1
    inventaire.append({"id": pid, "niveau": code, "periode": periode, "ere": ere,
                       "salle": room, "theme": THEMES[side], "emplacement": slot, "taille": taille,
                       "presentation": a["presentation"], "position": [round(x, 2), round(y, 2), round(z0, 2)]})

def slots_for(rc, x0, x1, y0, y1, kind, top):
    """Emplacements des pièces d'une salle : liste de (x, y, taille)."""
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    if kind == "coin":
        sx = -1 if cx < 0 else 1
        sy = -1 if cy < 0 else 1
        s = [(cx, cy, "phare"), (cx + 4 * sx, cy + 4 * sy, "moyenne")]
        if top and rc == "SO":
            s.append((cx + 4 * sx, cy - 4 * sy, "moyenne"))
        return s
    if kind == "petite":
        return [(cx, y0 + 2.5, "moyenne"), (cx - 2.5, y1 - 2.5, "petite"), (cx + 2.5, y1 - 2.5, "petite")]
    # galerie : pièces en quinconce de part et d'autre de l'allée centrale
    offs = [-18, -12, -6, 0, 6, 12, 18] if top else [-17.5, -10.5, -3.5, 3.5, 10.5, 17.5]
    out = []
    for i, o in enumerate(offs):
        side = 3.5 if i % 2 == 0 else -3.5
        taille = "moyenne" if i % 2 == 0 else "petite"
        if x1 - x0 > y1 - y0:      # galerie nord : axe le long de X ; côté extérieur = +Y
            out.append((cx + o, cy + side, taille))
        else:                       # galeries est/ouest : axe le long de Y ; extérieur = loin du jardin
            out.append((cx + (side if cx > 0 else -side), cy + o, taille))
    return out

# ---------- niveaux
def seg_wins(*bounds):
    """Fenêtres réparties salle par salle entre des limites successives."""
    out = []
    for a, b in zip(bounds, bounds[1:]):
        out += [WIN(c) for c in wins(a, b)]
    return out

for n, code, nom, periode, ere in LEVELS:
    z0, z1 = n * H, (n + 1) * H     # les murs montent jusqu'au plancher suivant (pas de fente en façade)
    WIN_TOP = 4.6 if n < 2 else 4.2
    lc = new_coll(f"{code}_{nom}_{periode}", root)
    rep = new_coll(f"{code}_Reperes", lc)
    ec = new_coll(f"{code}_Expositions", lc)

    sol = MB()
    ring_slab(sol, z0 - SLAB, z0, stair_full=(n == 0))
    sol.build(f"{code}_Plancher", lc, M["sol"][n])

    # façade sud (objet séparé, masquable pour une vue en coupe)
    fac = MB()
    add_wall(fac, "x", -OUT, -OUT - HT, -12, z0, z1, seg_wins(-OUT, -IN, -12), ext=-1)
    add_wall(fac, "x", -OUT, 12, OUT + HT, z0, z1, seg_wins(12, IN, OUT), ext=-1)
    add_wall(fac, "x", PAV_Y0, -12 - HT, 12 + HT, z0, z1,
             ([(0, 5.0, 0.0, 5.2)] if n == 0 else [WIN(0)]) + [WIN(-7), WIN(7)], ext=-1)
    for x in (-12, 12):   # au rez-de-chaussée, la frise et l'ascenseur occupent les murs latéraux
        add_wall(fac, "y", x, PAV_Y0, -OUT, z0, z1, [WIN(-43)] if n > 0 else [], ext=1 if x > 0 else -1)
    fac.build(f"{code}_Facade_Sud", lc, M["facade"])

    murs = MB()
    # façades extérieures nord / est / ouest
    add_wall(murs, "x", OUT, -OUT - HT, OUT + HT, z0, z1, seg_wins(-OUT, -IN, IN, OUT), ext=1)
    for x in (-OUT, OUT):
        add_wall(murs, "y", x, -OUT, OUT, z0, z1, seg_wins(-OUT, -IN, IN, OUT), ext=1 if x > 0 else -1)
    # façades sur jardin (portes-fenêtres au rez-de-chaussée)
    gal_open = lambda a, b: [GDOOR((a + b) / 2 + d) for d in (-7, 7)] + [WIN((a + b) / 2 + d) for d in (-19, 0, 19)] \
        if n == 0 else [WIN(c) for c in wins(a, b)]
    add_wall(murs, "x", IN, -IN - HT, IN + HT, z0, z1, gal_open(-IN, IN), ext=-1)
    for x in (-IN, IN):
        add_wall(murs, "y", x, -IN, IN, z0, z1, gal_open(-IN, IN), ext=-1 if x > 0 else 1)
    add_wall(murs, "x", -IN, -IN - HT, -12, z0, z1, [WIN(-17)], ext=1)
    add_wall(murs, "x", -IN, 12, IN + HT, z0, z1, [WIN(17)], ext=1)
    add_wall(murs, "x", -IN, -12, 12, z0, z1, [GDOOR(0)] if n == 0 else [WIN(-6), WIN(0), WIN(6)], ext=1)
    # cloisons d'enfilade entre les salles
    for x in (-IN, IN):
        add_wall(murs, "y", x, -OUT, -IN, z0, z1, [DOOR(-29)])
        add_wall(murs, "y", x, IN, OUT, z0, z1, [DOOR(29)])
    for x0, x1, c in ((-OUT, -IN, -29), (IN, OUT, 29)):
        add_wall(murs, "x", -IN, x0, x1, z0, z1, [DOOR(c)])
        add_wall(murs, "x", IN, x0, x1, z0, z1, [DOOR(c)])
    for x in (-12, 12):
        add_wall(murs, "y", x, -OUT, -IN, z0, z1, [DOOR(-29)])
    # entre pavillon et cage d'escalier
    add_wall(murs, "x", -OUT, -12, 12, z0, z1,
             [(0, 8.0, 0.0, 5.2)] if n == 0 else [(-10.2, 2.4, 0.0, 3.6), (10.2, 2.4, 0.0, 3.6)])
    murs.build(f"{code}_Murs", lc, M["mur"])

    # salles : repères, caméras 360° et pièces
    for rc, x0, x1, y0, y1, side, kind in ROOMS:
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        txt = f"{code} · {periode} · {THEMES[side]}"
        rot = (0, 0, math.pi / 2) if kind == "galerie" and (x1 - x0) < (y1 - y0) else (0, 0, 0)
        if kind == "coin":   # la pièce phare occupe le centre : caméra et repère décalés vers le jardin
            kx, ky = cx - 4 * (1 if cx > 0 else -1), cy - 4 * (1 if cy > 0 else -1)
        else:
            kx, ky = cx, cy
        label(f"REP_{code}_{rc}", rep, M["texte"], txt, (kx, ky, z0 + 0.02),
              size=0.5 if kind == "coin" else 0.7, rot=rot)
        camera(f"CAM_{code}_{rc}", cam_coll, (kx, ky, z0 + 1.6))
        for i, (px, py, taille) in enumerate(slots_for(rc, x0, x1, y0, y1, kind, n == 2), start=1):
            piece(ec, f"EXP_{code}_{rc}_{i}", px, py, z0, code, periode, ere, side, rc, i, taille)

    # pavillon d'entrée
    pav = "Hall d'accueil" if n == 0 else "Salon d'honneur (expositions temporaires)"
    label(f"REP_{code}_Pavillon", rep, M["texte"], f"{code} · {pav}", (0, -45, z0 + 0.02), size=0.7)
    camera(f"CAM_{code}_Pavillon", cam_coll, (0, -43, z0 + 1.6))
    if n == 0:
        box_obj("N0_Banque_Accueil", lc, M["mobilier"], (1.0, 5.0, 1.1), (7.5, -44, 0))
        box_obj("N0_Table_Maquette_Batiment", lc, M["mobilier"], (2.4, 1.4, 0.9), (-7.5, -44, 0))
        box_obj("N0_Frise_2006_2046", lc, M["socle"], (0.15, 9.0, 2.2), (-11.55, -43, 1.0))

# ---------- escalier d'honneur (2 jeux de volées droites dans la cage, x -12..12, y -36..-22)
stair = MB()
garde = MB()
def rail_x(a, b, y, z):
    garde.box(a, b, y - 0.06, y + 0.06, z, z + 1.05)
def rail_y(a, b, x, z):
    garde.box(x - 0.06, x + 0.06, a, b, z, z + 1.05)

L = STEPS * RUN                     # 6.75 m par volée
# volée N0 -> N1 : rangée sud, d'ouest en est
for k in range(STEPS):
    t1 = (k + 1) * RISE
    stair.box(-8.7 + k * RUN, -8.7 + (k + 1) * RUN, -35.5, -31.5, t1 - 0.45, t1)
    t2 = H / 2 + (k + 1) * RISE
    stair.box(1.95 + k * RUN, 1.95 + (k + 1) * RUN, -35.5, -31.5, t2 - 0.45, t2)
stair.box(-1.95, 1.95, -35.5, -31.5, H / 2 - SLAB, H / 2)               # palier intermédiaire
# volée N1 -> N2 : rangée nord, d'est en ouest, palier 2026 au milieu
for k in range(STEPS):
    t1 = H + (k + 1) * RISE
    stair.box(8.7 - (k + 1) * RUN, 8.7 - k * RUN, -29.5, -25.5, t1 - 0.45, t1)
    t2 = H + H / 2 + (k + 1) * RISE
    stair.box(-1.95 - (k + 1) * RUN, -1.95 - k * RUN, -29.5, -25.5, t2 - 0.45, t2)
z26 = H + H / 2
stair.box(-1.95, 1.95, -31.5, -25.5, z26 - SLAB, z26)                    # PALIER 2026
stair.build("Escalier_Volees_Paliers", stair_coll, M["escalier"])

# garde-corps
for z, w_gaps, e_gaps in ((H, [], [(-35.5, -31.5), (-29.5, -25.5)]), (2 * H, [(-29.5, -25.5)], [])):
    for x, gaps in ((-8.7, w_gaps), (8.7, e_gaps)):
        cur = -35.7
        for a, b in sorted(gaps):
            rail_y(cur, a, x, z); cur = b
        rail_y(cur, -25.3, x, z)
    rail_x(-8.7, 8.7, -25.3, z)
rail_x(-1.95, 1.95, -31.5, H / 2)
rail_x(-1.95, 1.95, -31.5, z26)
for x in (-1.95, 1.95):
    rail_y(-31.5, -29.5, x, z26)
garde.build("Escalier_Garde_Corps", stair_coll, M["garde"])

# palier 2026 : la Faille
f_rep = new_coll("Palier_2026_Reperes", stair_coll)
label("REP_Vous_Etes_Ici_2026", f_rep, M["texte"], "VOUS ÊTES ICI — 2026", (0, -35.6, z26 + 2.6),
      size=0.8, rot=(math.pi / 2, 0, math.pi))
faille = bpy.data.objects.new("EXP_Faille_2026", None)
faille.location = (0, -30.5, z26)
stair_coll.objects.link(faille)
faille["niveau"], faille["periode"], faille["ere"] = "Palier 2026", "2026", "faille"
faille["presentation"] = "moitié objet, moitié hologramme"
box_obj("EXP_Faille_2026_Moitie_Objet", stair_coll, M["objet"], (0.6, 1.0, 1.4), (-0.3, 0, 0), faille)
box_obj("EXP_Faille_2026_Moitie_Holo", stair_coll, M["holo"], (0.6, 1.0, 1.4), (0.3, 0, 0), faille)
camera("CAM_Escalier_N0", cam_coll, (0, -28.5, 1.6))
camera("CAM_Escalier_N1_Palier_Est", cam_coll, (10.2, -29, H + 1.6))
camera("CAM_Palier_2026", cam_coll, (0, -28, z26 + 1.6))
camera("CAM_Escalier_N2_Palier_Ouest", cam_coll, (-10.2, -29, 2 * H + 1.6))

# ascenseur (accessibilité) dans l'angle sud-est du pavillon : dessert les 3 étages du pavillon,
# d'où les portes ±10.2 mènent aux paliers de l'escalier puis aux ailes
asc = new_coll("Ascenseur", root)
box_obj("Ascenseur_Cage_Verre", asc, M["verre"], (1.8, 2.4, ROOF_Z + 1.0), (10.3, -47.6, 0))
box_obj("Ascenseur_Cabine", asc, M["garde"], (1.6, 2.2, 2.4), (10.3, -47.6, 0))

# ---------- toit
toit = new_coll("Toit", root)
couv = MB()
ring_slab(couv, ROOF_Z - SLAB, ROOF_Z, stair_full=True)
couv.build("Toit_Couverture", toit, M["toit"])

# ---------- jardin central (le Jardin de 2046)
jar = new_coll("Jardin_2046", root)
j_rep = new_coll("Jardin_Reperes", jar)
g = MB()
g.box(-IN + HT, IN - HT, -IN + HT, IN - HT, -SLAB, 0.0)
g.build("Jardin_Pelouse", jar, M["pelouse"])
a = MB()
w = IN - HT
a.box(-1.5, 1.5, -w, w, 0.0, 0.03)                 # allée nord-sud
a.box(-w, w, -1.5, 1.5, 0.0, 0.03)                 # allée est-ouest
for s in (-1, 1):                                  # allée périphérique
    a.box(-w, w, s * (w - 1.25) - 1.25, s * (w - 1.25) + 1.25, 0.0, 0.03)
    a.box(s * (w - 1.25) - 1.25, s * (w - 1.25) + 1.25, -w, w, 0.0, 0.03)
a.box(-5, 5, -5, 5, 0.0, 0.03)                     # place centrale
a.build("Jardin_Allees", jar, M["allee"])
cyl_obj("Jardin_Fontaine_Bassin", jar, M["escalier"], 3.0, 0.6, (0, 0, 0))
cyl_obj("Jardin_Fontaine_Eau", jar, M["eau"], 2.7, 0.5, (0, 0, 0.02))
cyl_obj("Jardin_Fontaine_Colonne", jar, M["escalier"], 0.4, 2.2, (0, 0, 0.6))
for qx in (-1, 1):
    for qy in (-1, 1):
        for dx, dy in ((-4, -4), (4, -4), (-4, 4), (4, 4)):
            tx, ty = qx * 11 + dx, qy * 11 + dy
            cyl_obj(f"Jardin_Arbre_{tx:+.0f}_{ty:+.0f}_Tronc", jar, M["tronc"], 0.25, 3.0, (tx, ty, 0), seg=12)
            sphere_obj(f"Jardin_Arbre_{tx:+.0f}_{ty:+.0f}_Feuillage", jar, M["feuillage"], 2.0, (tx, ty, 4.4))
label("REP_Jardin_2046", j_rep, M["texte"], "Jardin de 2046", (0, -7, 0.05), size=1.2)
camera("CAM_Jardin_Sud", cam_coll, (0, -14, 1.6))
camera("CAM_Jardin_Nord_Est", cam_coll, (12, 14, 1.6))

# ---------- éclairage provisoire
ecl = new_coll("Eclairage_Provisoire", root)
sun_d = bpy.data.lights.new("Soleil", "SUN")
sun_d.energy = 4.5
sun_d.color = (1.0, 0.95, 0.87)
sun = bpy.data.objects.new("Soleil", sun_d)
sun.rotation_euler = (math.radians(58), 0, math.radians(-35))
sun_d.angle = math.radians(1.5)
ecl.objects.link(sun)
area_d = bpy.data.lights.new("Lumiere_Escalier", "AREA")
area_d.energy = 4000
area_d.size = 14
area = bpy.data.objects.new("Lumiere_Escalier", area_d)
area.location = (0, -30, ROOF_Z - 1)
ecl.objects.link(area)
world = scene.world or bpy.data.worlds.new("Monde")
scene.world = world
try:
    world.use_nodes = True
except Exception:
    pass
bg = next((nd for nd in world.node_tree.nodes if nd.type == "BACKGROUND"), None) if world.node_tree else None
if bg:
    bg.inputs[0].default_value = (0.40, 0.55, 0.80, 1)   # ciel bleu, lumière d'ambiance plus douce
    bg.inputs[1].default_value = 0.6
for look in ("AgX - Medium High Contrast", "Medium High Contrast"):
    try:
        scene.view_settings.look = look
        break
    except Exception:
        pass

# ---------- façades et toitures XVIIe siècle (script séparé, mêmes outils et mêmes variables)
FACADES_SCRIPT = globals().get("FACADES_SCRIPT") or (
    os.path.join(os.path.dirname(bpy.data.filepath), "blender", "facades_xvii.py") if bpy.data.filepath else None)
if FACADES_SCRIPT and os.path.exists(FACADES_SCRIPT):
    exec(compile(open(FACADES_SCRIPT, encoding="utf-8").read(), FACADES_SCRIPT, "exec"), globals())
    log["facades_xvii"] = True

# ---------- décor intérieur Grand Siècle (1er étage pour l'instant) : parquet, lambris, plafonds peints, lustres
INTERIEUR_SCRIPT = globals().get("INTERIEUR_SCRIPT") or (
    os.path.join(os.path.dirname(bpy.data.filepath), "blender", "interieur_etage.py") if bpy.data.filepath else None)
if INTERIEUR_SCRIPT and os.path.exists(INTERIEUR_SCRIPT):
    exec(compile(open(INTERIEUR_SCRIPT, encoding="utf-8").read(), INTERIEUR_SCRIPT, "exec"), globals())

# ---------- rangement par étage (voir l'intérieur de chaque niveau) + panneau « Musée » dans Blender
ETAGES_SCRIPT = globals().get("ETAGES_SCRIPT") or (
    os.path.join(os.path.dirname(bpy.data.filepath), "blender", "etages.py") if bpy.data.filepath else None)
if ETAGES_SCRIPT and os.path.exists(ETAGES_SCRIPT):
    exec(compile(open(ETAGES_SCRIPT, encoding="utf-8").read(), ETAGES_SCRIPT, "exec"),
         {"__name__": "__etages__", "__file__": ETAGES_SCRIPT, "ETAGES_LOG": log.setdefault("etages", {})})

# ---------- les 100 faits numérotés dans l'ordre de la visite (pastilles FAIT 1 … 100 + parcours au sol)
FAITS_SCRIPT = globals().get("FAITS_SCRIPT") or (
    os.path.join(os.path.dirname(bpy.data.filepath), "blender", "faits.py") if bpy.data.filepath else None)
if FAITS_SCRIPT and os.path.exists(FAITS_SCRIPT):
    exec(compile(open(FAITS_SCRIPT, encoding="utf-8").read(), FAITS_SCRIPT, "exec"),
         {"__name__": "__faits__", "__file__": FAITS_SCRIPT, "inventaire": inventaire})

# ---------- inventaire
inv_path = None
if bpy.data.filepath:
    inv_path = os.path.join(os.path.dirname(bpy.data.filepath), "blender", "inventaire_pieces.json")
    os.makedirs(os.path.dirname(inv_path), exist_ok=True)
    with open(inv_path, "w", encoding="utf-8") as f:
        json.dump(inventaire, f, ensure_ascii=False, indent=1)
log["inventaire"] = inv_path
log["collections"] = [c.name for c in root.children]
with open(LOG_PATH, "w", encoding="utf-8") as f:
    json.dump(log, f, ensure_ascii=False, indent=1)
