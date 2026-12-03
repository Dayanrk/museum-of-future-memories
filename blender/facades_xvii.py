"""
Façades et toitures « Grand Siècle » (XVIIe) du Musée des Souvenirs du Futur.

Exécuté à la fin de build_museum.py, avec ses variables (H, T, HT, OUT, IN, PAV_Y0, OPENINGS, M, root…).
Vocabulaire classique français, inspiré de la Cour Carrée et de la Colonnade du Louvre :
  - soubassement et rez-de-chaussée à bossages, baies cintrées avec clés et archivoltes ;
  - ordre colossal de pilastres sur les deux étages, colonnes engagées sur les avant-corps ;
  - fenêtres à chambranles, frontons triangulaires et cintrés en alternance, croisées à petits-bois ;
  - entablement complet (architrave, frise, corniche à modillons), frontons au centre des façades ;
  - combles à la Mansart en ardoise avec lucarnes, pavillons d'angle plus hauts, souches de cheminées ;
  - pavillon d'entrée : colonnes jumelées, balcon, fronton avec horloge, dôme à tambour et lanterne.
Tout est en géométrie simple (boîtes, prismes, cylindres) regroupée par matériau pour rester léger.
"""
import bpy, bmesh, math

ZC = 16.8          # bas de l'entablement
ZT = 18.6          # haut de la corniche (départ des combles)
fx = new_coll("Facades_XVII", root)

# ------------------------------------------------------------------ matériaux
MAT = {
    "pierre": material("M_Pierre_Taille", (0.82, 0.77, 0.66), rough=0.8),
    "pierre_c": material("M_Pierre_Moulures", (0.88, 0.84, 0.74), rough=0.7),
    "ardoise": material("M_Ardoise", (0.16, 0.18, 0.22), rough=0.45, metal=0.1),
    "plomb": material("M_Plomb", (0.40, 0.43, 0.46), rough=0.35, metal=0.7),
    "dorure": material("M_Dorure", (0.85, 0.63, 0.26), rough=0.25, metal=1.0),
    "vitre": material("M_Vitre", (0.10, 0.13, 0.16), alpha=0.45, rough=0.04, metal=0.3),
    "menuis": material("M_Menuiserie", (0.86, 0.86, 0.82), rough=0.5),
    "cadran": material("M_Cadran", (0.95, 0.94, 0.90), rough=0.4),
    "pave": material("M_Pave_Parvis", (0.64, 0.61, 0.56), rough=0.85),
    "gazon": M["pelouse"],
    "fer": M["garde"],
}

def add_noise(mat, c1, c2, scale=1.2, bump=0.25, slate=False):
    """Variation de teinte + relief léger (pierre) ou rangs d'ardoises (bandes horizontales)."""
    try:
        nt = mat.node_tree
        if any(n.type in ("TEX_NOISE", "TEX_WAVE") for n in nt.nodes):
            return
        p = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        tc = nt.nodes.new("ShaderNodeTexCoord")
        nz = nt.nodes.new("ShaderNodeTexNoise")
        nz.inputs["Scale"].default_value = scale
        nz.inputs["Detail"].default_value = 6.0
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.35, 0.68
        ramp.color_ramp.elements[0].color = (*c1, 1)
        ramp.color_ramp.elements[1].color = (*c2, 1)
        nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
        nt.links.new(nz.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], p.inputs["Base Color"])
        if slate:
            hz = nt.nodes.new("ShaderNodeTexWave")
            hz.wave_type, hz.bands_direction = "BANDS", "Z"
            hz.inputs["Scale"].default_value = 4.0
        else:
            hz = nt.nodes.new("ShaderNodeTexNoise")
            hz.inputs["Scale"].default_value = 35.0
        nt.links.new(tc.outputs["Object"], hz.inputs["Vector"])
        bp = nt.nodes.new("ShaderNodeBump")
        bp.inputs["Strength"].default_value = bump
        nt.links.new(hz.outputs["Fac"] if "Fac" in hz.outputs else hz.outputs[0], bp.inputs["Height"])
        nt.links.new(bp.outputs["Normal"], p.inputs["Normal"])
    except Exception as e:
        log.setdefault("avertissements", []).append(f"{mat.name}: {e}")

add_noise(MAT["pierre"], (0.76, 0.71, 0.60), (0.86, 0.81, 0.70))
add_noise(MAT["pierre_c"], (0.84, 0.80, 0.70), (0.92, 0.88, 0.79), bump=0.15)
add_noise(M["facade"], (0.76, 0.71, 0.60), (0.86, 0.81, 0.70))
add_noise(M["mur"], (0.80, 0.76, 0.66), (0.88, 0.84, 0.75), bump=0.1)
add_noise(MAT["ardoise"], (0.13, 0.15, 0.19), (0.20, 0.22, 0.26), scale=3.0, bump=0.4, slate=True)

