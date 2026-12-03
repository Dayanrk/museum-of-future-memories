// Accueil : la porte du musée (et « Entrée libre ») ouvre la proposition de visite :
// créer un compte pour être informé des nouveautés du futur, ou visiter directement.
// Sans JavaScript (ou sans <dialog>), les liens mènent simplement à la visite.
(() => {
  const fenetre = document.getElementById("entree");
  if (!fenetre || typeof fenetre.showModal !== "function") return;

  const CLE = "musee-compte";
  const etapes = fenetre.querySelectorAll("[data-etape]");
  const formulaire = fenetre.querySelector(".formulaire");
  const champ = fenetre.querySelector("#entree-email");
  const erreur = fenetre.querySelector("#entree-email-erreur");
  const merciTitre = fenetre.querySelector("[data-merci-titre]");
  const merciTexte = fenetre.querySelector("[data-merci-texte]");

  // le compte est gardé dans ce navigateur (le site est statique, sans serveur)
  const lireCompte = () => {
    try { return JSON.parse(localStorage.getItem(CLE)); } catch { return null; }
  };
  const garderCompte = (compte) => {
    try { localStorage.setItem(CLE, JSON.stringify(compte)); } catch { /* navigation privée : tant pis */ }
  };

  function montrer(nom) {
    etapes.forEach((etape) => { etape.hidden = etape.dataset.etape !== nom; });
    const etape = fenetre.querySelector(`[data-etape="${nom}"]`);
    fenetre.setAttribute("aria-labelledby", etape.querySelector("h2").id);
    (etape.querySelector("input, .btn") || etape.querySelector("h2")).focus();
  }

  function remplirMerci(email, dejaInscrit) {
    merciTitre.textContent = dejaInscrit ? "Bon retour au musée !" : "C'est noté !";
    merciTexte.textContent = "";
    merciTexte.append(
      dejaInscrit ? "Votre compte existe déjà : vous serez informé des nouveautés du futur à l'adresse "
                  : "Vous serez informé des nouveautés du futur à l'adresse ",
      Object.assign(document.createElement("strong"), { textContent: email }),
      "."
    );
  }

  function effacerErreur() {
    erreur.textContent = "";
    champ.removeAttribute("aria-invalid");
  }

  function ouvrir(evenement) {
    evenement.preventDefault();
    effacerErreur();
    formulaire.reset();
    const compte = lireCompte();
    if (compte && compte.email) remplirMerci(compte.email, true);
    fenetre.showModal();
    montrer(compte && compte.email ? "merci" : "question");
  }

  document.querySelectorAll("[data-ouvrir-visite]").forEach((lien) => lien.addEventListener("click", ouvrir));
  fenetre.querySelectorAll("[data-aller]").forEach((bouton) =>
    bouton.addEventListener("click", () => { effacerErreur(); montrer(bouton.dataset.aller); }));
  fenetre.querySelector("[data-fermer]").addEventListener("click", () => fenetre.close());
  // un clic en dehors du panneau ferme la fenêtre (Échap aussi, nativement)
  fenetre.addEventListener("click", (e) => { if (e.target === fenetre) fenetre.close(); });

  champ.addEventListener("input", () => { if (champ.getAttribute("aria-invalid") && champ.checkValidity()) effacerErreur(); });

  formulaire.addEventListener("submit", (e) => {
    e.preventDefault();
    const email = champ.value.trim();
    if (!email || !champ.checkValidity()) {
      erreur.textContent = email
        ? "Cette adresse ne semble pas valide. Exemple : prenom@exemple.fr"
        : "Indiquez votre adresse e-mail pour créer votre compte.";
      champ.setAttribute("aria-invalid", "true");
      champ.focus();
      return;
    }
    garderCompte({ email, cree: new Date().toISOString() });
    remplirMerci(email, false);
    montrer("merci");
  });
})();
