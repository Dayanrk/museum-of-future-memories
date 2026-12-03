"""
Range la maquette par étage pour pouvoir voir l'intérieur de chaque niveau (« maison de poupée »).

- 4 groupes dans MUSEE : Etage_0 (rez-de-chaussée), Etage_1, Etage_2, Toiture_Combles,
  plus Abords_Jardin (jardin, pelouse, cour pavée) toujours visible.
- Les objets qui traversent plusieurs étages (décor des façades, escalier, cage d'ascenseur)
  sont coupés aux hauteurs 6 m, 12 m et 18 m (haut des murs) ; les coupes sont refermées (pas de trous).
- Un pivot par groupe permet la vue éclatée (étages écartés verticalement).
- Installe le panneau « Musée » (panneau_etages.py) dans la barre latérale N de la vue 3D.

Appelé à la fin de build_museum.py ; peut aussi tourner seul sur museum.blend.
Relançable : si la maquette est déjà rangée, il ne fait que réinstaller le panneau.
"""
import bpy, bmesh, os
from mathutils import Vector

H = 6.0                      # hauteur d'un étage
ZR = 18.0                    # haut des murs : au-dessus (corniche haute, terrasse, combles, dôme) = toiture
CUTS = (H, 2 * H, ZR)
TOL = 1e-3
GROUPES = [                  # (collection, suffixe, préfixe des collections de niveau déjà existantes)
    ("Etage_0_RDC_2006-2016", "E0", "N0_"),
    ("Etage_1_1er_2016-2026", "E1", "N1_"),
    ("Etage_2_2e_2026-2046", "E2", "N2_"),
    ("Toiture_Combles", "Toit", "Toit"),
]
ABORDS = "Abords_Jardin"
SOURCES = {                  # collection à découper -> nom de la sous-collection dans chaque étage
    "Facades_XVII": "Facades_XVII",
    "Escalier_Honneur": "Escalier_Ascenseur",
    "Ascenseur": "Escalier_Ascenseur",
}
AU_SOL = ("XVII_gazon", "XVII_pave")
LOG = globals().get("ETAGES_LOG")
if LOG is None:
    LOG = {}


def band_of(z, nz=0.0):
    """Étage d'une face d'après la hauteur de son centre. Une face posée pile sur une coupe
    appartient au volume qu'elle ferme : dessus (normale vers le haut) -> étage du dessous."""
    for i, c in enumerate(CUTS):
        if abs(z - c) < TOL:
            return i if nz > 0 else i + 1
        if z < c:
            return i
    return len(CUTS)


def walk(c):
    yield c
    for ch in c.children:
        yield from walk(ch)


def link_to(ob, coll):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    coll.objects.link(ob)


def world_center(ob):
    pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    return sum(pts, Vector()) / len(pts)


def split_mesh(ob):
    """Coupe un maillage aux hauteurs CUTS ; renvoie {étage: objet}."""
    mw = ob.matrix_world.copy()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.transform(mw)
    bm.normal_update()
    if not bm.verts:
        bm.free()
        return {band_of(world_center(ob).z): ob}
    zs = [v.co.z for v in bm.verts]
    lo, hi = min(zs), max(zs)
    for c in CUTS:
        if lo < c - TOL and hi > c + TOL:
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5,
                                   plane_co=(0, 0, c), plane_no=(0, 0, 1))
    bm.normal_update()
    lay = bm.faces.layers.int.new("etage_tmp")
    bands = set()
    for f in bm.faces:
        b = band_of(f.calc_center_median().z, f.normal.z)
        f[lay] = b
        bands.add(b)
    if len(bands) == 1:
        bm.free()
        return {bands.pop(): ob}
    parts, inv = {}, mw.inverted()
    for b in sorted(bands):
        bm2 = bm.copy()
        l2 = bm2.faces.layers.int.get("etage_tmp")
        bmesh.ops.delete(bm2, geom=[f for f in bm2.faces if f[l2] != b], context="FACES")
        bm2.faces.layers.int.remove(l2)
        caps = [e for e in bm2.edges if e.is_boundary
                and abs(e.verts[0].co.z - e.verts[1].co.z) < TOL
                and any(abs(e.verts[0].co.z - c) < TOL for c in CUTS)]
        if caps:                                  # referme la coupe
            for f in bmesh.ops.holes_fill(bm2, edges=caps, sides=0)["faces"]:
                f.smooth = False
            bmesh.ops.recalc_face_normals(bm2, faces=bm2.faces[:])
        bm2.transform(inv)
        suf = GROUPES[b][1]
        me = bpy.data.meshes.new(f"{ob.data.name}_{suf}")
        bm2.to_mesh(me)
        bm2.free()
        for m in ob.data.materials:
            me.materials.append(m)
        o2 = bpy.data.objects.new(f"{ob.name}_{suf}", me)
        o2.matrix_world = mw
        o2.visible_shadow = ob.visible_shadow
        parts[b] = o2
    bm.free()
    old = ob.data
    bpy.data.objects.remove(ob, do_unlink=True)
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return parts


