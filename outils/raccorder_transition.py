"""
Raccorde une vidéo de transition générée par IA aux deux images fixes du site.

Le générateur ne reprend pas nos images au pixel près : la première et la dernière image de la vidéo
sont décalées de 1 à 2 % (cadrage, zoom). Au fondu, on voyait donc deux images superposées.
Ce script refait le début et la fin de la vidéo pour que :
  - la toute première image soit EXACTEMENT l'image de départ (la façade) ;
  - la toute dernière image soit EXACTEMENT l'image d'arrivée (le hall) ;
  - la caméra parte et s'arrête en douceur (elle démarrait et s'arrêtait net).

Méthode : on mesure, image par image, le recalage (zoom + rotation + décalage) entre la vidéo et l'image fixe.
  Début : M images de plus où la caméra accélère depuis l'image fixe jusqu'à rejoindre la trajectoire de la vidéo ;
          l'image fixe se fond dans les premières images de la vidéo, recalées dessus (donc sans dédoublement).
  Fin   : M images de plus qui prolongent le mouvement à partir de la dernière image de la vidéo et freinent
          jusqu'au cadrage exact de l'image fixe, qui apparaît en fondu, recalée elle aussi.

  python3 outils/raccorder_transition.py \
      --video site/assets/entree/essais/facade-vers-hall-seedance.mp4 \
      --depart site/assets/facade-2560.jpg --arrivee site/assets/entree/essais/hall-A.png --rogner-arrivee 0,4,2688,1516 \
      --sortie site/assets/entree --nom facade-vers-hall --nom-retour hall-vers-facade --travail /chemin/temporaire

Dépendances : ffmpeg, numpy, scipy, scikit-image, Pillow.
"""
import argparse, glob, os, shutil, subprocess, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates, zoom as agrandir
from skimage.registration import optical_flow_tvl1
from skimage.feature import ORB, match_descriptors
from skimage.measure import ransac
from skimage.transform import SimilarityTransform, warp

ap = argparse.ArgumentParser()
ap.add_argument("--video", required=True)
ap.add_argument("--depart", required=True, help="image fixe du lieu de départ")
ap.add_argument("--arrivee", required=True, help="image fixe du lieu d'arrivée")
ap.add_argument("--rogner-arrivee", default="", help="x0,y0,x1,y1 : même recadrage que l'image du site")
ap.add_argument("--rogner-depart", default="", help="x0,y0,x1,y1 : même recadrage que l'image du site")
ap.add_argument("--sortie", required=True)
ap.add_argument("--nom", required=True)
ap.add_argument("--nom-retour", default="")
ap.add_argument("--travail", required=True, help="dossier temporaire (≈ 600 Mo d'images)")
ap.add_argument("--k0", type=int, default=8, help="image de la vidéo où l'on rejoint sa trajectoire")
ap.add_argument("--m-debut", type=int, default=12, help="images d'accélération au début")
ap.add_argument("--m-fin", type=int, default=10, help="images de freinage à la fin")
ap.add_argument("--vitesse-retour", type=float, default=1.25)
ap.add_argument("--m-saut", type=int, default=22, help="images fabriquées pour remplacer un saut d'image au milieu de la vidéo")
ap.add_argument("--duree", type=float, default=0, help="durée voulue en secondes (0 = durée de la vidéo d'origine)")
a = ap.parse_args()

L, H = 1920, 1080
src = os.path.join(a.travail, "src"); out = os.path.join(a.travail, "out")
for d in (src, out):
    shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", a.video, "-vf", f"scale={L}:{H}:flags=lanczos", "-pix_fmt", "rgb24", os.path.join(src, "%04d.png")], check=True)
N = len(glob.glob(os.path.join(src, "*.png")))
print("images de la vidéo :", N)

def lire(p, rogner=None):
    im = Image.open(p).convert("RGB")
    if rogner:
        im = im.crop(rogner)
    return np.asarray(im.resize((L, H), Image.LANCZOS), dtype=np.float32) / 255
def image(k):
    return lire(os.path.join(src, f"{k:04d}.png"))
