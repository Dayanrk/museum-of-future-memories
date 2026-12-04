"""
Ajoute ou remplace des faits validés dans contenu/faits.json.

  python3 outils/noter_faits.py '[{"fait": 4, "theme": "Santé", "annee": 2013, "titre": "…", "resume": "…"}]'

L'étage et la période sont déduits du numéro (1–32 rez-de-chaussée, 33–64 1er étage, 65–100 2e étage).
"""
import json, os, sys
p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "site", "contenu", "faits.json")
d = json.load(open(p, encoding="utf-8"))
nouveaux = json.loads(sys.argv[1])
for f in nouveaux:
    n = f["fait"]
    f["etage"], f["periode"] = (("Rez-de-chaussée", "2006–2016") if n <= 32 else ("1er étage", "2016–2026") if n <= 64 else ("2e étage", "2026–2046"))
    f.setdefault("statut", "validé")
ordre = ("fait", "etage", "periode", "theme", "lieu", "annee", "titre", "resume", "imagine", "image", "image_alt", "statut")
nouveaux = [{k: f[k] for k in ordre if k in f} for f in nouveaux]
d["faits"] = sorted([f for f in d["faits"] if f["fait"] not in {x["fait"] for x in nouveaux}] + nouveaux, key=lambda f: f["fait"])
json.dump(d, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print(len(d["faits"]), "faits validés :", ", ".join(f'{f["fait"]} {f["titre"]} ({f["annee"]})' for f in d["faits"]))