def ranger(root):
    grp = []
    for name, _, _ in GROUPES:
        g = bpy.data.collections.new(name)
        root.children.link(g)
        grp.append(g)
    ab = bpy.data.collections.new(ABORDS)
    root.children.link(ab)

    # 1. collections déjà construites niveau par niveau (planchers, murs, salles, pièces, toit)
    for ch in list(root.children):
        if ch in grp or ch is ab:
            continue
        if ch.name.startswith("Jardin"):
            root.children.unlink(ch)
            ab.children.link(ch)
            continue
        for k, (_, _, prefix) in enumerate(GROUPES):
            if ch.name.startswith(prefix):
                root.children.unlink(ch)
                grp[k].children.link(ch)
                break

    # 2. ce qui traverse les étages : découpé et réparti
    subs = {}
    def sub(k, label):
        if (k, label) not in subs:
            c = bpy.data.collections.new(f"{GROUPES[k][1]}_{label}")
            grp[k].children.link(c)
            subs[(k, label)] = c
        return subs[(k, label)]

    coupes = 0
    for src_name, label in SOURCES.items():
        src = bpy.data.collections.get(src_name)
        if src is None:
            continue
        obs = [o for c in walk(src) for o in c.objects]
        for ob in [o for o in obs if o.parent is None]:
            kids = list(ob.children_recursive)
            if ob.name in AU_SOL:
                link_to(ob, ab)
                continue
            if ob.type == "MESH" and not kids:
                parts = split_mesh(ob)
                coupes += len(parts) > 1
            else:
                parts = {band_of(world_center(ob).z): ob}
            for b, o in parts.items():
                link_to(o, sub(b, label))
            for kd in kids:
                link_to(kd, sub(next(iter(parts)), label))
        for c in reversed(list(walk(src))):
            if not c.objects and not c.children:
                bpy.data.collections.remove(c)
    LOG["objets_coupes"] = coupes

    # 3. pivots pour la vue éclatée (à l'origine : rien ne bouge tant qu'on ne les déplace pas)
    for g in grp:
        p = bpy.data.objects.new("PIVOT_" + g.name, None)
        p.empty_display_type = "ARROWS"
        g.objects.link(p)
        for c in walk(g):
            for ob in c.objects:
                if ob is not p and ob.parent is None:
                    ob.parent = p
        p.hide_viewport = True
        p.hide_render = True

    LOG["groupes"] = {g.name: sum(len(c.objects) for c in walk(g)) for g in grp + [ab]}
    LOG["sommets_par_etage"] = {
        g.name: sum(len(o.data.vertices) for c in walk(g) for o in c.objects if o.type == "MESH")
        for g in grp + [ab]}


def installer_panneau():
    here = globals().get("__file__")
    base = os.path.dirname(here) if here else (
        os.path.join(os.path.dirname(bpy.data.filepath), "blender") if bpy.data.filepath else "")
    path = os.path.join(base, "panneau_etages.py")
    if not os.path.exists(path):
        LOG["panneau"] = f"introuvable : {path}"
        return
    src = open(path, encoding="utf-8").read()
    t = bpy.data.texts.get("panneau_etages.py") or bpy.data.texts.new("panneau_etages.py")
    t.clear()
    t.write(src)
    t.use_module = True          # se réenregistre à l'ouverture du fichier si les scripts auto sont permis
    exec(compile(src, path, "exec"), {"__name__": "panneau_etages"})
    LOG["panneau"] = "installé"


def main():
    root = bpy.data.collections.get("MUSEE")
    if root is None:
        LOG["erreur"] = "collection MUSEE introuvable"
        return
    bpy.context.view_layer.update()      # objets juste créés : sans ça, matrix_world vaut encore l'identité
    if any(ch.name == GROUPES[0][0] for ch in root.children):
        LOG["deja_range"] = True
    else:
        ranger(root)
    installer_panneau()


main()
