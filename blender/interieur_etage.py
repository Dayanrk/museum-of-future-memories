"""
Décor intérieur Grand Siècle d'un étage (le 1er par défaut, variable ETAGE_DECOR) :
parquet, lambris d'appui, tentures murales (une couleur par aile), chambranles et dessus-de-porte, corniches, plafonds peints en ciel
dans un cadre doré, lustres allumés, et au-dessus de chaque pièce un « hologramme cartel »
(année + nom de la réussite).

Exécuté par build_museum.py après facades_xvii.py et avant etages.py, avec leurs variables
(H, SLAB, HT, ROOMS, OPENINGS, GB, MAT, material, M, new_coll, root, inventaire, log).
Les titres du 1er étage sont une proposition, à modifier dans CONTENU ci-dessous.
"""
import math

CONTENU = {   # 1er étage, 2016–2026 : clé = salle_emplacement -> (année, titre)
    # Planète (aile sud)
    "SO_1": ("2022", "Éolienne en mer de 15 MW"),
    "SO_2": ("2016", "Accord de Paris sur le climat"),
    "S_O_1": ("2021", "Captage direct du CO2 (Orca)"),
    "S_O_2": ("2023", "Cellule solaire record (pérovskite)"),
    "S_O_3": ("2023", "La couche d'ozone se répare"),
    "S_E_1": ("2022", "Première ignition de fusion (NIF)"),
    "S_E_2": ("2020", "Batteries LFP pour tous"),
    "S_E_3": ("2020", "Sentinel-6 mesure les océans"),
    # Santé (aile est)
    "SE_1": ("2020", "Vaccins à ARN messager"),
    "SE_2": ("2023", "CRISPR soigne la drépanocytose"),
    "E_1": ("2017", "Thérapies CAR-T contre la leucémie"),
    "E_2": ("2021", "Premier vaccin contre le paludisme"),
    "E_3": ("2020", "Afrique libérée de la polio sauvage"),
    "E_4": ("2022", "Greffe d'un cœur de porc"),
    "E_5": ("2023", "Remarcher grâce à un implant"),
    "E_6": ("2024", "Lénacapavir contre le VIH"),
    # Sciences (aile nord)
    "NE_1": ("2021", "Télescope spatial James Webb"),
    "NE_2": ("2016", "Ondes gravitationnelles détectées"),
    "N_1": ("2019", "Première image d'un trou noir"),
    "N_2": ("2020", "Échantillons de l'astéroïde Ryugu"),
    "N_3": ("2021", "Ingenuity vole sur Mars"),
    "N_4": ("2022", "DART dévie un astéroïde"),
    "N_5": ("2022", "Génome humain enfin complet"),
    "N_6": ("2019", "Avantage quantique"),
    # Technologies & IA (aile ouest)
    "NO_1": ("2017", "Fusée réutilisable"),
    "NO_2": ("2016", "AlphaGo bat le champion de go"),
    "O_1": ("2017", "Les Transformers, moteur des IA"),
    "O_2": ("2020", "AlphaFold prédit les protéines"),
    "O_3": ("2022", "IA conversationnelles"),
    "O_4": ("2020", "Puces gravées en 5 nm"),
    "O_5": ("2019", "Internet par satellites"),
    "O_6": ("2020", "Taxis sans conducteur"),
}


def _wrap(s, n=20):
    lines, cur = [], ""
    for w in s.split():
        if cur and len(cur) + 1 + len(w) > n:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    lines.append(cur)
    return "\n".join(lines)


def _sock(node, name, kind=None):
    return next(s for s in node.inputs if s.name == name and (kind is None or s.type == kind))


