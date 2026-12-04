"""
Les 100 faits du musée, numérotés dans l'ordre de la visite : FAIT 1 … FAIT 100.

Chaque emplacement d'exposition de la maquette (EXP_N0_…, EXP_N1_…, EXP_N2_…) reçoit :
  - son numéro (propriété « fait » sur l'objet, et dans blender/inventaire_pieces.json) ;
  - une pastille numérotée qui flotte au-dessus (FAIT_001 … FAIT_100), de la couleur de son thème ;
et chaque étage reçoit le tracé du parcours au sol (PARCOURS_N0/N1/N2), qui relie les faits dans l'ordre.

Ordre de la visite (on suit l'escalier d'honneur) :
  Rez-de-chaussée 2006–2016 : faits 1 à 32   — du hall, on part vers l'est et on fait le tour (sens inverse des aiguilles) ;
  1er étage 2016–2026       : faits 33 à 64  — même tour, on arrive par le palier est ;
  (palier 2026 de l'escalier : la Faille, sans numéro)
  2e étage 2026–2046        : faits 65 à 100 — on arrive par le palier ouest, donc tour dans l'autre sens.

Les pastilles sont rangées dans une collection « N?_Faits » par étage (elles suivent l'étage dans le panneau « Musée »).
Elles sont visibles dans la vue 3D mais PAS au rendu (hide_render) : seuls les plans vus de haut les allument
(blender/rendu_plan_faits.py). Relançable. Seul :

  /Applications/Blender.app/Contents/MacOS/Blender -b museum.blend -P blender/faits.py -- --enregistrer

Appelé aussi par build_museum.py (qui lui passe la liste « inventaire »).
"""
import bpy, json, math, os, re, sys

H = 6.0
THEMES = {  # thème -> couleur de la pastille (les mêmes teintes que les tentures du 1er étage)
    "Planète": (0.06, 0.42, 0.16), "Santé": (0.72, 0.08, 0.08),
    "Sciences": (0.07, 0.22, 0.72), "Technologies & IA": (0.85, 0.45, 0.03),
}
TOUR = ["S_E", "SE", "E", "NE", "N", "NO", "O", "SO", "S_O"]          # sens inverse des aiguilles, depuis l'entrée
PORTES = [(22, -29), (29, -22), (29, 22), (22, 29), (-22, 29), (-29, 22), (-29, -22), (-22, -29)]   # entre deux salles du tour
EST, OUEST = (12, -29), (-12, -29)                                     # portes entre la cage d'escalier et l'aile sud
NIVEAUX = [  # code, sens (+1 = inverse des aiguilles), points d'arrivée, points de départ vers la suite
    ("N0", +1, [(0, -43), (0, -36), (0, -29), EST], [OUEST, (-9, -29)]),
    ("N1", +1, [(10.2, -29), EST], [OUEST, (-10.2, -29)]),
    ("N2", -1, [(-10.2, -29), OUEST], [EST, (10.2, -29)]),
]
R_PASTILLE, Z_PASTILLE = 1.3, 4.0

# ------------------------------------------------------------------ nettoyage (relançable)
for ob in [o for o in bpy.data.objects if re.match(r"(FAIT_\d{3}|PARCOURS_N\d)", o.name)]:
    bpy.data.objects.remove(ob, do_unlink=True)
for c in [c for c in bpy.data.collections if re.fullmatch(r"N\d_Faits", c.name)]:
    bpy.data.collections.remove(c)
for bloc in (bpy.data.meshes, bpy.data.curves, bpy.data.materials):
    for d in [d for d in bloc if d.name.startswith(("FAIT_", "PARCOURS_", "M_Fait_")) and d.users == 0]:
        bloc.remove(d)


def emissif(nom, rgb, force=1.0):
    m = bpy.data.materials.get(nom) or bpy.data.materials.new(nom)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (0, 0, 0, 1)        # couleur pure, indépendante de l'éclairage
    p.inputs["Emission Color"].default_value = (*rgb, 1)
    p.inputs["Emission Strength"].default_value = force
    p.inputs["Roughness"].default_value = 0.9
    return m

M_THEME = {t: emissif("M_Fait_" + re.sub(r"\W+", "_", t), rgb) for t, rgb in THEMES.items()}
M_CHIFFRE = emissif("M_Fait_Chiffre", (1, 1, 1), 1.0)
M_PARCOURS = emissif("M_Fait_Parcours", (0.03, 0.05, 0.12), 1.0)

disque = bpy.data.meshes.new("FAIT_Disque")
import bmesh
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=True, segments=40, radius1=R_PASTILLE, radius2=R_PASTILLE, depth=0.08)
bm.to_mesh(disque)
bm.free()
disque.materials.append(M_PARCOURS)


