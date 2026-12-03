"""
Maquette grise du « Musée des Souvenirs du Futur » (Nuit de l'Info 2026).

Palais classique à la française, 5 niveaux + toit :
  N0  Rez-de-chaussée : hall d'accueil et services
  N1  2006–2016  (Archives : objets réels + petit hologramme explicatif)
  N2  2016–2026  (Archives)
      Palier 2026 : palier intermédiaire de l'escalier d'honneur, entre N2 et N3
  N3  2026–2036  (Souvenirs : hologrammes uniquement)
  N4  2036–2046  (Souvenirs)
  Toit : observatoire 2046 (rotonde à coupole)

Chaque niveau d'exposition a les mêmes 5 salles au même endroit, en enfilade :
  A Santé | B Planète | S Maths & sciences (salon central) | C Communication & IA | D Espace
5 pièces par salle -> 4 niveaux x 5 salles x 5 pièces = 100 pièces.

Relancer le script reconstruit tout (il supprime d'abord la collection « MUSEE »).
Axes : X = le long de la façade, Y = profondeur (façade avant en Y=0), Z = hauteur. Unités : mètres.
"""
import bpy, bmesh, math, json, os, tempfile
from mathutils import Matrix, Vector

# ------------------------------------------------------------------ paramètres
H = 6.0            # hauteur d'un étage (sol à sol)
SLAB = 0.3         # épaisseur des planchers
T = 0.6            # épaisseur des murs
STEPS = 17         # marches par volée (une volée monte de H/2)
RISE = (H / 2) / STEPS
RUN = 0.5          # giron d'une marche

ROOMS = [  # code, x0, x1  (toutes les salles vont de Y=0 à Y=16)
    ("A", -48, -30), ("B", -30, -12), ("S", -12, 12), ("C", 12, 30), ("D", 30, 48),
]
THEMES = {"A": "Santé", "B": "Planète", "S": "Maths & sciences",
          "C": "Communication & IA", "D": "Espace"}
SLUG = {"A": "Sante", "B": "Planete", "S": "Maths", "C": "Communication", "D": "Espace"}
N0_ROOMS = {"A": "Accueil groupes", "B": "Exposition temporaire", "S": "Hall d'accueil",
            "C": "Atelier jeunesse", "D": "Boutique & café"}
LEVELS = [  # index, code, période, ère
    (0, "N0", "Rez-de-chaussée", None),
    (1, "N1", "2006–2016", "archive"),
    (2, "N2", "2016–2026", "archive"),
    (3, "N3", "2026–2036", "souvenir"),
    (4, "N4", "2036–2046", "souvenir"),
]
ROOF_Z = 5 * H
LOG_PATH = globals().get("LOG_PATH") or os.path.join(tempfile.gettempdir(), "museum_build_log.json")
log = {"objets": 0, "pieces": 0, "cameras": 0, "erreurs": []}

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

    def box_m(self, size, matrix):
        sx, sy, sz = (s / 2 for s in size)
        pts = [(-sx, -sy, -sz), (sx, -sy, -sz), (sx, sy, -sz), (-sx, sy, -sz),
               (-sx, -sy, sz), (sx, -sy, sz), (sx, sy, sz), (-sx, sy, sz)]
        i = len(self.v)
        self.v += [tuple(matrix @ Vector(p)) for p in pts]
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
    """Boîte centrée en X/Y, posée sur Z=loc.z."""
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
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg,
                          radius1=r, radius2=r, depth=depth)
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

def add_wall(mb, axis, fixed, a, b, z0, z1, openings=()):
    """Mur le long de X (axis='x', à Y=fixed) ou de Y (axis='y', à X=fixed).
    openings : (centre, largeur, bas, haut) avec bas/haut relatifs à z0."""
    h = T / 2
    def seg(s, e, zs, ze):
        if axis == "x":
            mb.box(s, e, fixed - h, fixed + h, zs, ze)
        else:
            mb.box(fixed - h, fixed + h, s, e, zs, ze)
    cur = a
    for c, w, zb, zt in sorted(openings, key=lambda o: o[0]):
        s, e = c - w / 2, c + w / 2
        seg(cur, s, z0, z1)
        seg(s, e, z0, z0 + zb)
        seg(s, e, z0 + zt, z1)
        cur = e
    seg(cur, b, z0, z1)