def _parquet(mat):
    nt = mat.node_tree
    if nt.nodes.get("Parquet"):
        return
    p = next(nd for nd in nt.nodes if nd.type == "BSDF_PRINCIPLED")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    br = nt.nodes.new("ShaderNodeTexBrick")
    br.name = "Parquet"
    br.offset, br.offset_frequency = 0.37, 1
    for k, v in (("Color1", (0.30, 0.16, 0.07, 1)), ("Color2", (0.46, 0.27, 0.12, 1)),
                 ("Mortar", (0.10, 0.05, 0.02, 1)), ("Scale", 1.0), ("Mortar Size", 0.004),
                 ("Bias", 0.0), ("Brick Width", 1.6), ("Row Height", 0.16)):
        br.inputs[k].default_value = v
    nt.links.new(tc.outputs["Object"], br.inputs["Vector"])
    mp = nt.nodes.new("ShaderNodeMapping")                 # veinage étiré le long des lames
    mp.inputs["Scale"].default_value = (0.15, 6.0, 1.0)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    nz = nt.nodes.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 3.0
    nz.inputs["Detail"].default_value = 6.0
    nt.links.new(mp.outputs["Vector"], nz.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
    _sock(mix, "Factor").default_value = 0.45
    nt.links.new(br.outputs["Color"], _sock(mix, "A", "RGBA"))
    nt.links.new(nz.outputs["Fac"], _sock(mix, "B", "RGBA"))
    res = next(s for s in mix.outputs if s.type == "RGBA")
    bc = nt.nodes.new("ShaderNodeBrightContrast")          # le multiply assombrit : on remonte un peu
    bc.inputs["Bright"].default_value = 0.08
    nt.links.new(res, bc.inputs["Color"])
    nt.links.new(bc.outputs["Color"], p.inputs["Base Color"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.25
    nt.links.new(br.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], p.inputs["Normal"])
    p.inputs["Roughness"].default_value = 0.32
    mat.diffuse_color = (0.40, 0.23, 0.10, 1)


def _ciel(mat):
    nt = mat.node_tree
    if nt.nodes.get("Nuages"):
        return
    p = next(nd for nd in nt.nodes if nd.type == "BSDF_PRINCIPLED")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    nz = nt.nodes.new("ShaderNodeTexNoise")
    nz.name = "Nuages"
    nz.inputs["Scale"].default_value = 0.12
    nz.inputs["Detail"].default_value = 5.0
    nz.inputs["Roughness"].default_value = 0.55
    nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
    cr = nt.nodes.new("ShaderNodeValToRGB")
    cr.color_ramp.elements[0].position = 0.42
    cr.color_ramp.elements[0].color = (0.30, 0.50, 0.85, 1)
    cr.color_ramp.elements[1].position = 0.68
    cr.color_ramp.elements[1].color = (0.98, 0.93, 0.84, 1)
    nt.links.new(nz.outputs["Fac"], cr.inputs["Fac"])
    nt.links.new(cr.outputs["Color"], p.inputs["Base Color"])
    nt.links.new(cr.outputs["Color"], p.inputs["Emission Color"])
    p.inputs["Emission Strength"].default_value = 0.25


TENTURES = {   # couleur des murs par aile (repère visuel, doublé par les cartels et les panneaux)
    "S": (0.12, 0.30, 0.17),   # Planète : vert
    "E": (0.45, 0.07, 0.06),   # Santé : rouge
    "N": (0.09, 0.15, 0.38),   # Sciences : bleu
    "W": (0.48, 0.33, 0.09),   # Technologies & IA : ocre doré
}


def _tenture(name, col):
    m = material(name, col, rough=0.7)
    nt = m.node_tree
    if nt.nodes.get("Damas"):
        return m
    p = next(nd for nd in nt.nodes if nd.type == "BSDF_PRINCIPLED")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    vo = nt.nodes.new("ShaderNodeTexVoronoi")
    vo.name = "Damas"
    vo.inputs["Scale"].default_value = 3.0
    nt.links.new(tc.outputs["Object"], vo.inputs["Vector"])
    cr = nt.nodes.new("ShaderNodeValToRGB")
    cr.color_ramp.elements[0].position = 0.25
    cr.color_ramp.elements[0].color = (*[c * 0.75 for c in col], 1)
    cr.color_ramp.elements[1].position = 0.6
    cr.color_ramp.elements[1].color = (*[min(1, c * 1.35) for c in col], 1)
    nt.links.new(vo.outputs["Distance"], cr.inputs["Fac"])
    nt.links.new(cr.outputs["Color"], p.inputs["Base Color"])
    if "Sheen Weight" in p.inputs:
        p.inputs["Sheen Weight"].default_value = 0.4
    return m


def _decor_interieur():
    n = globals().get("ETAGE_DECOR", 1)
    z0 = n * H
    zc = (n + 1) * H - SLAB                     # dessous du plancher du dessus = plafond
    lc = next(c for c in root.children if c.name.startswith(f"N{n}_") and not c.name.endswith("Decor_Interieur"))
    dc = new_coll(f"N{n}_Decor_Interieur", lc)
    MAT.update({
        "lambris": material("M_Lambris", (0.78, 0.79, 0.73), rough=0.45),
        "plafond": material("M_Plafond_Platre", (0.93, 0.91, 0.86), rough=0.8),
        "ciel": material("M_Plafond_Ciel_Peint", (0.45, 0.62, 0.88), rough=0.8),
        "bougie": material("M_Lustre_Bougies", (1.0, 0.9, 0.7), emit=(1.0, 0.85, 0.6), strength=12.0),
        "cristal": material("M_Lustre_Cristal", (0.95, 0.97, 1.0), alpha=0.45, rough=0.05),
    })
    for k, col in TENTURES.items():
        MAT[f"tenture_{k}"] = _tenture(f"M_Tenture_{k}", col)
    holo_txt = material("M_Holo_Texte", (0.45, 0.9, 1.0), alpha=0.95, emit=(0.4, 0.9, 1.0), strength=3.0)
    _parquet(M["sol"][n])
    _ciel(MAT["ciel"])
    G = GB()
    lights = []

    def sbox(key, axis, face, inward, u0, u1, d0, d1, za, zb):
        w0, w1 = face + inward * d0, face + inward * d1
        if axis == "x":
            G.box(key, u0, u1, w0, w1, za, zb)
        else:
            G.box(key, w0, w1, u0, u1, za, zb)

    def lustre(x, y, R=0.8, power=1000):
        G.cyl("dorure", x, y, zc - 1.0, zc, 0.03, seg=6)
        G.cyl("dorure", x, y, zc - 0.06, zc, 0.35, seg=24)                     # rosace
        G.lathe("dorure", x, y, zc - 1.95, [(0, 0.02), (0.12, 0.13), (0.3, 0.07), (0.5, 0.2),
                                             (0.62, 0.07), (0.8, 0.05), (0.95, 0.03)], seg=14)
        for ring, zr, k in ((R, zc - 1.6, 8), (R * 0.55, zc - 1.25, 6)):
            for i in range(k):
                a = 2 * math.pi * (i + 0.5 * (k == 6)) / k
                px, py = x + ring * math.cos(a), y + ring * math.sin(a)
                G.obox("dorure", x + ring / 2 * math.cos(a), y + ring / 2 * math.sin(a),
                       zr - 0.05, zr, ring, 0.04, a)
                G.cyl("dorure", px, py, zr, zr + 0.04, 0.07, seg=8)
                G.cyl("bougie", px, py, zr + 0.04, zr + 0.2, 0.022, seg=6)
                G.lathe("cristal", px, py, zr - 0.32, [(0, 0.005), (0.1, 0.05), (0.2, 0.005)], seg=6)
        ld = bpy.data.lights.new(f"N{n}_Lustre_{len(lights) + 1}", "POINT")
        ld.energy, ld.color = power, (1.0, 0.82, 0.62)
        ld.shadow_soft_size = 0.5
        lo = bpy.data.objects.new(ld.name, ld)
        lo.location = (x, y, zc - 1.45)
        dc.objects.link(lo)
        lights.append(lo)

    for rc, x0, x1, y0, y1, side, kind in ROOMS:
        ix0, ix1, iy0, iy1 = x0 + HT, x1 - HT, y0 + HT, y1 - HT
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        for axis, fixed, inward, a, b in (("x", y0, 1, x0, x1), ("x", y1, -1, x0, x1),
                                           ("y", x0, 1, y0, y1), ("y", x1, -1, y0, y1)):
            face, ua, ub = fixed + inward * HT, a + HT, b - HT
            ops = sorted((o for o in OPENINGS if o["axis"] == axis and abs(o["fixed"] - fixed) < 1e-6
                          and abs(o["z0"] - z0) < 1e-6 and ua < o["c"] < ub), key=lambda o: o["c"])
            # lambris d'appui (interrompu aux portes)
            cur, segs = ua, []
            for o in ops:
                if o["zb"] < 0.5:
                    segs.append((cur, o["c"] - o["w"] / 2 - 0.28))
                    cur = o["c"] + o["w"] / 2 + 0.28
            segs.append((cur, ub))
            for s, e in segs:
                if e - s < 0.3:
                    continue
                sbox("lambris", axis, face, inward, s, e, 0, 0.035, z0, z0 + 0.2)
                sbox("lambris", axis, face, inward, s, e, 0, 0.02, z0 + 0.2, z0 + 0.88)
                sbox("lambris", axis, face, inward, s, e, 0, 0.055, z0 + 0.88, z0 + 0.96)
                k = max(1, round((e - s) / 1.6))
                step = (e - s) / k
                for i in range(k):
                    sbox("lambris", axis, face, inward, s + i * step + 0.14, s + (i + 1) * step - 0.14,
                         0.02, 0.034, z0 + 0.3, z0 + 0.78)
            # tenture murale entre le lambris et la corniche, autour des baies et de leurs chambranles
            tk, zt0, zt1 = f"tenture_{side}", z0 + 0.96, zc - 0.55
            cur = ua
            for o in ops:
                s, e = o["c"] - o["w"] / 2 - 0.26, o["c"] + o["w"] / 2 + 0.26
                sbox(tk, axis, face, inward, cur, s, 0, 0.012, zt0, zt1)
                sbox(tk, axis, face, inward, s, e, 0, 0.012, z0 + o["zt"] + 0.26, zt1)
                cur = e
            sbox(tk, axis, face, inward, cur, ub, 0, 0.012, zt0, zt1)
            # chambranles des portes et fenêtres, dessus-de-porte peints
            for o in ops:
                s, e = o["c"] - o["w"] / 2, o["c"] + o["w"] / 2
                zb, zt = z0 + o["zb"], z0 + o["zt"]
                base = z0 if o["zb"] < 0.5 else zb - 0.12
                sbox("lambris", axis, face, inward, s - 0.26, s, 0, 0.07, base, zt + 0.26)
                sbox("lambris", axis, face, inward, e, e + 0.26, 0, 0.07, base, zt + 0.26)
                sbox("lambris", axis, face, inward, s - 0.26, e + 0.26, 0, 0.07, zt, zt + 0.26)
                sbox("dorure", axis, face, inward, s - 0.1, e + 0.1, 0.07, 0.085, zt + 0.08, zt + 0.12)
                if o["zb"] < 0.5:
                    sbox("lambris", axis, face, inward, s - 0.4, e + 0.4, 0, 0.18, zt + 0.26, zt + 0.38)
                    sbox("dorure", axis, face, inward, s + 0.05, e - 0.05, 0, 0.05, zt + 0.42, zc - 0.62)
                    sbox("ciel", axis, face, inward, s + 0.17, e - 0.17, 0.05, 0.06, zt + 0.54, zc - 0.74)
                else:
                    sbox("lambris", axis, face, inward, s - 0.3, e + 0.3, 0, 0.12, zb - 0.16, zb - 0.04)
            # corniche
            sbox("lambris", axis, face, inward, ua, ub, 0, 0.10, zc - 0.55, zc - 0.42)
            sbox("dorure", axis, face, inward, ua, ub, 0, 0.13, zc - 0.42, zc - 0.38)
            sbox("lambris", axis, face, inward, ua, ub, 0, 0.22, zc - 0.38, zc - 0.18)
            sbox("lambris", axis, face, inward, ua, ub, 0, 0.36, zc - 0.18, zc)
        # plafond : plâtre, ciel peint au centre dans un cadre doré
        G.box("plafond", ix0, ix1, iy0, iy1, zc - 0.03, zc)
        m = 1.3
        G.box("ciel", ix0 + m, ix1 - m, iy0 + m, iy1 - m, zc - 0.05, zc - 0.03)
        for bx0, bx1, by0, by1 in ((ix0 + m - 0.22, ix1 - m + 0.22, iy0 + m - 0.22, iy0 + m),
                                   (ix0 + m - 0.22, ix1 - m + 0.22, iy1 - m, iy1 - m + 0.22),
                                   (ix0 + m - 0.22, ix0 + m, iy0 + m, iy1 - m),
                                   (ix1 - m, ix1 - m + 0.22, iy0 + m, iy1 - m)):
            G.box("dorure", bx0, bx1, by0, by1, zc - 0.09, zc - 0.03)
        # lustres
        if kind == "galerie":
            along_x = x1 - x0 > y1 - y0
            for o in (-14, 0, 14):
                lustre(cx + o if along_x else cx, cy if along_x else cy + o, power=1300)
        elif kind == "coin":      # la pièce phare occupe le centre : deux lustres sur l'autre diagonale
            sx, sy = math.copysign(1, cx), math.copysign(1, cy)
            lustre(cx + 4 * sx, cy - 4 * sy, power=900)
            lustre(cx - 4 * sx, cy + 4 * sy, power=900)
        else:
            lustre(cx, cy, R=0.75, power=1000)

    G.build(dc, f"N{n}_Decor")

    # hologrammes cartels au-dessus de chaque pièce
    ec = next(c for c in lc.children if c.name.endswith("_Expositions"))
    kinds = {r[0]: r for r in ROOMS}
    titres = 0
    for a in [o for o in ec.objects if o.type == "EMPTY" and o.name.startswith("EXP_")]:
        rc, slot = a["salle"], a["emplacement"]
        key = f"{rc}_{slot}"
        if key not in CONTENU:
            continue
        annee, titre = CONTENU[key]
        _, x0, x1, y0, y1, _, kind = kinds[rc]
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        px, py = a.location.x, a.location.y
        if kind == "coin":
            dx, dy = -math.copysign(1, cx), -math.copysign(1, cy)
        elif kind == "petite" or x1 - x0 > y1 - y0:
            dx, dy = 0.0, math.copysign(1, cy - py)
        else:
            dx, dy = math.copysign(1, cx - px), 0.0
        big = a["taille"] == "phare"
        cu = bpy.data.curves.new(f"HOLO_{a.name}", "FONT")
        cu.body = f"{annee}\n{_wrap(titre, 18 if not big else 22)}"
        cu.align_x, cu.align_y = "CENTER", "BOTTOM"
        cu.size = 0.26 if big else 0.2
        cu.materials.append(holo_txt)
        t = bpy.data.objects.new(f"HOLO_{a.name}", cu)
        t.location = (px + 0.25 * dx, py + 0.25 * dy, z0 + (3.65 if big else 2.95))
        t.rotation_euler = (math.pi / 2, 0, math.atan2(dx, -dy))
        dc.objects.link(t)
        a["annee"], a["titre"] = annee, titre
        for e in inventaire:
            if e["id"] == a.name:
                e["annee"], e["titre"] = annee, titre
        titres += 1
    log["interieur"] = {"etage": n, "lustres": len(lights), "cartels": titres}


_decor_interieur()