def ecrire(i, img):
    Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(os.path.join(out, f"{i:04d}.png"), compress_level=1)

depart = lire(a.depart, tuple(map(int, a.rogner_depart.split(","))) if a.rogner_depart else None)
arrivee = lire(a.arrivee, tuple(map(int, a.rogner_arrivee.split(","))) if a.rogner_arrivee else None)

# ------------------------------------------------------------------ recalage : paramètres (ln zoom, angle, tx, ty)
def matrice(p):
    s, th = np.exp(p[0]), p[1]
    return np.array([[s * np.cos(th), -s * np.sin(th), p[2]], [s * np.sin(th), s * np.cos(th), p[3]], [0, 0, 1]])
def parametres(M):
    return np.array([.5 * np.log(M[0, 0] * M[1, 1] - M[0, 1] * M[1, 0]), np.arctan2(M[1, 0], M[0, 0]), M[0, 2], M[1, 2]])

def demi(img):   # mesure en demi-définition, en gris : plus rapide, bien assez précis
    return np.asarray(Image.fromarray((img * 255).astype(np.uint8)).convert("L").resize((L // 2, H // 2), Image.LANCZOS), dtype=float) / 255
def points(g):
    o = ORB(n_keypoints=2000); o.detect_and_extract(g)
    return o.keypoints, o.descriptors
def mesurer(ref, k):
    """Similitude qui amène l'image k de la vidéo sur l'image fixe (en pixels pleine définition)."""
    kp, de = points(demi(image(k)))
    m = match_descriptors(ref[1], de, cross_check=True, max_ratio=.8)
    t, inl = ransac((kp[m[:, 1]][:, ::-1], ref[0][m[:, 0]][:, ::-1]), SimilarityTransform, min_samples=3,
                    residual_threshold=2.0, max_trials=4000, rng=1)
    p = np.array([np.log(t.scale), t.rotation, 2 * t.translation[0], 2 * t.translation[1]])
    return p, int(inl.sum())

def trajectoire(ref_img, ks, degre=2):
    """Recalage lissé : un polynôme par paramètre, ajusté sur les images ks. Rend aussi les mesures brutes."""
    ref = points(demi(ref_img))
    P, poids = [], []
    for k in ks:
        p, n = mesurer(ref, k); P.append(p); poids.append(n)
    P = np.array(P)
    coefs = [np.polyfit(ks, P[:, i], degre, w=np.sqrt(poids)) for i in range(4)]
    f = lambda k: np.array([np.polyval(c, k) for c in coefs])
    ecart = np.abs(P - np.array([f(k) for k in ks])).max(axis=0)
    print("  mesures", [int(n) for n in poids], "| écart max au lissage : zoom %.4f, angle %.3f°, tx %.1f px, ty %.1f px" % (ecart[0], np.degrees(ecart[1]), ecart[2], ecart[3]))
    return f, dict(zip(ks, P))

def deformer(img, T, bord="edge"):
    return warp(img, np.linalg.inv(T), output_shape=(H, L), mode=bord, order=1, preserve_range=True).astype(np.float32)
def couverture(T, adouci=6):
    """1 là où l'image déformée par T couvre le cadre, 0 ailleurs, avec un bord adouci (vers l'intérieur)."""
    m = warp(np.ones((H, L), np.float32), np.linalg.inv(T), output_shape=(H, L), mode="constant", cval=0, order=1)
    if m.min() > .999:
        return m[..., None]
    return np.clip(2 * gaussian_filter(m, adouci) - 1, 0, 1)[..., None] * (m[..., None] > .999)
lisse = lambda t: float(np.clip(t, 0, 1)) ** 2 * (3 - 2 * float(np.clip(t, 0, 1)))

# ------------------------------------------------------------------ début : de l'image fixe à la trajectoire de la vidéo
print("début : recalage sur", a.depart)
k0, M = a.k0, a.m_debut
Pd, _ = trajectoire(depart, list(range(1, k0 + 5)))
camera = lambda k: parametres(np.linalg.inv(matrice(Pd(k))))      # image fixe -> cadre de l'image k
e_fin, v = camera(k0), (camera(k0 + .5) - camera(k0 - .5))
print("  à rejoindre (image %d) : zoom ×%.4f, décalage (%.1f, %.1f) px ; vitesse %.4f/image" % (k0, np.exp(e_fin[0]), e_fin[2], e_fin[3], v[0]))
n = 0
for j in range(M):
    t = j / M
    E = matrice(e_fin * (3 * t * t - 2 * t ** 3) + v * M * (t ** 3 - t * t))     # départ à l'arrêt, arrivée à la vitesse de la vidéo
    fixe = deformer(depart, E)
    k = int(round(1 + (k0 - 1) * t))
    T = E @ matrice(Pd(k))                                                      # image k de la vidéo, posée sur la même trajectoire
    al = lisse(j / (M * .6)) * couverture(T)
    n += 1; ecrire(n, fixe * (1 - al) + deformer(image(k), T) * al)

# ------------------------------------------------------------------ milieu : réparer les sauts d'image
# Il arrive que le générateur « coupe » : d'une image à la suivante, la caméra se retrouve ailleurs (plus près, recadrée).
# On repère ces sauts (écart entre deux images très au-dessus de ses voisins). Si les deux images montrent la même scène,
# on fabrique le mouvement manquant : la caméra glisse de l'une à l'autre (zoom + décalage mesurés) pendant un fondu recalé.
def recaler_par_glissement(c):
    """Zoom léger + décalage qui amènent l'image c-1 sur l'image c, trouvés par recherche directe sur les vignettes :
    on essaie les décalages un par un et on garde celui où les deux images se ressemblent le plus.
    Rend None si, même au mieux, elles ne se ressemblent pas assez."""
    B = vues[c]
    h, w = B.shape
    def ressemblance(A, ty, tx):
        a = A[max(0, -ty):h - max(0, ty), max(0, -tx):w - max(0, tx)]
        b = B[max(0, ty):h - max(0, -ty), max(0, tx):w - max(0, -tx)]
        return np.corrcoef(a.ravel(), b.ravel())[0, 1]
    sans = ressemblance(vues[c - 1], 0, 0)
    mieux = (-1, 1.0, 0, 0)
    for e in (.9, .95, 1.0, 1.05, 1.1, 1.15):
        A = np.asarray(Image.fromarray(vues[c - 1].astype(np.float32)).transform(
            (w, h), Image.AFFINE, (1 / e, 0, w / 2 * (1 - 1 / e), 0, 1 / e, h / 2 * (1 - 1 / e)), Image.BILINEAR), dtype=float)   # zoom autour du centre
        for ty in range(-h // 4, h // 4 + 1, 2):
            for tx in range(-w // 4, w // 4 + 1, 2):
                r = ressemblance(A, ty, tx)
                if r > mieux[0]:
                    mieux = (r, e, tx, ty)
    r, e, tx, ty = mieux
    if r < .5 or r < sans + .1:
        return None
    return np.array([np.log(e), 0.0, L / 2 * (1 - e) + tx * L / w, H / 2 * (1 - e) + ty * H / h]), r

def petite(k):
    return np.asarray(Image.open(os.path.join(src, f"{k:04d}.png")).convert("L").resize((320, 180)), dtype=float)
vues = {k: petite(k) for k in range(1, N + 1)}
ecart = {k: float(np.abs(vues[k] - vues[k - 1]).mean()) for k in range(2, N + 1)}       # écart entre k-1 et k
sauts = {}
for c in range(k0 + 6, N - 8):
    autour = np.median([ecart[i] for i in list(range(c - 4, c)) + list(range(c + 1, c + 5))])
    if ecart[c] > 8 and ecart[c] > 2.2 * autour:
        kp, de = points(demi(image(c - 1)))
        ref = points(demi(image(c)))
        m = match_descriptors(ref[1], de, cross_check=True, max_ratio=.8)
        t, inl = (ransac((kp[m[:, 1]][:, ::-1], ref[0][m[:, 0]][:, ::-1]), SimilarityTransform, min_samples=3,
                         residual_threshold=3.0, max_trials=4000, rng=1) if len(m) >= 30 else (None, np.zeros(1)))
        if inl.sum() >= 25:
            recalage, comment = np.array([np.log(t.scale), t.rotation, 2 * t.translation[0], 2 * t.translation[1]]), f"{int(inl.sum())} points communs"
        else:      # pas assez de points communs (rendu différent) : on cherche un simple glissement de l'image
            g = recaler_par_glissement(c)
            recalage, comment = (g[0], f"glissement, ressemblance {g[1]:.2f}") if g else (None, "")
        if recalage is None:
            print(f"milieu : saut entre les images {c - 1} et {c}, mais les deux vues ne se ressemblent pas : laissé tel quel")
            continue
        sauts[c] = recalage
        print(f"milieu : saut entre les images {c - 1} et {c} réparé (zoom ×{np.exp(recalage[0]):.3f}, décalage ({recalage[2]:.0f}, {recalage[3]:.0f}) px, "
              f"{comment})")

def flux_residuel(avant, apres, P):
    """Ce que le recalage global ne rattrape pas (le premier plan ne bouge pas comme le fond) : pour chaque zone de l'image
    d'après, de combien il faut encore décaler l'image d'avant, déjà recalée, pour qu'elles se superposent. En pixels."""
    f = 4
    gris = lambda im: np.asarray(Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8)).convert("L").resize((L // f, H // f), Image.LANCZOS), dtype=float) / 255
    v, u = optical_flow_tvl1(gris(apres), gris(deformer(avant, P)), attachment=10, tightness=0.3, num_warp=8, num_iter=20)
    return [agrandir(gaussian_filter(c, 2.5), f, order=1)[:H, :L] * f for c in (v, u)]            # (dy, dx), pleine définition

Y0, X0 = np.mgrid[0:H, 0:L].astype(np.float32)
def fondu_recale(avant, apres, P, G, t, fl):
    """Image intermédiaire entre « avant » (t = 0) et « après » (t = 1) : la caméra suit le trajet G, et chaque zone
    glisse en plus de sa part du flux résiduel. Les deux images restent donc superposées pendant tout le fondu."""
    Gi = np.linalg.inv(G); PB = P @ Gi                                   # cadre de sortie -> image d'avant / image d'après
    xb, yb = PB[0, 0] * X0 + PB[0, 1] * Y0 + PB[0, 2], PB[1, 0] * X0 + PB[1, 1] * Y0 + PB[1, 2]
    dy, dx = (map_coordinates(c, [yb, xb], order=1, mode="nearest") for c in fl)
    Pi = np.linalg.inv(P)
    def cote(img, x, y):
        dedans = ((x > 0) & (x < L - 1) & (y > 0) & (y < H - 1)).astype(np.float32)
        return np.stack([map_coordinates(img[..., c], [y, x], order=1, mode="nearest") for c in range(3)], axis=-1), gaussian_filter(dedans, 12)[..., None]
    # côté « avant » : le point visé dans l'image d'après, avancé de t fois le flux, ramené dans l'image d'avant
    xa, ya = xb + t * dx, yb + t * dy
    A, ma = cote(avant, Pi[0, 0] * xa + Pi[0, 1] * ya + Pi[0, 2], Pi[1, 0] * xa + Pi[1, 1] * ya + Pi[1, 2])
    B, mb = cote(apres, xb - (1 - t) * dx, yb - (1 - t) * dy)
    pa, pb = (1 - t) * ma + 1e-4, t * mb + 1e-4
    return (A * pa + B * pb) / (pa + pb)

flux = {c: flux_residuel(image(c - 1), image(c), matrice(sauts[c])) for c in sauts}
for k in range(k0, N + 1):
    if k in sauts:                       # images fabriquées entre k-1 et k
        avant, apres, g_fin, Ms = image(k - 1), image(k), sauts[k], a.m_saut
        Pk = matrice(g_fin)
        for j in range(1, Ms + 1):
            t = lisse(j / (Ms + 1))
            G = matrice(g_fin * t)                                   # l'image d'avant, amenée vers le cadrage d'après
            T = G @ np.linalg.inv(Pk)                                # l'image d'après, posée sur le même trajet
            n += 1; ecrire(n, fondu_recale(avant, apres, Pk, G, t, flux[k]))
    n += 1; shutil.copyfile(os.path.join(src, f"{k:04d}.png"), os.path.join(out, f"{n:04d}.png"))

# ------------------------------------------------------------------ fin : de la dernière image de la vidéo à l'image fixe
print("fin : recalage sur", a.arrivee)
M = a.m_fin
# le cadrage final vient de la mesure directe de la dernière image (la plus fiable) ; la vitesse, d'une droite sur les 6 dernières
Pf, mesures = trajectoire(arrivee, list(range(N - 5, N + 1)), degre=1)
g_fin = mesures[N]
PN = matrice(g_fin)
v = parametres(np.linalg.inv(PN) @ matrice(g_fin - (Pf(N) - Pf(N - 1))))        # mouvement d'une image à la suivante, en fin de vidéo
print("  reste à parcourir : zoom ×%.4f, décalage (%.1f, %.1f) px ; vitesse %.4f/image" % (np.exp(g_fin[0]), g_fin[2], g_fin[3], v[0]))
derniere = image(N)
for j in range(1, M + 1):
    t = j / M
    G = matrice(v * M * (t ** 3 - 2 * t * t + t) + g_fin * (3 * t * t - 2 * t ** 3))   # départ à la vitesse de la vidéo, arrivée à l'arrêt
    T = G @ np.linalg.inv(PN)                                                    # image fixe, posée sur la même trajectoire
    al = lisse(t) * couverture(T) if j < M else 1.0
    n += 1; ecrire(n, deformer(derniere, G) * (1 - al) + deformer(arrivee, T) * al)
print("images en sortie :", n)

# ------------------------------------------------------------------ durée voulue : on accélère en ne gardant qu'une partie des images
# La première et la dernière image sont toujours gardées (ce sont les images fixes) ; on avance un peu moins vite
# au début et à la fin qu'au milieu, pour garder le départ et l'arrêt en douceur.
serie = out
if a.duree:
    K = max(2, round(a.duree * 24))
    if K < n:
        serie = os.path.join(a.travail, "fin")
        shutil.rmtree(serie, ignore_errors=True); os.makedirs(serie)
        gardees = []
        for i in range(K):
            x = i / (K - 1)
            gardees.append(1 + round((n - 1) * (.5 * x + .5 * x * x * (3 - 2 * x))))
        for i, k in enumerate(gardees, start=1):
            shutil.copyfile(os.path.join(out, f"{k:04d}.png"), os.path.join(serie, f"{i:04d}.png"))
        print("durée %.2f s : %d images gardées sur %d (pas de %d à %d images)" % (K / 24, K, n, min(np.diff(gardees)), max(np.diff(gardees))))

# ------------------------------------------------------------------ encodage (H.264, lu partout ; couleurs BT.709 déclarées)
os.makedirs(a.sortie, exist_ok=True)
couleur = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
def encoder(nom, filtres, taille, crf):
    vf = ",".join(filtres + [f"scale={taille}:flags=lanczos:out_color_matrix=bt709:out_range=tv", "format=yuv420p"])
    dest = os.path.join(a.sortie, nom)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", "24", "-i", os.path.join(serie, "%04d.png"), "-an", "-vf", vf, "-r", "24",
                    "-c:v", "libx264", "-preset", "slow", "-crf", str(crf), *couleur, "-movflags", "+faststart", dest], check=True)
    print("écrit", dest, "%.1f Mo" % (os.path.getsize(dest) / 1e6))
for taille, suffixe, crf in (("1920:1080", "1080", 21), ("1280:720", "720", 22)):
    encoder(f"{a.nom}-{suffixe}.mp4", [], taille, crf)
    if a.nom_retour:
        encoder(f"{a.nom_retour}-{suffixe}.mp4", ["reverse", f"setpts=N/{24 * a.vitesse_retour}/TB"], taille, crf)
