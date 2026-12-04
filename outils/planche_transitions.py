"""
Planche de contrôle des transitions : une ligne par transition, avec ses trois photos de maquette
(départ = fait N, milieu du chemin, arrivée = fait N+1), d'après les fiches transition-00N-00M.json.

  python3 outils/planche_transitions.py [--de 1 --a 10]

Lit site/assets/parcours/maquette/ et y écrit planche-transitions-<de>-<a>.jpg.
Signale ce qui manque (fiche ou image) au lieu de planter.
"""
import argparse, json, os
from PIL import Image, ImageDraw, ImageFont

ap = argparse.ArgumentParser()
ap.add_argument("--de", type=int, default=1)
ap.add_argument("--a", type=int, default=10)
a = ap.parse_args()
ici = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "site", "assets", "parcours", "maquette")
NUIT, CREME, GRIS, OR, ROUGE = (11, 15, 26), (245, 241, 232), (150, 156, 170), (255, 205, 130), (255, 120, 110)

def police(taille, gras=False):
    chemin = "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if gras else "/System/Library/Fonts/Supplemental/Arial.ttf"
    return ImageFont.truetype(chemin, taille) if os.path.exists(chemin) else ImageFont.load_default()

W, Hh = 640, 360                    # vignette
marge, gauche, titre, ligne = 16, 150, 84, Hh + 62
n = a.a - a.de + 1
L = gauche + 3 * W + 4 * marge
planche = Image.new("RGB", (L, titre + n * ligne + marge), NUIT)
d = ImageDraw.Draw(planche)
d.text((marge, 22), f"TRANSITIONS {a.de} → {a.a + 1} : photos de la maquette", font=police(32, True), fill=CREME)
for i, nom in enumerate(("DÉPART", "MILIEU DU CHEMIN", "ARRIVÉE")):
    d.text((gauche + marge + i * (W + marge), titre - 26), nom, font=police(17, True), fill=GRIS)

manques = []
for r, N in enumerate(range(a.de, a.a + 1)):
    M, y = N + 1, titre + r * ligne
    fiche_p = os.path.join(ici, f"transition-{N:03d}-{M:03d}.json")
    fiche = json.load(open(fiche_p, encoding="utf-8")) if os.path.exists(fiche_p) else None
    if fiche is None:
        manques.append(os.path.basename(fiche_p))
        fiche = {"depart": f"fait-{N:03d}.png", "milieu": f"milieu-{N:03d}-{M:03d}.png", "arrivee": f"fait-{M:03d}.png", "trajet": "(fiche manquante)"}
    d.text((marge, y + 8), f"{N} → {M}", font=police(34, True), fill=OR)
    for i, cle in enumerate(("depart", "milieu", "arrivee")):
        x, p = gauche + marge + i * (W + marge), os.path.join(ici, fiche[cle])
        if os.path.exists(p):
            planche.paste(Image.open(p).convert("RGB").resize((W, Hh), Image.LANCZOS), (x, y))
        else:
            manques.append(fiche[cle])
            d.rectangle((x, y, x + W - 1, y + Hh - 1), outline=ROUGE, width=2)
            d.text((x + 20, y + Hh // 2 - 10), "image manquante : " + fiche[cle], font=police(18), fill=ROUGE)
        d.text((x + 8, y + Hh - 26), fiche[cle], font=police(15), fill=CREME, stroke_width=2, stroke_fill=NUIT)
    d.text((gauche + marge, y + Hh + 10), fiche.get("trajet", ""), font=police(18), fill=CREME)

sortie = os.path.join(ici, f"planche-transitions-{a.de:03d}-{a.a:03d}.jpg")
planche.save(sortie, quality=88)
print("écrit", sortie, planche.size)
print("manques :", sorted(set(manques)) if manques else "aucun")