# ------------------------------------------------------------------ accumulateur de géométrie
class GB:
    def __init__(self):
        self.parts = {}

    def _p(self, key):
        return self.parts.setdefault(key, ([], [], []))

    def prism(self, key, cap0, cap1, smooth_sides=False):
        v, f, sm = self._p(key)
        i, n = len(v), len(cap0)
        v += list(cap0) + list(cap1)
        f.append(tuple(range(i + n - 1, i - 1, -1))); sm.append(False)
        f.append(tuple(range(i + n, i + 2 * n))); sm.append(False)
        for k in range(n):
            a, b = i + k, i + (k + 1) % n
            f.append((a, b, b + n, a + n)); sm.append(smooth_sides)

    def box(self, key, x0, x1, y0, y1, z0, z1):
        x0, x1 = sorted((x0, x1)); y0, y1 = sorted((y0, y1)); z0, z1 = sorted((z0, z1))
        if x1 - x0 < 1e-4 or y1 - y0 < 1e-4 or z1 - z0 < 1e-4:
            return
        q = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        self.prism(key, [(x, y, z0) for x, y in q], [(x, y, z1) for x, y in q])

    def obox(self, key, cx, cy, z0, z1, sx, sy, rot):
        c, s = math.cos(rot), math.sin(rot)
        q = [(-sx / 2, -sy / 2), (sx / 2, -sy / 2), (sx / 2, sy / 2), (-sx / 2, sy / 2)]
        q = [(cx + x * c - y * s, cy + x * s + y * c) for x, y in q]
        self.prism(key, [(x, y, z0) for x, y in q], [(x, y, z1) for x, y in q])

    def cyl(self, key, cx, cy, z0, z1, r, seg=16, r1=None):
        r1 = r if r1 is None else r1
        a = [2 * math.pi * k / seg for k in range(seg)]
        self.prism(key, [(cx + r * math.cos(t), cy + r * math.sin(t), z0) for t in a],
                   [(cx + r1 * math.cos(t), cy + r1 * math.sin(t), z1) for t in a], smooth_sides=True)

    def lathe(self, key, cx, cy, z0, prof, seg=10):
        v, f, sm = self._p(key)
        i = len(v)
        for dz, r in prof:
            for k in range(seg):
                t = 2 * math.pi * k / seg
                v.append((cx + r * math.cos(t), cy + r * math.sin(t), z0 + dz))
        nr = len(prof)
        for j in range(nr - 1):
            for k in range(seg):
                a, b = i + j * seg + k, i + j * seg + (k + 1) % seg
                f.append((a, b, b + seg, a + seg)); sm.append(True)
        f.append(tuple(i + k for k in reversed(range(seg)))); sm.append(False)
        f.append(tuple(i + (nr - 1) * seg + k for k in range(seg))); sm.append(False)

    def dome(self, key, cx, cy, zb, R, Hh, seg=32, J=10):
        v, f, sm = self._p(key)
        i = len(v)
        for j in range(J):
            lat = (math.pi / 2) * j / J
            for k in range(seg):
                lon = 2 * math.pi * k / seg
                v.append((cx + R * math.cos(lat) * math.cos(lon), cy + R * math.cos(lat) * math.sin(lon),
                          zb + Hh * math.sin(lat)))
        top = len(v); v.append((cx, cy, zb + Hh))
        for j in range(J - 1):
            for k in range(seg):
                a, b = i + j * seg + k, i + j * seg + (k + 1) % seg
                f.append((a, b, b + seg, a + seg)); sm.append(True)
        for k in range(seg):
            a, b = i + (J - 1) * seg + k, i + (J - 1) * seg + (k + 1) % seg
            f.append((a, b, top)); sm.append(True)
        f.append(tuple(i + k for k in reversed(range(seg)))); sm.append(False)

    def loft_squares(self, key, rings, cx=0.0, cy=0.0, closed_ring=True):
        """Toiture par anneaux carrés concentriques (arêtiers d'angle automatiques)."""
        v, f, sm = self._p(key)
        i = len(v)
        for h, z in rings:
            v += [(cx - h, cy - h, z), (cx + h, cy - h, z), (cx + h, cy + h, z), (cx - h, cy + h, z)]
        n = len(rings)
        pairs = [(j, (j + 1) % n) for j in range(n if closed_ring else n - 1)]
        for j0, j1 in pairs:
            for k in range(4):
                a, b = i + 4 * j0 + k, i + 4 * j0 + (k + 1) % 4
                c, d = i + 4 * j1 + (k + 1) % 4, i + 4 * j1 + k
                f.append((a, b, c, d)); sm.append(False)
        if not closed_ring:
            f.append((i + 3, i + 2, i + 1, i)); sm.append(False)
            e = i + 4 * (n - 1)
            f.append((e, e + 1, e + 2, e + 3)); sm.append(False)

    def build(self, coll, prefix):
        made = {}
        for key, (v, f, sm) in self.parts.items():
            if not v:
                continue
            me = bpy.data.meshes.new(f"{prefix}_{key}")
            me.from_pydata(v, [], f)
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
            me.polygons.foreach_set("use_smooth", sm)
            me.update()
            me.materials.append(MAT[key])
            ob = bpy.data.objects.new(f"{prefix}_{key}", me)
            coll.objects.link(ob)
            log["objets"] += 1
            made[key] = ob
        return made

G = GB()

