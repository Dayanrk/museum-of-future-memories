// La visite par faits (vitrine.js) et le compte visiteur (compte.js) :
//  - chaque fait présenté compte comme vu, et la visite reprendra au dernier ;
//  - « Garder en favori » sous le cartel (sans compte, la fenêtre propose d'en créer un) ;
//  - dans le hall, « Commencer la visite » devient « Reprendre la visite » au dernier fait vu.
// Sans compte, la visite marche exactement pareil.
(() => {
  const M = window.Musee;
  const v = document.querySelector("[data-vitrine]");
  if (!M || !v) return;

  const bouton = v.querySelector("[data-v-favori]");
  const libelle = v.querySelector("[data-v-favori-texte]");
  const commencer = document.querySelector(".commencer[data-v-ouvrir]");
  // les thèmes de faits.json, sous la forme courte que garde le compte (et qu'affiche « Mon espace »)
  const THEMES = { "Planète": "planete", "Santé": "sante", "Sciences": "sciences", "Technologies & IA": "technos" };
  let actuel = null;   // le fait affiché dans la vitrine

  // annonces pour les lecteurs d'écran (« ajouté à vos favoris »…)
  const annonce = Object.assign(document.createElement("p"), { className: "sr-only" });
  annonce.setAttribute("aria-live", "polite");
  document.body.append(annonce);
  const annoncer = (texte) => { annonce.textContent = ""; setTimeout(() => { annonce.textContent = texte; }, 50); };

  const piece = (f) => ({
    id: M.idFait(f.fait), annee: String(f.annee), titre: f.titre,
    theme: THEMES[f.theme] || "", salle: "", etage: f.etage || "",
  });

  function noter() {
    if (!actuel || !M.compte()) return;
    if (M.compte().visite.dernierFait !== actuel.fait) M.noterFait(actuel.fait, actuel.titre);
  }

  function majFavori() {
    if (!actuel) return;
    const oui = M.estFavori(M.idFait(actuel.fait));
    bouton.setAttribute("aria-pressed", String(oui));
    libelle.textContent = oui ? "Dans vos favoris" : "Garder en favori";
  }

  function majCommencer() {
    if (!commencer) return;
    const c = M.compte();
    const n = c && c.visite.dernierFait;
    commencer.dataset.vOuvrir = String(n || 1);   // vitrine.js lit ce numéro au moment du clic
    commencer.firstChild.textContent = n ? `Reprendre la visite · fait ${n} ` : "Commencer la visite ";
  }

  document.addEventListener("vitrine:fait", (e) => {
    actuel = e.detail.fait;
    noter();
    majFavori();
  });

  bouton.addEventListener("click", () => {
    if (!actuel) return;
    if (!M.compte()) {
      M.ouvrir("inscription", { message: "Créez un compte (gratuit) pour garder vos faits favoris et les retrouver dans votre espace." });
      return;
    }
    const ajoute = M.basculerFavori(piece(actuel));
    annoncer(ajoute ? `« ${actuel.titre} » ajouté à vos favoris.` : `« ${actuel.titre} » retiré de vos favoris.`);
  });

  document.addEventListener("musee:change", () => {
    // on vient de se connecter devant un fait : il compte tout de suite
    if (window.Vitrine && window.Vitrine.fait) noter();
    majFavori();
    majCommencer();
  });
  majCommencer();
})();
