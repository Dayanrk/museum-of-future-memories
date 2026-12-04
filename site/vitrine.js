// Les faits, présentés comme des trophées (sans changer de page).
//  - dans le hall, « Commencer la visite » ouvre le fait 1, et chaque fait de l'introduction ouvre le sien ;
//  - l'image ne change jamais (le socle vide sous un projecteur) : seuls l'hologramme et la présentation changent ;
//  - Précédent / Suivant (et les flèches du clavier) passent d'un fait à l'autre ; « Retour au hall » (ou Échap) referme ;
//  - l'adresse suit le fait (#fait-3) : on peut la partager, et le bouton Retour du navigateur ramène au hall.
// Le contenu vient de contenu/faits.json (seuls les faits validés y sont).
(() => {
  const v = document.querySelector("[data-vitrine]");
  if (!v) return;
  const $ = (s) => v.querySelector(s);
  const champs = {
    numero: $("[data-v-numero]"), salle: $("[data-v-salle]"), titre: $("[data-v-titre]"), lieu: $("[data-v-lieu]"),
    resume: $("[data-v-resume]"), inventaire: $("[data-v-inventaire]"), periode: $("[data-v-periode]"),
    holo: $("[data-v-holo]"), suite: $("[data-v-suite]"), mention: $("[data-v-mention]"),
    objet: $("[data-v-objet]"), objetImg: $("[data-v-objet-img]"),
  };
  const precedent = $("[data-v-pas='-1']");
  const suivant = $("[data-v-pas='1']");
  const titreLieu = document.querySelector("[data-lieu]");
  const mouvementReduit = window.matchMedia("(prefers-reduced-motion: reduce)");
  const calme = () => mouvementReduit.matches || document.documentElement.classList.contains("a11y-calme");
  const TOTAL = 100;

  let cible = 0;      // fait demandé pendant qu'un changement est en cours
  let declencheur = null;   // le bouton qui a ouvert la vitrine
  let faits = [], courant = 0, ouvert = false, minuteur = 0, chargement = null, tour = 0;
  const charger = () => chargement || (chargement = fetch("contenu/faits.json?v=5")
    .then((r) => r.json()).then((d) => { faits = d.faits || []; return faits; })
    .catch(() => { faits = []; return faits; }));
  const fait = (n) => faits.find((f) => f.fait === n);
  const numeroDuHash = () => { const m = location.hash.match(/^#fait-(\d+)$/); return m ? Number(m[1]) : 0; };
  const deux = (n) => String(n).padStart(2, "0");

  function remplir(f) {
    courant = f.fait;
    champs.numero.textContent = `N° ${deux(f.fait)} / ${TOTAL}`;
    // « Salle Planète, Rez-de-chaussée » : la ligne ne se coupe qu'après la virgule
    const morceaux = [f.theme && "Salle " + f.theme, f.etage].filter(Boolean);
    champs.salle.replaceChildren(...morceaux.flatMap((m, i) => [
      Object.assign(document.createElement("span"), { textContent: m + (i < morceaux.length - 1 ? "," : ""), style: "white-space: nowrap" }),
      ...(i < morceaux.length - 1 ? [" "] : []),
    ]));
    champs.titre.textContent = f.titre;
    champs.lieu.textContent = [f.lieu, f.annee].filter(Boolean).join(", ");
    champs.resume.textContent = f.resume;
    champs.inventaire.textContent = `Inv. MSF ${f.annee}.${String(f.fait).padStart(3, "0")}`;
    champs.periode.textContent = f.periode ? "Période " + f.periode : "";
    champs.holo.textContent = f.annee;
    // l'objet du fait sur le socle, s'il a son image ; sinon l'hologramme de l'année
    champs.objet.hidden = !f.image;
    v.classList.toggle("avec-objet", Boolean(f.image));
    if (f.image) { champs.objetImg.src = f.image; champs.objetImg.alt = f.image_alt || ""; }
    else champs.objetImg.removeAttribute("src");
    const suivantImage = fait(f.fait + 1);           // l'image du fait suivant se charge en avance : le changement reste instantané
    if (suivantImage && suivantImage.image) new Image().src = suivantImage.image;
    champs.mention.hidden = !f.imagine;        // les faits de 2026 à 2046 sont inventés : on le dit sur le cartel
    precedent.hidden = !fait(f.fait - 1);
    const aSuivre = Boolean(fait(f.fait + 1));
    suivant.hidden = !aSuivre;
    champs.suite.hidden = aSuivre;
    champs.suite.textContent = f.fait >= TOTAL ? "Fin de la visite : merci d'être venu du futur." : "La suite de la visite arrive bientôt.";
    titreLieu.textContent = `Fait ${f.fait} sur ${TOTAL}`;
    document.title = `Fait ${f.fait} — ${f.titre} · Musée des Souvenirs du Futur`;
    // pour le compte (vitrine-compte.js) : ce fait compte comme vu, et son bouton favori se met à jour
    document.dispatchEvent(new CustomEvent("vitrine:fait", { detail: { fait: f } }));
  }

  // rejoue les animations d'allumage (hologramme qui monte, texte qui apparaît)
  function rallumer() {
    v.classList.remove("allumee");
    void v.offsetWidth;
    v.classList.add("allumee");
  }

  async function montrer(n, { focus = true } = {}) {
    const jeton = ++tour;                       // clics rapprochés : seul le dernier compte
    await charger();
    if (jeton !== tour) return;
    const f = fait(n);
    if (!f) { if (ouvert) fermer(); return; }
    clearTimeout(minuteur);
    if (!ouvert) {
      ouvert = true;
      remplir(f);
      v.hidden = false;
      document.body.classList.add("vitrine-ouverte");
      void v.offsetWidth;
      v.classList.add("ouverte");
      rallumer();
    } else if (n !== courant) {
      // d'un fait à l'autre : changement instantané, sans fondu ni animation
      remplir(f);
    }
    if (focus) champs.titre.focus({ preventScroll: true });
  }

  function fermer({ focus = true } = {}) {
    tour++; cible = 0;
    if (!ouvert) return;
    ouvert = false;
    clearTimeout(minuteur);
    v.classList.remove("ouverte", "allumee", "change");
    document.body.classList.remove("vitrine-ouverte");
    titreLieu.textContent = "Hall d'accueil";
    document.title = "Musée des Souvenirs du Futur — 2006–2046";
    minuteur = setTimeout(() => { if (!ouvert) v.hidden = true; }, calme() ? 0 : 500);
    // le focus revient sur le bouton qui a ouvert la vitrine (un fait de l'introduction, ou « Commencer la visite »)
    if (focus) {
      const visible = (el) => el && el.isConnected && !el.closest("[hidden]");
      const c = visible(declencheur) ? declencheur : document.querySelector(".commencer[data-v-ouvrir]");
      if (visible(c)) c.focus({ preventScroll: true });
    }
  }

  /* ---------- navigation ---------- */
  function ouvrir(n) {
    history.pushState({ lieu: "hall", vitrine: true }, "", "#fait-" + n);
    montrer(n);
  }
  function pas(d) {
    const n = (cible || courant) + d;
    if (!fait(n)) return;
    history.replaceState({ lieu: "hall", vitrine: true }, "", "#fait-" + n);   // une seule entrée d'historique pour toute la visite
    cible = n;
    montrer(n).then(() => { if (cible === n) cible = 0; });
  }
  function retour() {
    if (history.state && history.state.vitrine) history.back();               // le « popstate » referme
    else { history.replaceState(null, "", "#hall"); fermer(); }
  }

  document.querySelectorAll("[data-v-ouvrir]").forEach((b) => b.addEventListener("click", () => { declencheur = b; ouvrir(Number(b.dataset.vOuvrir) || 1); }));
  precedent.addEventListener("click", () => pas(-1));
  suivant.addEventListener("click", () => pas(1));
  $("[data-v-retour]").addEventListener("click", retour);
  document.addEventListener("keydown", (e) => {
    if (!ouvert || document.querySelector("dialog[open]") || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight") { e.preventDefault(); pas(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); pas(-1); }
    else if (e.key === "Escape") { e.preventDefault(); retour(); }
  });
  window.addEventListener("popstate", () => { const n = numeroDuHash(); if (n) montrer(n); else fermer(); });

  // pour les autres scripts : reprendre la visite à un fait (fenêtre de compte), connaître le fait affiché
  window.Vitrine = {
    ouvrir(n) {
      // depuis la façade, on arrive d'abord dans le hall (sans la vidéo) : « Retour au hall » y ramène
      if (window.MuseeLieux && window.MuseeLieux.lieu !== "hall") window.MuseeLieux.arriverDansLeHall();
      declencheur = null;
      if (ouvert) pas(n - (cible || courant)); else ouvrir(n);
    },
    get fait() { return ouvert ? fait(courant) || null : null; },
  };

  // arrivée directe sur …/#fait-3 (lien partagé, rechargement)
  const n0 = numeroDuHash();
  if (n0) montrer(n0, { focus: false });
  // le contenu est léger : on le charge dès que le hall est affiché, pour que la vitrine s'ouvre sans attendre
  else if (location.hash === "#hall") charger();
  document.querySelectorAll("[data-v-ouvrir]").forEach((b) => b.addEventListener("pointerenter", charger, { once: true }));
})();