# ------------------------------------------------------------------ repère de façade (u le long du mur, z, w vers l'extérieur)
class Run:
    def __init__(self, name, axis, fixed, ext, u0, u1, ground, ends, mansard, ped=None, cols=None):
        self.name, self.axis, self.fixed, self.ext = name, axis, fixed, ext
        self.u0, self.u1, self.ground, self.ends, self.mansard = u0, u1, ground, ends, mansard
        self.ped, self.cols = ped, cols
        self.ops = [o for o in OPENINGS if o["axis"] == axis and abs(o["fixed"] - fixed) < 1e-6
                    and o["ext"] == ext and u0 - 0.01 <= o["c"] <= u1 + 0.01]

    def X(self, u, w):
        d = self.fixed + self.ext * (HT + w)
        return (u, d) if self.axis == "x" else (d, u)

def fbox(run, key, u0, u1, z0, z1, w0, w1):
    x0, y0 = run.X(u0, w0)
    x1, y1 = run.X(u1, w1)
    G.box(key, x0, x1, y0, y1, z0, z1)

def fprism(run, key, pts, w0, w1):
    G.prism(key, [(*run.X(u, w0), z) for u, z in pts], [(*run.X(u, w1), z) for u, z in pts])

def fcyl(run, key, u, w, z0, z1, r, seg=20, r1=None):
    x, y = run.X(u, w)
    G.cyl(key, x, y, z0, z1, r, seg, r1)

def band(run, key, z0, z1, w0, w1, cut=True):
    """Bandeau horizontal sur toute la façade, interrompu par les baies qu'il croise."""
    a = run.u0 - (w1 if run.ends[0] else 0.0)
    b = run.u1 + (w1 if run.ends[1] else 0.0)
    cuts = sorted((o["c"] - o["w"] / 2, o["c"] + o["w"] / 2) for o in run.ops
                  if cut and o["z0"] + o["zb"] < z1 - 1e-6 and o["z0"] + o["zt"] > z0 + 1e-6)
    cur = a
    for s, e in cuts:
        if s > cur:
            fbox(run, key, cur, s, z0, z1, w0, w1)
        cur = max(cur, e)
    if b > cur:
        fbox(run, key, cur, b, z0, z1, w0, w1)

def arc_pts(c, zc, r, a0, a1, n):
    return [(c + r * math.cos(a0 + (a1 - a0) * k / n), zc + r * math.sin(a0 + (a1 - a0) * k / n)) for k in range(n + 1)]

def annulus(run, key, c, zc, r0, r1, a0, a1, n, w0, w1):
    p0, p1 = arc_pts(c, zc, r0, a0, a1, n), arc_pts(c, zc, r1, a0, a1, n)
    for k in range(n):
        fprism(run, key, [p0[k], p1[k], p1[k + 1], p0[k + 1]], w0, w1)

def disk(run, key, c, zc, r, w0, w1, n=24):
    fprism(run, key, arc_pts(c, zc, r, 0, 2 * math.pi, n)[:-1], w0, w1)

def rect_rot(c, zc, length, width, ang, back=0.0):
    """Rectangle tourné (aiguille, rayon) partant du centre ; ang mesuré depuis midi, sens horaire."""
    du, dz = math.sin(ang), math.cos(ang)
    pu, pz = dz, -du
    a, b = -back, length
    return [(c + du * a + pu * width / 2, zc + dz * a + pz * width / 2),
            (c + du * b + pu * width / 2, zc + dz * b + pz * width / 2),
            (c + du * b - pu * width / 2, zc + dz * b - pz * width / 2),
            (c + du * a - pu * width / 2, zc + dz * a - pz * width / 2)]

# ------------------------------------------------------------------ éléments de baies
def glazing(run, c, hw, zb, zt):
    wm = -T / 2
    fbox(run, "vitre", c - hw, c + hw, zb, zt, wm - 0.01, wm + 0.01)
    b = 0.08
    for a0, a1, z0, z1 in ((c - hw, c - hw + b, zb, zt), (c + hw - b, c + hw, zb, zt), (c - 0.04, c + 0.04, zb, zt),
                           (c - hw, c + hw, zb, zb + b), (c - hw, c + hw, zt - b, zt)):
        fbox(run, "menuis", a0, a1, z0, z1, wm - 0.045, wm + 0.045)
    nh = max(2, round((zt - zb) / 0.6))
    for k in range(1, nh):
        z = zb + (zt - zb) * k / nh
        fbox(run, "menuis", c - hw, c + hw, z - 0.025, z + 0.025, wm - 0.035, wm + 0.035)

def arched(run, c, hw, zb, zt, sill):
    """Baie cintrée du rez-de-chaussée : écoinçons, archivolte, impostes, clé."""
    r, sp = hw, zt - hw
    N = 10
    pts = arc_pts(c, sp, r, 0, math.pi, N)
    for k in range(N):
        corner = (c + r, zt) if k < N / 2 else (c - r, zt)
        fprism(run, "pierre", [corner, pts[k], pts[k + 1]], -T, 0.0)
    annulus(run, "pierre_c", c, sp, r, r + 0.38, 0, math.pi, 12, -0.02, 0.14)
    for s in (-1, 1):
        fbox(run, "pierre_c", c + s * r, c + s * (r + 0.45), sp - 0.3, sp, -0.02, 0.15)
    fprism(run, "pierre_c", [(c - 0.22, zt - 0.1), (c + 0.22, zt - 0.1), (c + 0.32, zt + 0.62), (c - 0.32, zt + 0.62)],
           -0.02, 0.22)
    if sill:
        fbox(run, "pierre_c", c - hw - 0.25, c + hw + 0.25, zb - 0.18, zb, -0.02, 0.22)