def collection_du_niveau(code):
    """Sous-collection « N?_Faits » dans la collection de l'étage, à côté de N?_Expositions."""
    parent = next(c for c in bpy.data.collections if any(ch.name == f"{code}_Expositions" for ch in c.children))
    c = bpy.data.collections.new(f"{code}_Faits")
    parent.children.link(c)
    c.hide_render = True          # pas dans les photos ni les vidéos : seulement dans les plans vus de haut
    return c


def poser(ob, coll, pivot, xyz):
    coll.objects.link(ob)
    ob.location = xyz
    if pivot:                     # suit l'étage dans la vue éclatée
        ob.parent = pivot
    ob.hide_render = False
    return ob


inventaire = globals().get("inventaire")          # fourni par build_museum.py ; sinon on met à jour le fichier JSON
numeros, resume, n = {}, [], 0
for k, (code, sens, arrivee, depart) in enumerate(NIVEAUX):
    z0 = k * H
    coll = collection_du_niveau(code)
    pieces = [o for o in bpy.data.objects if re.fullmatch(rf"EXP_{code}_[A-Z_]+_\d+", o.name)]
    pivot = pieces[0].parent
    salles = TOUR if sens > 0 else TOUR[::-1]
    portes = PORTES if sens > 0 else PORTES[::-1]

    def rang(o):
        x, y = o.matrix_world.translation.x, o.matrix_world.translation.y
        angle = (sens * (math.degrees(math.atan2(y, x)) + 90)) % 360          # 0 = plein sud (l'entrée), puis on tourne
        if o["salle"] in ("S_E", "S_O"):          # petites salles du sud : on les traverse d'un bout à l'autre, sans revenir en arrière
            return (salles.index(o["salle"]), sens * x, 0)
        return (salles.index(o["salle"]), round(angle, 1), math.hypot(x, y))

    trace, premier = list(arrivee), n + 1
    for i, salle in enumerate(salles):
        for o in sorted((p for p in pieces if p["salle"] == salle), key=rang):
            n += 1
            o["fait"] = n
            numeros[o.name] = n
            x, y = o.matrix_world.translation.x, o.matrix_world.translation.y
            trace.append((x, y))
            p = poser(bpy.data.objects.new(f"FAIT_{n:03d}", disque), coll, pivot, (x, y, z0 + Z_PASTILLE))
            p.material_slots[0].link = "OBJECT"              # même disque pour tous, une couleur par pastille
            p.material_slots[0].material = M_THEME.get(o["theme"], M_PARCOURS)
            p["fait"], p["emplacement"], p["theme"], p["salle"] = n, o.name, o["theme"], salle
            cu = bpy.data.curves.new(f"FAIT_{n:03d}_Chiffre", "FONT")
            cu.body, cu.align_x, cu.align_y = str(n), "CENTER", "CENTER"
            cu.size = 1.5 if n < 100 else 1.15
            cu.materials.append(M_CHIFFRE)
            t = poser(bpy.data.objects.new(f"FAIT_{n:03d}_Chiffre", cu), coll, None, (0, 0, 0.06))
            t.parent = p
        if i < len(portes):
            trace.append(portes[i])
    trace += depart
    resume.append((code, premier, n))

    cu = bpy.data.curves.new(f"PARCOURS_{code}", "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution = "3D", 0.13, 2
    sp = cu.splines.new("POLY")
    sp.points.add(len(trace) - 1)
    for pt, (x, y) in zip(sp.points, trace):
        pt.co = (x, y, 0, 1)
    cu.materials.append(M_PARCOURS)
    poser(bpy.data.objects.new(f"PARCOURS_{code}", cu), coll, pivot, (0, 0, z0 + 0.12))

# ------------------------------------------------------------------ inventaire
if inventaire is not None:
    for piece in inventaire:
        piece["fait"] = numeros.get(piece["id"])
elif bpy.data.filepath:
    chemin = os.path.join(os.path.dirname(bpy.data.filepath), "blender", "inventaire_pieces.json")
    if os.path.exists(chemin):
        inv = json.load(open(chemin, encoding="utf-8"))
        for piece in inv:
            piece["fait"] = numeros.get(piece["id"])
        inv.sort(key=lambda p: p["fait"] or 0)
        json.dump(inv, open(chemin, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

print("FAITS :", n, "numérotés —", ", ".join(f"{c} : {a} à {b}" for c, a, b in resume))
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if "--enregistrer" in argv and bpy.data.filepath:
    bpy.ops.wm.save_mainfile()
    print("enregistré :", bpy.data.filepath)
