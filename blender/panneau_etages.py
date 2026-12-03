"""
Panneau « Musée » dans la barre latérale de la vue 3D (touche N) :
voir l'intérieur de chaque étage de la maquette.

- Musée complet : tout est visible.
- Rez-de-chaussée / 1er / 2e : les étages du dessus et la toiture sont masqués,
  on regarde l'étage choisi d'en haut, comme une maison de poupée.
- « Cet étage seul » : masque aussi les étages du dessous.
- Vue éclatée : les étages sont écartés verticalement (14 m entre chaque).

Les réglages valent pour la vue 3D et pour le rendu.
Si le panneau n'apparaît pas après réouverture du fichier : onglet Scripting,
choisir le texte « panneau_etages.py », puis cliquer sur ▶ (Run Script).
"""
import bpy

GROUPES = ["Etage_0_RDC_2006-2016", "Etage_1_1er_2016-2026", "Etage_2_2e_2026-2046", "Toiture_Combles"]
DZ = 14.0
NOMS = {
    "TOUT": "Musée complet",
    "E0": "Rez-de-chaussée · 2006–2016",
    "E1": "1er étage · 2016–2026",
    "E2": "2e étage · 2026–2046",
    "ECLATE": "Vue éclatée",
}


def _layer(lc, name):
    if lc.collection.name == name:
        return lc
    for ch in lc.children:
        r = _layer(ch, name)
        if r:
            return r
    return None


def appliquer(context, mode):
    scene = context.scene
    seul = getattr(scene, "musee_etage_seul", False)
    for k, name in enumerate(GROUPES):
        if mode in ("TOUT", "ECLATE"):
            show = True
        else:
            n = int(mode[1])
            show = (k == n) if seul else (k <= n)
        c = bpy.data.collections.get(name)
        if c is None:
            continue
        c.hide_render = not show
        lc = _layer(context.view_layer.layer_collection, name)
        if lc:
            lc.hide_viewport = not show
        p = bpy.data.objects.get("PIVOT_" + name)
        if p:
            p.location.z = k * DZ if mode == "ECLATE" else 0.0
    scene["musee_vue"] = mode


def _maj_seul(self, context):
    appliquer(context, self.get("musee_vue", "TOUT"))


class MUSEE_OT_vue_etage(bpy.types.Operator):
    bl_idname = "musee.vue_etage"
    bl_label = "Vue d'étage"
    bl_description = "Montrer l'intérieur d'un étage : les étages du dessus et la toiture sont masqués"
    bl_options = {"REGISTER", "UNDO"}
    mode: bpy.props.EnumProperty(items=[(k, v, "") for k, v in NOMS.items()])

    def execute(self, context):
        appliquer(context, self.mode)
        return {"FINISHED"}


class MUSEE_PT_etages(bpy.types.Panel):
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Musée"
    bl_label = "Étages du musée"

    def draw(self, context):
        sc = context.scene
        vue = sc.get("musee_vue", "TOUT")
        lay = self.layout
        lay.label(text="Voir l'intérieur d'un étage :")
        col = lay.column(align=True)
        for mode in ("TOUT", "E0", "E1", "E2"):
            col.operator("musee.vue_etage", text=NOMS[mode], depress=(vue == mode)).mode = mode
        lay.prop(sc, "musee_etage_seul")
        lay.separator()
        lay.operator("musee.vue_etage", text=NOMS["ECLATE"], depress=(vue == "ECLATE")).mode = "ECLATE"
        lay.separator()
        box = lay.box()
        box.label(text="Vue de dessus : touche 7 du pavé numérique")
        box.label(text="Le rendu suit le même réglage")


CLASSES = (MUSEE_OT_vue_etage, MUSEE_PT_etages)


def register():
    for c in CLASSES:
        old = getattr(bpy.types, c.__name__, None)
        if old is not None:
            try:
                bpy.utils.unregister_class(old)
            except Exception:
                pass
        bpy.utils.register_class(c)
    bpy.types.Scene.musee_etage_seul = bpy.props.BoolProperty(
        name="Cet étage seul", description="Masquer aussi les étages du dessous", default=False, update=_maj_seul)


register()