def surround(run, c, hw, zb, zt, kind):
    f = 0.26
    fbox(run, "pierre_c", c - hw - f, c - hw, zb, zt, -0.02, 0.12)
    fbox(run, "pierre_c", c + hw, c + hw + f, zb, zt, -0.02, 0.12)
    fbox(run, "pierre_c", c - hw - f, c + hw + f, zt, zt + f, -0.02, 0.12)
    fbox(run, "pierre_c", c - hw - f - 0.12, c - hw - f, zt - 0.25, zt + f, -0.02, 0.12)   # crossettes
    fbox(run, "pierre_c", c + hw + f, c + hw + f + 0.12, zt - 0.25, zt + f, -0.02, 0.12)
    fbox(run, "pierre_c", c - hw - 0.38, c + hw + 0.38, zb - 0.2, zb, -0.02, 0.26)          # appui
    for s in (-1, 1):
        fbox(run, "pierre_c", c + s * (hw + 0.2) - 0.1, c + s * (hw + 0.2) + 0.1, zb - 0.55, zb - 0.2, -0.02, 0.18)
    if kind in ("tri", "seg"):
        fbox(run, "pierre", c - hw - f, c + hw + f, zt + f, zt + f + 0.22, -0.02, 0.08)
        zc = zt + f + 0.22
        fbox(run, "pierre_c", c - hw - 0.48, c + hw + 0.48, zc, zc + 0.18, -0.02, 0.3)
        base, W = zc + 0.18, hw + 0.48
        if kind == "tri":
            fprism(run, "pierre_c", [(c - W, base), (c + W, base), (c, base + 0.7)], -0.02, 0.28)
        else:
            rise = 0.5
            R = (W * W + rise * rise) / (2 * rise)
            zc0 = base + rise - R
            a = math.asin(W / R)
            pts = [(c + R * math.sin(-a + 2 * a * k / 10), zc0 + R * math.cos(-a + 2 * a * k / 10)) for k in range(11)]
            fprism(run, "pierre_c", pts, -0.02, 0.28)
    else:   # clé passante
        fprism(run, "pierre_c", [(c - 0.18, zt - 0.05), (c + 0.18, zt - 0.05), (c + 0.26, zt + f + 0.18),
                                 (c - 0.26, zt + f + 0.18)], -0.02, 0.2)

def dormer(run, c):
    z = ZT
    fbox(run, "pierre_c", c - 0.95, c + 0.95, z, z + 2.9, -2.6, -0.45)
    for s in (-1, 1):
        fbox(run, "pierre_c", c + s * 0.62, c + s * 1.05, z, z + 2.9, -0.5, -0.32)
    fbox(run, "vitre", c - 0.62, c + 0.62, z + 0.25, z + 2.6, -0.5, -0.43)
    fbox(run, "menuis", c - 0.04, c + 0.04, z + 0.25, z + 2.6, -0.44, -0.40)
    for zz in (z + 1.0, z + 1.8):
        fbox(run, "menuis", c - 0.62, c + 0.62, zz - 0.035, zz + 0.035, -0.44, -0.40)
    fbox(run, "pierre_c", c - 0.62, c + 0.62, z + 2.6, z + 2.9, -0.5, -0.32)
    fprism(run, "pierre_c", [(c - 1.2, z + 2.9), (c + 1.2, z + 2.9), (c, z + 3.65)], -0.55, -0.25)
    fprism(run, "ardoise", [(c - 1.08, z + 2.9), (c + 1.08, z + 2.9), (c, z + 3.55)], -2.9, -0.5)

def column(run, u, r, wc):
    fbox(run, "pierre_c", u - 0.62, u + 0.62, 6.0, 6.75, -0.05, wc + 0.62)                  # piédestal
    fcyl(run, "pierre_c", u, wc, 6.75, 7.0, r + 0.12)                                        # base
    fcyl(run, "pierre_c", u, wc, 7.0, ZC - 0.6, r, seg=24, r1=r * 0.88)                      # fût
    fcyl(run, "pierre_c", u, wc, ZC - 0.6, ZC - 0.35, r * 0.9, seg=24, r1=r + 0.14)          # chapiteau
    fbox(run, "pierre_c", u - r - 0.2, u + r + 0.2, ZC - 0.35, ZC, wc - r - 0.2, wc + r + 0.2)   # abaque
    front = wc + r
    fbox(run, "pierre_c", u - 0.75, u + 0.75, ZC, ZC + 0.45, -0.05, front + 0.12)           # ressaut d'entablement
    fbox(run, "pierre", u - 0.75, u + 0.75, ZC + 0.45, ZC + 1.05, -0.05, front + 0.06)
    fbox(run, "pierre_c", u - 0.95, u + 0.95, ZC + 1.05, ZT, -T, front + 0.75)