WIN = lambda c: (c, 2.2, 1.0, 4.6)          # fenêtre haute
DOOR = lambda c: (c, 3.2, 0.0, 4.2)         # porte d'enfilade

# ------------------------------------------------------------------ construction
purge()
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"

root = bpy.data.collections.new("MUSEE")
scene.collection.children.link(root)

M = {
    "sol": [material(f"M_Sol_N{i}", c, rough=0.4) for i, c in enumerate(
        [(0.62, 0.60, 0.57), (0.55, 0.62, 0.70), (0.58, 0.68, 0.58), (0.78, 0.62, 0.52), (0.66, 0.58, 0.76)])],
    "mur": material("M_Mur_Pierre", (0.86, 0.83, 0.77), rough=0.7),
    "facade": material("M_Facade", (0.80, 0.76, 0.68), rough=0.7),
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
}

cam_coll = new_coll("Cameras_360", root)
stair_coll = new_coll("Escalier_Honneur", root)
inventaire = []

# ---------- niveaux N0..N4
for n, code, periode, ere in LEVELS:
    z0, z1 = n * H, (n + 1) * H - SLAB
    lc = new_coll(f"{code}_{periode}", root)
    rep = new_coll(f"{code}_Reperes", lc)

    # plancher
    sol = MB()
    sol.box(-48, 48, 0, 16, z0 - SLAB, z0)
    if n == 0:
        sol.box(-12, 12, 16, 34, z0 - SLAB, z0)          # sol complet du grand escalier
    else:
        sol.box(-12, 12, 16, 19, z0 - SLAB, z0)          # palier d'arrivée
    sol.build(f"{code}_Plancher", lc, M["sol"][n])

    # façade avant (objet séparé : on peut la masquer pour une vue en coupe)
    fac = MB()
    front = []
    for rc, x0, x1 in ROOMS:
        cx = (x0 + x1) / 2
        if rc == "S":
            front += [(cx, 5.0, 0.0, 5.2) if n == 0 else WIN(cx), WIN(cx - 7), WIN(cx + 7)]
        else:
            front += [WIN(cx - 6), WIN(cx), WIN(cx + 6)]
    add_wall(fac, "x", 0, -48 - T / 2, 48 + T / 2, z0, z1, front)
    fac.build(f"{code}_Facade_Avant", lc, M["facade"])

    # autres murs
    murs = MB()
    for x0, x1 in ((-48, -12), (12, 48)):                               # arrière des ailes
        add_wall(murs, "x", 16, x0, x1, z0, z1,
                 [WIN((x0 + x1) / 2 + d) for d in (-12, -6, 0, 6, 12)])
    add_wall(murs, "x", 16, -12, 12, z0, z1, [(0, 8.0, 0.0, 5.2)])      # salon -> grand escalier
    for x in (-48, 48):                                                 # pignons
        add_wall(murs, "y", x, 0, 16, z0, z1, [WIN(5), WIN(11)])
    for x in (-30, 30):                                                 # enfilade
        add_wall(murs, "y", x, 0, 16, z0, z1, [DOOR(8)])
    for x in (-12, 12):                                                 # salon + cage d'escalier
        add_wall(murs, "y", x, 0, 34, z0, z1, [DOOR(8), WIN(25), WIN(30)])
    add_wall(murs, "x", 34, -12 - T / 2, 12 + T / 2, z0, z1, [WIN(-7), WIN(0), WIN(7)])
    murs.build(f"{code}_Murs", lc, M["mur"])

    # repères et caméras 360°
    for rc, x0, x1 in ROOMS:
        cx = (x0 + x1) / 2
        name = N0_ROOMS[rc] if n == 0 else THEMES[rc]
        txt = f"{code} · {name}" if n == 0 else f"{code} · {periode} · {name}"
        label(f"REP_{code}_{rc}", rep, M["texte"], txt, (cx, 8, z0 + 0.02), size=0.8 if rc != "S" else 1.0)
        camera(f"CAM_{code}_{rc}_{SLUG[rc]}", cam_coll, (cx, 8, z0 + 1.6))
    camera(f"CAM_{code}_Escalier", cam_coll, (0, 17.6, z0 + 1.6))

    # mobilier du rez-de-chaussée
    if n == 0:
        # l'axe entrée (Y=0) -> grand escalier (Y=16) reste dégagé
        box_obj("N0_Banque_Accueil", lc, M["mobilier"], (1.0, 5.0, 1.1), (7.5, 8, 0))
        box_obj("N0_Table_Maquette_Batiment", lc, M["mobilier"], (2.4, 1.4, 0.9), (-7.5, 8, 0))
        box_obj("N0_Frise_2006_2046", lc, M["socle"], (7.0, 0.15, 2.2), (-8.0, 15.55, 1.0))
        for rc, x0, x1 in ROOMS:
            if rc != "S":
                cx = (x0 + x1) / 2
                for dx in (-4, 4):
                    box_obj(f"N0_Banc_{rc}_{dx:+d}", lc, M["mobilier"], (3, 0.6, 0.45), (cx + dx, 12, 0))
        continue

    # ---------- pièces exposées (5 par salle)
    ec = new_coll(f"{code}_Expositions", lc)
    for rc, x0, x1 in ROOMS:
        cx = (x0 + x1) / 2
        dx = 7.5 if rc == "S" else 5.5
        slots = [(1, cx - dx, 4.0, "petite"), (2, cx + dx, 4.0, "petite"),
                 (3, cx - dx, 12.0, "moyenne"), (4, cx, 12.0, "phare"), (5, cx + dx, 12.0, "moyenne")]
        for slot, sx, sy, taille in slots:
            pid = f"EXP_{code}_{rc}_{slot}"
            anchor = bpy.data.objects.new(pid, None)
            anchor.empty_display_type = "PLAIN_AXES"
            anchor.empty_display_size = 0.6
            anchor.location = (sx, sy, z0)
            ec.objects.link(anchor)
            anchor["niveau"] = code
            anchor["periode"] = periode
            anchor["ere"] = ere
            anchor["theme"] = THEMES[rc]
            anchor["emplacement"] = slot
            anchor["taille"] = taille
            if ere == "archive":
                # objet réel + petit hologramme explicatif au-dessus
                if taille == "petite":
                    box_obj(f"{pid}_Socle", ec, M["socle"], (1.2, 1.2, 0.9), (0, 0, 0), anchor)
                    box_obj(f"{pid}_Vitrine", ec, M["verre"], (1.2, 1.2, 0.9), (0, 0, 0.9), anchor)
                    box_obj(f"{pid}_Objet", ec, M["objet"], (0.35, 0.35, 0.35), (0, 0, 1.05), anchor)
                    cyl_obj(f"{pid}_Holo", ec, M["holo"], 0.35, 0.6, (0, 0, 2.1), anchor)
                elif taille == "moyenne":
                    box_obj(f"{pid}_Socle", ec, M["socle"], (1.0, 1.0, 1.0), (0, 0, 0), anchor)
                    sphere_obj(f"{pid}_Objet", ec, M["objet"], 0.4, (0, 0, 1.4), anchor)
                    cyl_obj(f"{pid}_Holo", ec, M["holo"], 0.4, 0.8, (0, 0, 2.0), anchor)
                else:
                    box_obj(f"{pid}_Socle", ec, M["socle"], (3.2, 3.2, 0.4), (0, 0, 0), anchor)
                    box_obj(f"{pid}_Objet", ec, M["objet"], (2.2, 1.6, 1.4), (0, 0, 0.4), anchor)
                    cyl_obj(f"{pid}_Holo", ec, M["holo"], 1.0, 1.2, (0, 0, 2.3), anchor)
                anchor["presentation"] = "objet + hologramme explicatif"
            else:
                # souvenir du futur : hologramme seul sur un projecteur
                if taille == "phare":
                    cyl_obj(f"{pid}_Projecteur", ec, M["projecteur"], 1.6, 0.15, (0, 0, 0), anchor)
                    cyl_obj(f"{pid}_Holo", ec, M["holo"], 1.4, 3.4, (0, 0, 0.15), anchor)
                else:
                    cyl_obj(f"{pid}_Projecteur", ec, M["projecteur"], 0.7, 0.12, (0, 0, 0), anchor)
                    cyl_obj(f"{pid}_Holo", ec, M["holo"], 0.6, 1.9, (0, 0, 0.12), anchor)
                anchor["presentation"] = "hologramme seul"
            log["pieces"] += 1
            inventaire.append({"id": pid, "niveau": code, "periode": periode, "ere": ere,
                               "salle": rc, "theme": THEMES[rc], "emplacement": slot, "taille": taille,
                               "presentation": anchor["presentation"],
                               "position": [round(sx, 2), round(sy, 2), round(z0, 2)]})

