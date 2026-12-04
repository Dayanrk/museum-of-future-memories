// Accueil : une seule page, on passe d'un lieu à l'autre par des transitions vidéo (pas de changement de page).
//  - la porte du musée (et « Entrée libre ») : sans compte, compte.js propose de se connecter ou d'entrer
//    librement, puis appelle MuseeLieux.entrer() ; connecté, on entre directement ;
//  - « visiter » joue la vidéo façade → hall d'accueil, puis affiche le hall ;
//  - « Ressortir » (ou le bouton Retour du navigateur) joue le trajet inverse.
// Sans JavaScript, les liens mènent simplement à la page de visite.
(() => {
  const ecran = document.querySelector(".ecran");
  if (!ecran) return;

  /* ------------------------------------------------------------------ les lieux */
  const LIEUX = {
    facade: { nom: "" },
    hall: { nom: "Hall d'accueil", hash: "#hall" },
  };
  // #hall, ou un fait présenté dans la vitrine (#fait-3, vitrine.js) : on est dans le hall
  const lieuDuHash = () => (/^#(hall|fait-\d+)$/.test(location.hash) ? "hall" : "facade");

  const titreLieu = document.querySelector("[data-lieu]");
  const passer = ecran.querySelector("[data-passer]");
  const videos = {};
  ecran.querySelectorAll("video[data-transition]").forEach((v) => { videos[v.dataset.transition] = v; });
  const mouvementReduit = window.matchMedia("(prefers-reduced-motion: reduce)");
  // réglage du système, ou réglage « Aucune animation » du musée (compte.js)
  const sansMouvement = { get matches() { return mouvementReduit.matches || document.documentElement.classList.contains("a11y-calme"); } };

  let lieu = "facade";
  let enCours = null;      // transition en cours : { video, finir }

  // 720p sur les petits écrans, 1080p ailleurs
  function sourceDe(video) {
    const px = Math.max(window.innerWidth, window.innerHeight * 16 / 9) * (window.devicePixelRatio || 1);
    return video.getAttribute(px > 1400 ? "data-src-1080" : "data-src-720");
  }
  function precharger(video) {
    if (!video || sansMouvement.matches || video.getAttribute("src")) return;
    video.preload = "auto";
    video.src = sourceDe(video);
    video.load();
  }

  // affiche un lieu tel quel (fin de transition, ou arrivée directe sur #hall)
  // « fondu » : passage direct d'une image à l'autre, sans vidéo par-dessus
  function montrerLieu(nom, { focus = true, suite = true, fondu = false } = {}) {
    lieu = nom;
    ecran.classList.toggle("fondu", fondu);
    ecran.dataset.scene = nom;
    ecran.dataset.fond = nom;
    titreLieu.textContent = LIEUX[nom].nom;
    document.querySelectorAll("[data-vue]").forEach((el) => { el.hidden = el.dataset.vue !== nom; });
    ecran.querySelectorAll("[data-description]").forEach((el) => { el.hidden = el.dataset.description !== nom; });
    passer.hidden = true;
    if (focus) {
      const cible = document.querySelector(`[data-vue="${nom}"]`);
      if (cible) cible.focus({ preventScroll: true });
    }
    // on prépare déjà le trajet suivant pour qu'il démarre sans attente
    if (suite) precharger(videos[nom === "hall" ? "facade" : "hall"]);
  }

  // va vers un lieu : vidéo de transition, ou simple fondu si l'utilisateur a réduit les animations
  function aller(nom) {
    if (enCours) enCours.finir();
    if (nom === lieu) return;
    const video = videos[nom];
    if (!video || sansMouvement.matches) { montrerLieu(nom, { fondu: true }); return; }

    precharger(video);
    // l'image d'arrivée doit être prête (chargée et décodée) quand la vidéo se termine
    const image = ecran.querySelector(`.plan-${nom} img`);
    if (image && image.decode) image.decode().catch(() => {});
    ecran.classList.remove("fondu");
    ecran.dataset.scene = "transition";       // l'image du lieu de départ reste affichée (data-fond) sous la vidéo
    titreLieu.textContent = "";
    document.querySelectorAll("[data-vue]").forEach((el) => { el.hidden = true; });
    passer.hidden = false;
    passer.focus({ preventScroll: true });

    let fini = false;
    const finir = () => {
      if (fini) return;
      fini = true;
      enCours = null;
      video.removeEventListener("ended", finir);
      video.removeEventListener("error", finir);
      video.removeEventListener("playing", apparaitre);
      clearTimeout(secours);
      const vue = video.classList.contains("joue");
      // vidéo visible : l'image d'arrivée se place d'un coup dessous (elle est identique à la dernière image de la vidéo),
      // puis la vidéo s'efface. Vidéo jamais apparue : fondu direct entre les deux images.
      montrerLieu(nom, { fondu: !vue });
      if (!vue) { video.pause(); return; }
      // on attend que l'image d'arrivée soit prête, mais jamais longtemps (elle a été décodée au départ du trajet)
      const pret = Promise.race([
        image && image.decode ? image.decode().catch(() => {}) : Promise.resolve(),
        new Promise((ok) => setTimeout(ok, image && !image.complete ? 1500 : 120)),
      ]);
      pret.then(() => {
        if (enCours && enCours.video === video) return;       // la même vidéo vient d'être relancée
        video.classList.remove("joue");
        setTimeout(() => { if (!video.classList.contains("joue")) { video.pause(); video.currentTime = 0; } }, 400);
      });
    };
    const apparaitre = () => video.classList.add("joue");
    // si la vidéo n'a toujours pas démarré (réseau lent, format refusé), on y va quand même
    const secours = setTimeout(() => { if (!video.classList.contains("joue")) finir(); }, 6000);

    video.addEventListener("ended", finir);
    video.addEventListener("error", finir);
    video.addEventListener("playing", apparaitre, { once: true });
    enCours = { vers: nom, video, finir };
    video.currentTime = 0;
    const lecture = video.play();
    if (lecture) lecture.catch(finir);
  }

  /* ------------------------------------------------------------------ navigation (sans changer de page) */
  function entrer(evenement) {
    if (evenement) evenement.preventDefault();
    const fenetre = document.querySelector("dialog[open]");
    if (fenetre) fenetre.close();
    if (enCours ? enCours.vers === "hall" : lieu === "hall") return;
    history.pushState({ lieu: "hall" }, "", LIEUX.hall.hash);
    aller("hall");
  }
  function sortir(evenement) {
    if (evenement) evenement.preventDefault();
    if (history.state && history.state.lieu === "hall") {
      history.back();            // le « popstate » ci-dessous joue la sortie
    } else {
      history.replaceState(null, "", location.pathname + location.search);
      aller("facade");
    }
  }
  window.addEventListener("popstate", () => aller(lieuDuHash()));

  document.querySelectorAll("[data-entrer]").forEach((lien) => lien.addEventListener("click", entrer));
  document.querySelectorAll("[data-sortir]").forEach((lien) => lien.addEventListener("click", sortir));
  passer.addEventListener("click", () => { if (enCours) enCours.finir(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && enCours) { e.preventDefault(); enCours.finir(); }
  });

  // arrivée directe sur …/#hall (lien partagé, rechargement) : on montre le hall sans transition
  montrerLieu(lieuDuHash(), { focus: false, suite: false });

  // pour les autres scripts (fenêtre de compte…) : entrer / ressortir / précharger la vidéo d'entrée
  window.MuseeLieux = {
    entrer: () => entrer(),
    sortir: () => sortir(),
    precharger: () => precharger(videos.hall),
    // arriver dans le hall sans la vidéo (reprise de la visite à un fait, vitrine.js)
    arriverDansLeHall: () => {
      if (enCours) enCours.finir();
      if (lieu === "hall") return;
      history.pushState({ lieu: "hall" }, "", LIEUX.hall.hash);
      montrerLieu("hall", { focus: false, fondu: true });
    },
    get lieu() { return lieu; },
  };

  // survoler la porte suffit à lancer le chargement de la vidéo d'entrée
  document.querySelectorAll(".porte").forEach((p) => p.addEventListener("pointerenter", () => precharger(videos.hall), { once: true }));
})();