def pediment(run, c, half, h, wf, wb, orn):
    b = ZT
    fbox(run, "pierre_c", c - half - 0.45, c + half + 0.45, b, b + 0.35, wb, wf + 0.35)
    tb = b + 0.35
    fprism(run, "pierre", [(c - half, tb), (c + half, tb), (c, tb + h)], wb, wf)
    t = 0.5
    fprism(run, "pierre_c", [(c - half - 0.45, tb), (c - half, tb), (c, tb + h), (c, tb + h + t)], wb, wf + 0.35)
    fprism(run, "pierre_c", [(c + half + 0.45, tb), (c, tb + h + t), (c, tb + h), (c + half, tb)], wb, wf + 0.35)
    if orn == "soleil":
        zc = tb + h * 0.38
        disk(run, "dorure", c, zc, 0.62, wf - 0.02, wf + 0.12)
        for k in range(16):
            ang = 2 * math.pi * k / 16
            L = 1.15 if k % 2 == 0 else 0.9
            p = [(c + 0.5 * math.sin(ang - 0.12), zc + 0.5 * math.cos(ang - 0.12)),
                 (c + L * math.sin(ang), zc + L * math.cos(ang)),
                 (c + 0.5 * math.sin(ang + 0.12), zc + 0.5 * math.cos(ang + 0.12))]
            fprism(run, "dorure", p, wf - 0.02, wf + 0.07)
    elif orn == "oculus":
        zc = tb + h * 0.4
        annulus(run, "pierre_c", c, zc, 0.5, 0.75, 0, 2 * math.pi, 20, wf - 0.05, wf + 0.14)
        disk(run, "vitre", c, zc, 0.5, wf - 0.05, wf + 0.03)
        fprism(run, "pierre_c", [(c - 0.16, zc + 0.45), (c + 0.16, zc + 0.45), (c + 0.22, zc + 0.85), (c - 0.22, zc + 0.85)],
               wf - 0.05, wf + 0.18)
    elif orn == "horloge":
        zc, r = tb + 1.75, 0.85
        disk(run, "cadran", c, zc, r, wf - 0.02, wf + 0.06, n=32)
        annulus(run, "dorure", c, zc, r, r + 0.17, 0, 2 * math.pi, 32, wf - 0.02, wf + 0.12)
        for k in range(12):
            fprism(run, "dorure", rect_rot(c, zc, 0.8, 0.07, 2 * math.pi * k / 12, back=-0.66), wf + 0.06, wf + 0.08)
        fprism(run, "dorure", rect_rot(c, zc, 0.45, 0.07, math.radians(253), back=0.08), wf + 0.08, wf + 0.1)  # 20 h 26
        fprism(run, "dorure", rect_rot(c, zc, 0.7, 0.05, math.radians(156), back=0.1), wf + 0.1, wf + 0.12)
        txt = label("XVII_Inscription_Fronton", fx, MAT["dorure"], "MUSÉE DES SOUVENIRS DU FUTUR",
                    (0, 0, tb + 0.42), size=0.42,
                    rot=(math.pi / 2, 0, 0) if run.ext < 0 else (math.pi / 2, 0, math.pi))
        txt.location.x, txt.location.y = run.X(c, wf + 0.03)
        txt.data.extrude = 0.02

def balustrade(run, ua, ub, z, wc):
    fbox(run, "pierre_c", ua, ub, z, z + 0.22, wc - 0.25, wc + 0.25)
    fbox(run, "pierre_c", ua, ub, z + 0.95, z + 1.12, wc - 0.27, wc + 0.27)
    prof = [(0, 0.09), (0.06, 0.09), (0.1, 0.06), (0.3, 0.115), (0.46, 0.06), (0.55, 0.05), (0.62, 0.085), (0.73, 0.085)]
    n = int((ub - ua - 0.6) / 0.32)
    for k in range(n + 1):
        u = ua + 0.3 + k * (ub - ua - 0.6) / max(n, 1)
        x, y = run.X(u, wc)
        G.lathe("pierre_c", x, y, z + 0.22, prof, seg=8)
    for u in (ua + 0.3, ub - 0.3):
        fbox(run, "pierre_c", u - 0.3, u + 0.3, z, z + 1.25, wc - 0.32, wc + 0.32)

def fire_pot(x, y, z):
    G.lathe("pierre_c", x, y, z, [(0, 0.22), (0.12, 0.22), (0.16, 0.12), (0.35, 0.3), (0.62, 0.32), (0.78, 0.17),
                                   (0.84, 0.2), (0.9, 0.05)], seg=12)
    G.cyl("dorure", x, y, z + 0.9, z + 1.4, 0.16, seg=10, r1=0.01)