# ---------- escalier d'honneur (5 jeux de volées : N0->N1 ... N4->toit)
marches, paliers, garde = MB(), MB(), MB()
def rail(x0, x1, y0, y1, z):
    garde.box(x0, x1, y0, y1, z, z + 1.05)

for n in range(5):
    zb, zm = n * H, n * H + H / 2
    for k in range(STEPS):                                 # volée centrale : vers le palier du fond
        top = zb + (k + 1) * RISE
        marches.box(-2, 2, 19 + k * RUN, 19 + (k + 1) * RUN, top - 0.45, top)
    for k in range(STEPS):                                 # deux volées latérales : retour vers l'avant
        top = zm + (k + 1) * RISE
        y1 = 19 + STEPS * RUN - k * RUN
        for x0, x1 in ((-9, -6), (6, 9)):
            marches.box(x0, x1, y1 - RUN, y1, top - 0.45, top)
    ym = 19 + STEPS * RUN                                  # 27.5
    paliers.box(-9.5, 9.5, ym, 33.7, zm - SLAB, zm)        # palier intermédiaire
    for a, b in ((-9.5, -9), (-6, -2), (2, 6), (9, 9.5)):
        rail(a, b, ym - 0.06, ym + 0.06, zm)
    for x in (-9.5, 9.5):
        rail(x - 0.06, x + 0.06, ym, 33.7, zm)
    zl = (n + 1) * H                                       # bord du palier d'arrivée
    segs = ((-11.7, -9), (-6, 6), (9, 10)) if n == 4 else ((-11.7, -9), (-6, -2), (2, 6), (9, 10))
    for a, b in segs:
        rail(a, b, 18.94, 19.06, zl)
    camera(f"CAM_Palier_{['N0-N1', 'N1-N2', '2026', 'N3-N4', 'N4-Toit'][n]}", cam_coll, (0, 30.5, zm + 1.6))

