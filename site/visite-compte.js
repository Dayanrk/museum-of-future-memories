// Page de visite : ce que le compte ajoute (voir compte.js).
// - étoile « favori » à côté de chaque réussite ;
// - progression (réussites vues) et reprise à la dernière salle ;
// - billet souvenir à la fin de la visite ;
// - lecture à voix haute et départ en mode texte, si ces réglages sont choisis.
// Sans compte, la visite marche pareil : les étoiles et la progression proposent de créer un compte.
(() => {
  const M = window.Musee;
  const V = window.Visite;
  if (!M || !V) return;

  const adresseAuDepart = location.hash;
  const THEMES = ["planete", "sante", "sciences", "technos"];
  const vues = [...document.querySelectorAll(".vue")];
  const sr = (texte) => Object.assign(document.createElement("span"), { className: "sr-only", textContent: texte });

  // annonces pour les lecteurs d'écran (« ajoutée à vos favoris »…)
  const annonce = Object.assign(document.createElement("p"), { className: "sr-only" });
  annonce.setAttribute("aria-live", "polite");
  document.body.append(annonce);
  const annoncer = (texte) => { annonce.textContent = ""; setTimeout(() => { annonce.textContent = texte; }, 50); };

  // ---------- les réussites de la page ----------
  function pieceDe(li) {
    const annee = li.querySelector("b").textContent.trim();
    const titre = li.querySelector("span").textContent.trim();
    const boite = li.closest(".vue, details");
    const salle = boite.matches(".vue")
      ? boite.querySelector("h2").textContent.trim()
      : boite.querySelector("summary").firstChild.textContent.split("·").pop().trim();
    return { id: M.idPiece(annee, titre), annee, titre, theme: THEMES.find((t) => boite.classList.contains(t)), salle, etage: "1er étage" };
  }

  const lignes = [...document.querySelectorAll(".vue-texte li, .mode-texte li")];
  const pieces = new Map(lignes.map((li) => { const p = pieceDe(li); li.dataset.piece = p.id; return [p.id, p]; }));
  const TOTAL_ETAGE = new Set([...document.querySelectorAll(".mode-texte li")].map((li) => li.dataset.piece)).size;
  const idsDeVue = (n) => [...vues[n].querySelectorAll(".vue-texte li")].map((li) => li.dataset.piece);

  // ---------- favoris ----------
  lignes.forEach((li) => {
    const p = pieces.get(li.dataset.piece);
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "favori";
    bouton.dataset.piece = p.id;
    bouton.setAttribute("aria-label", `Favori : ${p.titre}`);
    bouton.setAttribute("aria-pressed", "false");
    bouton.innerHTML = '<svg aria-hidden="true"><use href="#i-etoile"/></svg>';
    li.append(bouton);
  });

  document.addEventListener("click", (e) => {
    const bouton = e.target.closest(".favori");
    if (!bouton) return;
    if (!M.compte()) {
      M.ouvrir("inscription", { message: "Créez un compte (gratuit) pour garder vos pièces favorites et les retrouver sur votre billet souvenir." });
      return;
    }
    const p = pieces.get(bouton.dataset.piece);
    const ajoutee = M.basculerFavori(p);
    annoncer(ajoutee ? `« ${p.titre} » ajoutée à vos favoris.` : `« ${p.titre} » retirée de vos favoris.`);
  });

  function majEtoiles() {
    document.querySelectorAll(".favori").forEach((b) => b.setAttribute("aria-pressed", String(M.estFavori(b.dataset.piece))));
  }

  // ---------- progression ----------
  const progression = document.createElement("div");
  progression.className = "progression";
  document.querySelector(".sommaire").prepend(progression);

  const finVisite = document.createElement("div");
  finVisite.className = "fin-visite";
  finVisite.hidden = true;
  document.querySelector(".commandes").after(finVisite);

  function majProgression() {
    const c = M.compte();
    progression.textContent = "";
    finVisite.textContent = "";
    const titre = Object.assign(document.createElement("h2"), { textContent: "Votre visite" });

    if (!c) {
      const p = Object.assign(document.createElement("p"), { textContent: "Avec un compte, le musée retient où vous en êtes, vos favoris et vous offre un billet souvenir." });
      const actions = document.createElement("div");
      actions.className = "progression-actions";
      actions.innerHTML = '<a class="btn btn-or btn-petit" href="compte.html" data-cpt="inscription">Créer un compte</a>'
        + '<a class="btn btn-ligne btn-petit" href="compte.html" data-cpt="connexion">Se connecter</a>';
      progression.append(titre, p, actions);
      finVisite.innerHTML = "<p><b>Fin de la visite du 1er étage.</b> Créez un compte pour recevoir votre billet souvenir.</p>"
        + '<a class="btn btn-or" href="compte.html" data-cpt="inscription">Créer un compte</a>';
    } else {
      const vuesIci = c.visite.pieces.filter((id) => pieces.has(id)).length;
      const ligne = document.createElement("p");
      ligne.append(Object.assign(document.createElement("strong"), { textContent: vuesIci }), ` réussite${vuesIci > 1 ? "s" : ""} vue${vuesIci > 1 ? "s" : ""} sur ${TOTAL_ETAGE} à cet étage`);
      const barre = Object.assign(document.createElement("progress"), { max: TOTAL_ETAGE, value: vuesIci, textContent: `${vuesIci} sur ${TOTAL_ETAGE}` });
      barre.setAttribute("aria-label", "Réussites vues à cet étage");
      const nbFav = c.favoris.length;
      const detail = Object.assign(document.createElement("p"), {
        className: "petit",
        textContent: `${c.visite.pieces.length} sur ${M.TOTAL_MUSEE} dans tout le musée · ${nbFav} favori${nbFav > 1 ? "s" : ""}`,
      });
      progression.append(titre, ligne, barre, detail);
      finVisite.innerHTML = "<p><b>Fin de la visite du 1er étage.</b> Votre billet souvenir vous attend dans votre espace.</p>"
        + '<a class="btn btn-or" href="compte.html#billet">Voir mon billet souvenir <svg aria-hidden="true"><use href="#i-fleche"/></svg></a>';
    }

    // étapes déjà vues, dans le sommaire
    const faites = c ? c.visite.vues : [];
    document.querySelectorAll(".sommaire a[href^='#vue-']").forEach((a, k) => {
      const faite = faites.includes(k);
      a.classList.toggle("faite", faite);
      const marque = a.querySelector(".sr-only");
      if (faite && !marque) a.append(sr(" (déjà vue)"));
      if (!faite && marque) marque.remove();
    });
    majFin();
  }

  const majFin = () => { finVisite.hidden = V.index() !== V.total - 1; };

  function noter(index, titre) {
    M.noterVue(index, V.total, titre);
    M.noterPieces(idsDeVue(index));
  }

  document.addEventListener("visite:vue", (e) => {
    arreterLecture();
    noter(e.detail.index, e.detail.titre);
    majFin();
  });

  // en mode texte, une réussite compte comme vue quand sa ligne passe entièrement à l'écran
  if ("IntersectionObserver" in window) {
    let enAttente = new Set();
    let minuteur = 0;
    const observateur = new IntersectionObserver((entrees) => {
      if (!M.compte()) return;
      entrees.forEach((en) => { if (en.isIntersecting) enAttente.add(en.target.dataset.piece); });
      clearTimeout(minuteur);
      minuteur = setTimeout(() => { M.noterPieces([...enAttente]); enAttente = new Set(); }, 400);
    }, { threshold: 1 });
    document.querySelectorAll(".mode-texte li").forEach((li) => observateur.observe(li));
  }

  // ---------- lecture à voix haute (visible si le réglage est choisi) ----------
  const parle = "speechSynthesis" in window;
  let boutonEnCours = null;

  function arreterLecture() {
    if (!parle) return;
    speechSynthesis.cancel();
    if (boutonEnCours) { boutonEnCours.querySelector("span").textContent = boutonEnCours.dataset.libelle; boutonEnCours = null; }
  }

  function lire(bouton, texte) {
    const memeBouton = boutonEnCours === bouton;
    arreterLecture();
    if (memeBouton) return;
    const phrase = new SpeechSynthesisUtterance(texte);
    phrase.lang = "fr-FR";
    phrase.rate = .95;
    // RGPD : une voix installée sur l'appareil d'abord. Les voix « en ligne » (par exemple
    // « Google français » dans Chrome) font envoyer le texte lu à l'éditeur du navigateur.
    const francaises = speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().startsWith("fr"));
    const voix = francaises.find((v) => v.localService) || francaises[0];
    if (voix) phrase.voice = voix;
    phrase.onend = () => { if (boutonEnCours === bouton) arreterLecture(); };
    boutonEnCours = bouton;
    bouton.querySelector("span").textContent = "Arrêter la lecture";
    speechSynthesis.speak(phrase);
  }

  const texteListe = (boite) => [...boite.querySelectorAll("li")]
    .map((li) => `${li.querySelector("b").textContent} : ${li.querySelector("span").textContent}`).join(". ");

  function boutonEcouter(libelle, texte) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ecouter";
    b.dataset.libelle = libelle;
    b.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/></svg><span></span>';
    b.querySelector("span").textContent = libelle;
    b.addEventListener("click", () => lire(b, texte()));
    return b;
  }

  if (parle) {
    vues.forEach((v) => {
      const texte = () => {
        const intro = v.querySelector(".vue-texte p").textContent;
        const image = v.querySelector("img").alt;
        return `${v.querySelector("h2").textContent}. ${intro} Ce que l'on voit : ${image} Dans cette salle : ${texteListe(v.querySelector(".vue-texte ul"))}.`;
      };
      v.querySelector(".vue-texte > div").append(boutonEcouter("Écouter cette salle", texte));
    });
    document.querySelectorAll(".mode-texte details").forEach((d) => {
      const texte = () => `${d.querySelector("summary").firstChild.textContent.trim()}. ${texteListe(d)}.`;
      d.querySelector(".contenu").prepend(boutonEcouter("Écouter cette salle", texte));
    });
  }

  // ---------- reprise de la visite et départ en mode texte ----------
  function reprendre() {
    const c = M.compte();
    const derniere = c && c.visite.derniere;
    if (adresseAuDepart || !derniere) { noter(V.index(), vues[V.index()].querySelector("h2").textContent); return; }
    V.montrer(derniere);
    const avis = document.createElement("div");
    avis.className = "reprise";
    avis.setAttribute("role", "status");
    const p = document.createElement("p");
    p.append(`${c.prenom ? `Bon retour, ${c.prenom} ! ` : "Bon retour ! "}Vous reprenez la visite à l'étape ${derniere + 1} sur ${V.total} : `,
      Object.assign(document.createElement("b"), { textContent: vues[derniere].querySelector("h2").textContent }), ".");
    const bouton = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-ligne btn-petit", textContent: "Recommencer au début" });
    bouton.addEventListener("click", () => { V.montrer(0); avis.remove(); });
    avis.append(p, bouton);
    document.querySelector(".visite-titre").append(avis);
  }

  reprendre();
  if (!adresseAuDepart && M.reglages().modeTexte) {
    const titre = document.getElementById("titre-texte");
    titre.tabIndex = -1;
    titre.scrollIntoView({ block: "start" });
    titre.focus({ preventScroll: true });
  }

  majEtoiles();
  majProgression();
  document.addEventListener("musee:change", () => { majEtoiles(); majProgression(); });
})();