# ------------------------------------------------------------------ décor d'une façade
def decorate(run):
    g = run.ground
    if g < -0.01:
        band(run, "pierre", g, 0.0, -0.02, 0.24, cut=False)
    band(run, "pierre", max(g, 0.0), 0.9, -0.02, 0.24)
    for k in range(9):                                  # bossages continus du rez-de-chaussée
        z = 0.9 + 0.5 * k
        band(run, "pierre", z + 0.04, z + 0.46, -0.02, 0.1)
    band(run, "pierre_c", 5.4, 5.75, -0.02, 0.2)        # cordon
    band(run, "pierre_c", 5.75, 6.0, -0.02, 0.32)

    for end in (0, 1):                                  # chaînes d'angle (angles saillants)
        if not run.ends[end]:
            continue
        u = run.u0 if end == 0 else run.u1
        z, k = 6.0, 0
        while z + 0.5 <= ZC:
            L = 1.05 if (k + (run.axis == "y")) % 2 == 0 else 0.6
            a, b = (u - 0.1, u + L) if end == 0 else (u - L, u + 0.1)
            fbox(run, "pierre_c", a, b, z + 0.03, z + 0.5, -0.02, 0.1)
            z += 0.53; k += 1

    cols = run.cols["us"] if run.cols else ()
    w1 = sorted(o["c"] for o in run.ops if round(o["z0"] / H) == 1)
    for a, b in zip(w1, w1[1:]):                        # ordre colossal de pilastres
        p = (a + b) / 2
        if p - run.u0 < 1.6 or run.u1 - p < 1.6 or any(abs(p - cu) < 1.3 for cu in cols):
            continue
        fbox(run, "pierre_c", p - 0.45, p + 0.45, 6.0, ZC, -0.02, 0.18)
        fbox(run, "pierre_c", p - 0.56, p + 0.56, 6.0, 6.45, -0.02, 0.26)
        fbox(run, "pierre_c", p - 0.5, p + 0.5, ZC - 0.56, ZC - 0.48, -0.02, 0.22)
        fbox(run, "pierre_c", p - 0.6, p + 0.6, ZC - 0.45, ZC, -0.02, 0.28)
    for cu in cols:
        column(run, cu, run.cols["r"], run.cols["wc"])

    band(run, "pierre_c", ZC, ZC + 0.2, -0.02, 0.26)    # architrave
    band(run, "pierre_c", ZC + 0.2, ZC + 0.45, -0.02, 0.32)
    band(run, "pierre", ZC + 0.45, ZC + 1.05, -0.02, 0.24)   # frise
    band(run, "pierre_c", ZC + 1.05, ZC + 1.2, -0.02, 0.42)
    band(run, "pierre_c", ZC + 1.2, ZC + 1.45, -T, 0.42)
    band(run, "pierre_c", ZC + 1.45, ZC + 1.7, -T, 1.0)      # larmier
    band(run, "pierre_c", ZC + 1.7, ZT, -T, 0.9)
    u = run.u0 + 0.4
    while u < run.u1 - 0.3:                             # modillons
        fbox(run, "pierre_c", u - 0.11, u + 0.11, ZC + 1.2, ZC + 1.45, 0.4, 0.92)
        u += 0.75

    for n in (0, 1, 2):
        ops = sorted((o for o in run.ops if round(o["z0"] / H) == n), key=lambda o: o["c"])
        for i, o in enumerate(ops):
            c, hw = o["c"], o["w"] / 2
            zb, zt = o["z0"] + o["zb"], o["z0"] + o["zt"]
            if o["w"] < 4.9:
                glazing(run, c, hw, zb, zt)
            if n == 0:
                arched(run, c, hw, zb, zt, sill=o["zb"] > 0)
            elif n == 1:
                surround(run, c, hw, zb, zt, "tri" if i % 2 == 0 else "seg")
            else:
                surround(run, c, hw, zb, zt, "clef")
            if n == 2 and run.mansard and not (run.ped and abs(c - run.ped["c"]) < run.ped["half"] + 1.2):
                dormer(run, c)

    if run.ped:
        p = run.ped
        pediment(run, p["c"], p["half"], p["h"], p["wf"], p.get("wb", -2.2), p.get("orn"))

# ------------------------------------------------------------------ les façades
AV = dict(us=(-9, -3, 3, 9), r=0.42, wc=0.45)            # avant-corps central à colonnes engagées
RUNS = [
    Run("Nord", "x", OUT, 1, -OUT - HT, OUT + HT, -0.6, (True, True), True,
        ped=dict(c=0, half=9.95, h=3.0, wf=1.27, orn="soleil"), cols=AV),
    Run("Est", "y", OUT, 1, -OUT - HT, OUT + HT, -0.6, (True, True), True,
        ped=dict(c=0, half=9.95, h=3.0, wf=1.27, orn="soleil"), cols=AV),
    Run("Ouest", "y", -OUT, -1, -OUT - HT, OUT + HT, -0.6, (True, True), True,
        ped=dict(c=0, half=9.95, h=3.0, wf=1.27, orn="soleil"), cols=AV),
    Run("Sud_Ouest", "x", -OUT, -1, -OUT - HT, -12 - HT, -0.6, (True, False), True),
    Run("Sud_Est", "x", -OUT, -1, 12 + HT, OUT + HT, -0.6, (False, True), True),
    Run("Pavillon_Face", "x", PAV_Y0, -1, -12 - HT, 12 + HT, -0.6, (True, True), False,
        ped=dict(c=0, half=11.6, h=3.25, wf=1.42, wb=-1.5, orn="horloge"),
        cols=dict(us=(-11, -10, -4, -3, 3, 4, 10, 11), r=0.42, wc=0.6)),
    Run("Pavillon_Ouest", "y", -12, -1, PAV_Y0 - HT, -OUT - HT, -0.6, (True, False), False),
    Run("Pavillon_Est", "y", 12, 1, PAV_Y0 - HT, -OUT - HT, -0.6, (True, False), False),
    Run("Jardin_Nord", "x", IN, -1, -IN + HT, IN - HT, 0.0, (False, False), True,
        ped=dict(c=0, half=7.6, h=2.4, wf=0.6, orn="oculus")),
    Run("Jardin_Sud", "x", -IN, 1, -IN + HT, IN - HT, 0.0, (False, False), True,
        ped=dict(c=0, half=7.6, h=2.4, wf=0.6, orn="oculus")),
    Run("Jardin_Est", "y", IN, -1, -IN + HT, IN - HT, 0.0, (False, False), True,
        ped=dict(c=0, half=7.6, h=2.4, wf=0.6, orn="oculus")),
    Run("Jardin_Ouest", "y", -IN, 1, -IN + HT, IN - HT, 0.0, (False, False), True,
        ped=dict(c=0, half=7.6, h=2.4, wf=0.6, orn="oculus")),
]
for run in RUNS:
    decorate(run)
