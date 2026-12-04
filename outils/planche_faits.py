"""
Assemble les trois plans vus de haut (blender/rendu_plan_faits.py) en une planche légendée :
où se trouvent les 100 faits, étage par étage, dans l'ordre de la visite.

  python3 outils/planche_faits.py            (lit et écrit dans blender/apercus/v5_faits/)

Écrit plan_100_faits.png (les trois étages côte à côte) et une fiche par étage (fiche_N0/N1/N2.png).
"""
import os
from PIL import Image, ImageDraw, ImageFont

ici = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "blender", "apercus", "v5_faits")
ETAGES = [
    ("N0", "REZ-DE-CHAUSSÉE", "2006 – 2016", "FAITS 1 À 32", "Départ : hall d'accueil, puis tour par l'est. Fin : escalier d'honneur, côté ouest."),
    ("N1", "1er ÉTAGE", "2016 – 2026", "FAITS 33 À 64", "Arrivée par le palier est, même tour. Fin côté ouest, puis palier 2026 de l'escalier."),
    ("N2", "2e ÉTAGE", "2026 – 2046", "FAITS 65 À 100", "Arrivée par le palier ouest : tour dans l'autre sens. Fin côté est, puis jardin de 2046."),
]
THEMES = [("Planète", (62, 176, 99)), ("Santé", (240, 78, 78)), ("Sciences", (74, 130, 240)), ("Technologies & IA", (250, 180, 50))]
NUIT, CREME, GRIS = (11, 15, 26), (245, 241, 232), (150, 156, 170)

def police(taille, gras=False):
    for chemin in ("/System/Library/Fonts/Supplemental/Arial Bold.ttf" if gras else "/System/Library/Fonts/Supplemental/Arial.ttf",
                   "/System/Library/Fonts/Helvetica.ttc"):
        if os.path.exists(chemin):
            return ImageFont.truetype(chemin, taille)
    return ImageFont.load_default()

def panneau(code, nom, periode, faits, texte, cote):
    """Un étage : bandeau de titre + plan + phrase de parcours."""
    plan = Image.open(os.path.join(ici, f"plan_{code}.png")).convert("RGB").resize((cote, cote), Image.LANCZOS)
    u = cote / 1000
    haut, bas = int(120 * u), int(64 * u)
    im = Image.new("RGB", (cote, haut + cote + bas), NUIT)
    d = ImageDraw.Draw(im)
    d.text((int(28 * u), int(22 * u)), nom, font=police(int(40 * u), True), fill=CREME)
    d.text((int(28 * u), int(74 * u)), periode, font=police(int(26 * u)), fill=GRIS)
    f = police(int(40 * u), True)
    d.text((cote - int(28 * u) - d.textlength(faits, font=f), int(22 * u)), faits, font=f, fill=(255, 205, 130))
    im.paste(plan, (0, haut))
    d.text((int(28 * u), haut + cote + int(18 * u)), texte, font=police(int(22 * u)), fill=CREME)
    return im

def legende(largeur, u):
    h = int(96 * u)
    im = Image.new("RGB", (largeur, h), NUIT)
    d = ImageDraw.Draw(im)
    x, y, f = int(28 * u), h // 2, police(int(24 * u))
    for nom, rgb in THEMES:
        r = int(17 * u)
        d.ellipse((x, y - r, x + 2 * r, y + r), fill=rgb)
        d.text((x + 2 * r + int(10 * u), y - int(14 * u)), nom, font=f, fill=CREME)
        x += 2 * r + int(10 * u) + int(d.textlength(nom, font=f)) + int(44 * u)
    d.rectangle((x, y - int(16 * u), x + int(60 * u), y + int(16 * u)), fill=(205, 212, 222))      # même trait sombre que sur les plans
    d.line((x + int(6 * u), y, x + int(54 * u), y), fill=(8, 13, 31), width=max(2, int(4 * u)))
    d.text((x + int(72 * u), y - int(14 * u)), "parcours de la visite, dans l'ordre des numéros", font=f, fill=CREME)
    return im

# la planche : trois étages côte à côte
cote, marge = 1300, 24
u = cote / 1000
pans = [panneau(*e, cote) for e in ETAGES]
L = 3 * cote + 4 * marge
titre_h = int(110 * u)
leg = legende(L, u)
planche = Image.new("RGB", (L, titre_h + pans[0].height + leg.height + marge), NUIT)
d = ImageDraw.Draw(planche)
d.text((marge + int(28 * u), int(30 * u)), "MUSÉE DES SOUVENIRS DU FUTUR  —  OÙ SONT LES 100 FAITS (vue de haut, nord en haut)", font=police(int(38 * u), True), fill=CREME)
for i, p in enumerate(pans):
    planche.paste(p, (marge + i * (cote + marge), titre_h))
planche.paste(leg, (0, titre_h + pans[0].height))
planche.save(os.path.join(ici, "plan_100_faits.png"), optimize=True)
print("écrit plan_100_faits.png", planche.size)

# une fiche par étage, plus grande
for e in ETAGES:
    p = panneau(*e, 2000)
    lg = legende(2000, 2.0 * .8)
    fiche = Image.new("RGB", (2000, p.height + lg.height), NUIT)
    fiche.paste(p, (0, 0)); fiche.paste(lg, (0, p.height))
    fiche.save(os.path.join(ici, f"fiche_{e[0]}.png"), optimize=True)
    print("écrit", f"fiche_{e[0]}.png", fiche.size)