marches.build("Escalier_Marches", stair_coll, M["escalier"])
paliers.build("Escalier_Paliers", stair_coll, M["escalier"])
garde.build("Escalier_Garde_Corps", stair_coll, M["garde"])

# palier 2026 : la Faille
zf = 2 * H + H / 2
f_rep = new_coll("Palier_2026_Reperes", stair_coll)
label("REP_Vous_Etes_Ici_2026", f_rep, M["texte"], "VOUS ÊTES ICI — 2026", (0, 33.55, zf + 3.2),
      size=0.9, rot=(math.pi / 2, 0, 0))
faille = bpy.data.objects.new("EXP_Faille_2026", None)
faille.location = (0, 31.2, zf)
stair_coll.objects.link(faille)
faille["presentation"] = "moitié objet, moitié hologramme"
box_obj("EXP_Faille_2026_Socle", stair_coll, M["socle"], (2.4, 2.4, 0.5), (0, 0, 0), faille)
box_obj("EXP_Faille_2026_Moitie_Objet", stair_coll, M["objet"], (0.8, 1.4, 1.6), (-0.4, 0, 0.5), faille)
box_obj("EXP_Faille_2026_Moitie_Holo", stair_coll, M["holo"], (0.8, 1.4, 1.6), (0.4, 0, 0.5), faille)