log["facades"] = {r.name: len(r.ops) for r in RUNS}

# balcon en fer forgé au-dessus de la porte d'honneur
pf = RUNS[5]
fbox(pf, "pierre_c", -2.0, 2.0, 5.95, 6.2, -0.02, 1.15)
for s in (-1, 1):
    fbox(pf, "pierre_c", s * 1.6 - 0.15, s * 1.6 + 0.15, 5.3, 5.95, -0.02, 0.95)
fbox(pf, "fer", -2.0, 2.0, 7.0, 7.06, 1.0, 1.1)
fbox(pf, "fer", -2.0, 2.0, 6.25, 6.3, 1.0, 1.1)
for s in (-1, 1):
    fbox(pf, "fer", s * 2.0 - 0.03, s * 2.0 + 0.03, 6.2, 7.06, 0.0, 1.1)
u = -1.9
while u <= 1.91:
    fbox(pf, "fer", u - 0.015, u + 0.015, 6.2, 7.0, 1.03, 1.07)
    u += 0.12

# perron devant l'entrée
for k in range(3):
    G.box("pierre", -5.5, 5.5, PAV_Y0 - HT - 0.45 * (3 - k), PAV_Y0 - HT, -0.6, -0.6 + 0.2 * (k + 1))

# ------------------------------------------------------------------ toitures
# combles à la Mansart sur l'anneau : brisis raide puis terrasson, faîtage au milieu des ailes
G.loft_squares("ardoise", [(OUT, ZT), (OUT - 1.7, 23.5), ((OUT + IN) / 2, 25.0), (IN + 1.7, 23.5), (IN, ZT)])
def sq_ring(key, h, z0, z1, t, cx=0.0, cy=0.0):
    G.box(key, cx - h - t, cx + h + t, cy - h - t, cy - h + t, z0, z1)
    G.box(key, cx - h - t, cx + h + t, cy + h - t, cy + h + t, z0, z1)
    G.box(key, cx - h - t, cx - h + t, cy - h, cy + h, z0, z1)
    G.box(key, cx + h - t, cx + h + t, cy - h, cy + h, z0, z1)
sq_ring("plomb", (OUT + IN) / 2, 24.95, 25.2, 0.18)            # faîtage
sq_ring("plomb", OUT - 1.7, 23.42, 23.58, 0.1)                 # ligne de brisis
sq_ring("plomb", IN + 1.7, 23.42, 23.58, 0.1)

# pavillons d'angle : combles plus hauts, plate-forme en plomb et épi doré
for sx in (-1, 1):
    for sy in (-1, 1):
        cx, cy = sx * (OUT + IN) / 2, sy * (OUT + IN) / 2
        G.loft_squares("ardoise", [(7.0, ZT), (5.9, 24.6), (2.5, 28.4)], cx, cy, closed_ring=False)
        G.box("plomb", cx - 2.6, cx + 2.6, cy - 2.6, cy + 2.6, 28.4, 28.6)
        sq_ring("plomb", 5.9, 24.52, 24.68, 0.1, cx, cy)
        G.cyl("dorure", cx, cy, 28.6, 30.4, 0.08, seg=8)
        G.lathe("dorure", cx, cy, 29.0, [(0, 0.01), (0.1, 0.22), (0.3, 0.3), (0.5, 0.22), (0.6, 0.01)], seg=12)