# ascenseur (accessibilité) desservant tous les niveaux et le toit
asc = new_coll("Ascenseur", root)
box_obj("Ascenseur_Cage_Verre", asc, M["verre"], (1.6, 2.8, ROOF_Z + 1.5), (10.85, 20.5, 0))
box_obj("Ascenseur_Cabine", asc, M["garde"], (1.4, 2.4, 2.4), (10.85, 20.5, 0))

# ---------- toit et observatoire 2046
toit = new_coll("Toit_Observatoire_2046", root)
t_rep = new_coll("Toit_Reperes", toit)
couv = MB()
couv.box(-48, 48, 0, 16, ROOF_Z - SLAB, ROOF_Z)
couv.box(-12, 12, 16, 19, ROOF_Z - SLAB, ROOF_Z)
couv.build("Toit_Terrasse", toit, M["sol"][0])
verr = MB()
verr.box(-11.7, 11.7, 19, 33.7, ROOF_Z - 0.15, ROOF_Z)
verr.build("Toit_Verriere_Escalier", toit, M["verre"])
bal = MB()
for args in ((-48, 48, -0.06, 0.06), (-48, -12, 15.94, 16.06), (12, 48, 15.94, 16.06),
             (-48.06, -47.94, 0, 16), (47.94, 48.06, 0, 16),
             (-12.06, -11.94, 16, 19), (11.94, 12.06, 16, 19)):
    bal.box(*args, ROOF_Z, ROOF_Z + 1.05)
bal.build("Toit_Balustrade", toit, M["garde"])

ring = MB()
R, NSEG = 6.5, 28
for i in range(NSEG):
    a = (i + 0.5) / NSEG * 2 * math.pi
    if abs(math.sin(a) - 1) < 0.04 or abs(a - math.pi / 2) < 2 * math.pi / NSEG:   # porte côté escalier (+Y)
        continue
    m = Matrix.Translation((R * math.cos(a), 8 + R * math.sin(a), ROOF_Z + 2.5)) @ Matrix.Rotation(a, 4, "Z")
    ring.box_m((0.5, 2 * math.pi * R / NSEG + 0.05, 5.0), m)
ring.build("Observatoire_Rotonde", toit, M["facade"])
bm = bmesh.new()
bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=R + 0.3)
bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -1e-4], context="VERTS")
bm_obj("Observatoire_Coupole", toit, M["cuivre"], bm, (0, 8, ROOF_Z + 5.0))
tel = cyl_obj("Observatoire_Telescope", toit, M["projecteur"], 0.35, 3.2, (0, 7, ROOF_Z + 1.2))
tel.rotation_euler = (math.radians(-45), 0, 0)
box_obj("Observatoire_Telescope_Pied", toit, M["garde"], (0.6, 0.6, 1.2), (0, 7, ROOF_Z))
label("REP_Toit_Observatoire", t_rep, M["texte"], "Toit · Observatoire 2046", (0, 3.5, ROOF_Z + 0.02), size=0.8)
camera("CAM_Toit_Observatoire", cam_coll, (0, 9.5, ROOF_Z + 1.6))
camera("CAM_Toit_Terrasse", cam_coll, (-30, 8, ROOF_Z + 1.6))

# ---------- éclairage provisoire (pour visualiser la maquette)
ecl = new_coll("Eclairage_Provisoire", root)
sun_d = bpy.data.lights.new("Soleil", "SUN")
sun_d.energy = 3.0
sun = bpy.data.objects.new("Soleil", sun_d)
sun.rotation_euler = (math.radians(50), 0, math.radians(-25))
ecl.objects.link(sun)
area_d = bpy.data.lights.new("Lumiere_Escalier", "AREA")
area_d.energy = 6000
area_d.size = 18
area = bpy.data.objects.new("Lumiere_Escalier", area_d)
area.location = (0, 26, ROOF_Z - 1)
ecl.objects.link(area)
world = scene.world or bpy.data.worlds.new("Monde")
scene.world = world
try:
    world.use_nodes = True
except Exception:
    pass
bg = next((nd for nd in world.node_tree.nodes if nd.type == "BACKGROUND"), None) if world.node_tree else None
if bg:
    bg.inputs[0].default_value = (0.75, 0.8, 0.88, 1)
    bg.inputs[1].default_value = 1.0

# ---------- inventaire des 100 emplacements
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