# souches de cheminées sur le faîtage
mid = (OUT + IN) / 2
for x, y, along in ((-12, mid, "x"), (12, mid, "x"), (-18, -mid, "x"), (18, -mid, "x"),
                    (mid, -12, "y"), (mid, 12, "y"), (-mid, -12, "y"), (-mid, 12, "y")):
    sx, sy = (2.4, 1.0) if along == "x" else (1.0, 2.4)
    G.box("pierre", x - sx / 2, x + sx / 2, y - sy / 2, y + sy / 2, 22.8, 27.6)
    G.box("pierre_c", x - sx / 2 - 0.15, x + sx / 2 + 0.15, y - sy / 2 - 0.15, y + sy / 2 + 0.15, 27.6, 27.9)
    for k in (-1, 0, 1):
        px, py = (x + 0.7 * k, y) if along == "x" else (x, y + 0.7 * k)
        G.cyl("pierre_c", px, py, 27.9, 28.35, 0.16, seg=10)

# pavillon d'entrée : terrasse, balustrades, pots à feu, tambour, dôme et lanterne
G.box("pierre", -12 + HT, 12 - HT, PAV_Y0 + HT, -OUT - HT, ZT - 0.6, ZT)
for run in (RUNS[6], RUNS[7]):
    balustrade(run, PAV_Y0 + 0.3, -OUT - 0.6, ZT, -0.15)
for x in (-12.0, 12.0):
    G.box("pierre_c", x - 0.35, x + 0.35, PAV_Y0 - 0.35, PAV_Y0 + 0.35, ZT, ZT + 1.25)
    fire_pot(x, PAV_Y0, ZT + 1.25)

dcx, dcy, R = 0.0, PAV_Y0 + 7.0, 5.6
G.cyl("pierre", dcx, dcy, ZT, 23.4, R, seg=48)
G.cyl("pierre_c", dcx, dcy, ZT, ZT + 0.45, R + 0.4, seg=48)
for k in range(8):
    a = 2 * math.pi * k / 8
    for da in (-0.25, 0.25):                            # pilastres jumelés du tambour
        G.obox("pierre_c", dcx + (R + 0.08) * math.cos(a + da), dcy + (R + 0.08) * math.sin(a + da),
               ZT + 0.45, 23.4, 0.2, 0.55, a + da)
    G.obox("pierre_c", dcx + (R + 0.04) * math.cos(a), dcy + (R + 0.04) * math.sin(a), 19.5, 22.6, 0.14, 1.55, a)
    G.obox("vitre", dcx + (R + 0.1) * math.cos(a), dcy + (R + 0.1) * math.sin(a), 19.75, 22.35, 0.06, 1.15, a)
G.cyl("pierre_c", dcx, dcy, 23.4, 23.85, R + 0.45, seg=48)
G.cyl("pierre", dcx, dcy, 23.85, 24.3, R + 0.15, seg=48)
G.dome("ardoise", dcx, dcy, 24.3, R + 0.1, 6.4, seg=48, J=14)
G.cyl("pierre_c", dcx, dcy, 30.2, 30.9, 1.55, seg=24)
for k in range(8):
    a = 2 * math.pi * k / 8
    G.cyl("pierre_c", dcx + 1.25 * math.cos(a), dcy + 1.25 * math.sin(a), 30.9, 32.8, 0.11, seg=8)
G.cyl("vitre", dcx, dcy, 30.9, 32.8, 1.0, seg=24)
G.cyl("pierre_c", dcx, dcy, 32.8, 33.15, 1.5, seg=24)
G.dome("plomb", dcx, dcy, 33.15, 1.4, 1.3, seg=24, J=8)
G.cyl("dorure", dcx, dcy, 34.3, 36.2, 0.07, seg=8)
G.lathe("dorure", dcx, dcy, 34.8, [(0, 0.01), (0.1, 0.24), (0.3, 0.32), (0.5, 0.24), (0.6, 0.01)], seg=14)

# nervures dorées du dôme
cu = bpy.data.curves.new("XVII_Dome_Nervures", "CURVE")
cu.dimensions = "3D"
cu.bevel_depth = 0.07
cu.bevel_resolution = 2
for k in range(16):
    lon = 2 * math.pi * k / 16
    sp = cu.splines.new("POLY")
    pts = 14
    sp.points.add(pts - 1)
    for j in range(pts):
        lat = (math.pi / 2) * j / (pts - 1) * 0.93
        sp.points[j].co = (dcx + (R + 0.14) * math.cos(lat) * math.cos(lon),
                           dcy + (R + 0.14) * math.cos(lat) * math.sin(lon), 24.3 + 6.45 * math.sin(lat), 1)
cu.materials.append(MAT["dorure"])
rib = bpy.data.objects.new("XVII_Dome_Nervures", cu)
fx.objects.link(rib)

# ------------------------------------------------------------------ abords : pelouse, cour d'honneur pavée, allée périphérique
G.box("gazon", -180, 180, -180, 180, -0.66, -0.62)
G.box("pave", -48, 48, -130, -OUT - HT, -0.62, -0.6)
for s in (-1, 1):
    G.box("pave", -OUT - 6, OUT + 6, s * (OUT + HT), s * (OUT + 6), -0.62, -0.6)
    G.box("pave", s * (OUT + HT), s * (OUT + 6), -OUT - 6, OUT + 6, -0.62, -0.6)

made = G.build(fx, "XVII")
if "vitre" in made:
    for attr in ("visible_shadow",):
        try:
            setattr(made["vitre"], attr, False)
        except Exception:
            pass
log["facades_sommets"] = sum(len(o.data.vertices) for o in made.values())
