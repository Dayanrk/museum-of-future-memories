// « Mon espace » : progression, réglages, favoris, billet souvenir et gestion du compte.
(() => {
  const M = window.Musee;
  if (!M) return;

  const $ = (sel) => document.querySelector(sel);
  const el = (balise, props = {}, ...enfants) => {
    const n = Object.assign(document.createElement(balise), props);
    n.append(...enfants);
    return n;
  };
  const NOMS_THEMES = { planete: "Planète", sante: "Santé", sciences: "Sciences", technos: "Technologies & IA" };
  // les 100 faits de la visite (accueil, #fait-N), étage par étage
  const ETAGES = [["Rez-de-chaussée", 1, 32], ["1er étage", 33, 64], ["2e étage", 65, 100]];
  const faitsVus = (c) => new Set(c.visite.pieces.filter((id) => /^fait-\d+$/.test(id)).map((id) => Number(id.slice(5))));
  const dateLongue = (iso) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;

  function maVisite(c) {
    const v = c.visite;
    const boite = $("[data-ma-visite]");
    boite.textContent = "";
    const vus = faitsVus(c);
    const ligne = el("p", { className: "chiffre" }, el("strong", { textContent: vus.size }), ` / ${M.TOTAL_MUSEE} faits vus dans le musée`);
    const barre = el("progress", { max: M.TOTAL_MUSEE, value: vus.size, textContent: `${vus.size} sur ${M.TOTAL_MUSEE}` });
    barre.setAttribute("aria-label", "Faits vus dans le musée");
    const etage = el("p", {
      className: "aide-bloc",
      textContent: ETAGES.map(([nom, de, a]) => `${nom} : ${[...vus].filter((n) => n >= de && n <= a).length} sur ${a - de + 1}`).join(" · "),
    });
    const n = v.dernierFait;
    const bouton = el("a", { className: "btn btn-or btn-petit", href: n ? `index.html#fait-${n}` : "index.html#hall" },
      n ? "Reprendre la visite " : "Commencer la visite ");
    bouton.insertAdjacentHTML("beforeend", '<svg aria-hidden="true"><use href="#i-fleche"/></svg>');
    const ou = n
      ? el("p", {}, "Dernier fait vu : ", el("b", { textContent: `n° ${n} sur ${M.TOTAL_MUSEE}${v.dernierFaitTitre ? ` · ${v.dernierFaitTitre}` : ""}` }), ".")
      : el("p", { textContent: "Vous n'avez pas encore commencé la visite." });
    boite.append(ligne, barre, etage, ou, el("div", { className: "actions-espace" }, bouton));
  }

  function mesReglages() {
    const r = M.reglages();
    const liste = $("[data-mes-reglages]");
    liste.textContent = "";
    const taille = M.TAILLES.find(([v]) => v === r.texte)[1];
    liste.append(el("li", {}, "Taille du texte : ", el("b", { textContent: taille.toLowerCase() })));
    const actifs = M.REGLAGES.filter((x) => r[x.id]);
    actifs.forEach((x) => liste.append(el("li", { textContent: x.titre })));
    if (!actifs.length) liste.append(el("li", { className: "vide", textContent: "Aucune autre option activée." }));
  }

  function mesFavoris(c) {
    const boite = $("[data-mes-favoris]");
    boite.textContent = "";
    if (!c.favoris.length) {
      boite.append(el("p", { className: "aide-bloc", textContent: "Aucun favori pour l'instant. Pendant la visite, touchez « Garder en favori » sous un fait pour le retrouver ici." }));
      return;
    }
    const liste = el("ul", { className: "favoris" });
    [...c.favoris].sort((a, b) => a.annee - b.annee).forEach((f) => {
      const retirer = el("button", { type: "button", className: "favori", ariaPressed: "true" });
      retirer.setAttribute("aria-pressed", "true");
      retirer.setAttribute("aria-label", `Retirer « ${f.titre} » de mes favoris`);
      retirer.innerHTML = '<svg aria-hidden="true"><use href="#i-etoile"/></svg>';
      retirer.addEventListener("click", () => {
        M.basculerFavori(f);
        const suivant = document.querySelector("[data-mes-favoris] .favori") || $("#t-favoris");
        if (suivant.id === "t-favoris") suivant.tabIndex = -1;
        suivant.focus();
      });
      // un fait de la visite : son titre ramène à sa vitrine
      const m = /^fait-(\d+)$/.exec(f.id);
      const titre = m ? el("a", { href: `index.html#fait-${m[1]}`, textContent: f.titre }) : f.titre;
      liste.append(el("li", { className: f.theme || "" },
        el("b", { textContent: f.annee }),
        el("span", {}, titre, el("small", { textContent: [NOMS_THEMES[f.theme], f.salle, f.etage].filter(Boolean).join(" · ") })),
        retirer));
    });
    boite.append(liste);
  }

  function billet(c) {
    const boite = $("[data-billet]");
    boite.textContent = "";
    const v = c.visite;
    const coeur = c.favoris[0];
    const ticket = el("article", { className: "billet", ariaLabel: "Billet souvenir" });
    ticket.setAttribute("aria-label", "Billet souvenir");
    const gauche = el("div", { className: "billet-corps" },
      el("p", { className: "billet-musee", textContent: "Musée des Souvenirs du Futur" }),
      el("p", { className: "billet-titre", textContent: "Billet souvenir" }),
      el("dl", {},
        el("div", {}, el("dt", { textContent: "Visiteur" }), el("dd", { textContent: c.prenom || "Voyageur du temps" })),
        el("div", {}, el("dt", { textContent: "Première visite" }), el("dd", { textContent: dateLongue(v.debut || c.cree) })),
        el("div", {}, el("dt", { textContent: "Faits vus" }), el("dd", { textContent: `${M.nbFaitsVus(c)} sur ${M.TOTAL_MUSEE}` })),
        el("div", {}, el("dt", { textContent: "Coup de cœur" }), el("dd", { textContent: coeur ? `${coeur.annee} · ${coeur.titre}` : "À choisir pendant la visite" }))),
      el("p", { className: "billet-devise", textContent: "« J'ai vu les quarante ans qui ont changé l'Humanité, de 2006 à 2046. »" }));
    const droite = el("div", { className: "billet-talon" },
      el("p", { textContent: "Entrée libre" }),
      el("p", { className: "billet-numero", textContent: `N° ${M.numeroBillet()}` }),
      el("p", { textContent: "2006 → 2046" }));
    ticket.append(gauche, droite);
    boite.append(ticket);
  }

  function infos(c) {
    const dl = $("[data-infos]");
    dl.textContent = "";
    const ligne = (t, d) => dl.append(el("div", {}, el("dt", { textContent: t }), el("dd", { textContent: d })));
    if (c.prenom) ligne("Prénom", c.prenom);
    ligne("Adresse e-mail", c.email);
    ligne("Compte créé le", dateLongue(c.cree));
    // RGPD, limitation de la conservation : la date est annoncée, et la purge est faite par le code
    if (c.suppressionAuto) ligne("Suppression automatique", `le ${dateLongue(c.suppressionAuto)}, si vous ne revenez pas d'ici là`);
    $("[data-ou-stocke]").textContent = M.mode() === "serveur"
      ? "Votre compte est enregistré sur le serveur du musée : vous le retrouvez sur tous vos appareils. Nous ne gardons que vos réglages, jamais vos réponses au questionnaire. Votre mot de passe n'est jamais enregistré en clair."
      : "Pour cette démonstration, votre compte est enregistré dans ce navigateur uniquement : il n'est envoyé à aucun serveur. Nous ne gardons que vos réglages, jamais vos réponses au questionnaire.";
  }

  // message sous les boutons du compte (erreur de suppression, de téléchargement…)
  function statut(texte) {
    const p = $("[data-statut-compte]");
    p.textContent = texte;
    p.hidden = !texte;
  }

  function afficher() {
    const c = M.compte();
    $("[data-invite]").hidden = !!c;
    $("[data-connecte]").hidden = !c;
    $("[data-espace-titre]").textContent = c ? (c.prenom ? `Bonjour, ${c.prenom}` : "Mon espace") : "Mon espace";
    $("[data-espace-intro]").textContent = c
      ? `Un espace rien qu'à vous : ${pluriel(M.nbFaitsVus(c), "fait")} vu${M.nbFaitsVus(c) > 1 ? "s" : ""}, ${pluriel(c.favoris.length, "favori")}.`
      : "Votre compte est facultatif : la visite reste libre et gratuite.";
    document.title = `${c ? "Mon espace" : "Se connecter"} — Musée des Souvenirs du Futur`;
    if (!c) return;
    maVisite(c);
    mesReglages();
    mesFavoris(c);
    billet(c);
    infos(c);
  }

  $("[data-questionnaire]").addEventListener("click", () => M.ouvrir("besoins", { refaire: true }));
  $("[data-imprimer]").addEventListener("click", () => window.print());
  $("[data-deconnexion]").addEventListener("click", () => { statut(""); M.deconnecter(); $("[data-espace-titre]").focus(); });
  $("[data-exporter]").addEventListener("click", async () => {
    statut("");
    try { await M.exporter(); }
    catch (err) { statut(err.message); }
  });
  $("[data-suppression]").addEventListener("click", async (e) => {
    const ou = M.mode() === "serveur" ? "du musée" : "de ce navigateur";
    if (!window.confirm(`Supprimer votre compte ? Vos réglages, votre progression et vos favoris seront effacés ${ou}. Cette action est définitive.`)) return;
    const bouton = e.currentTarget;
    bouton.disabled = true;
    statut("");
    try {
      await M.supprimerCompte();
      $("[data-espace-titre]").focus();
    } catch (err) {
      statut(`Le compte n'a pas été supprimé : ${err.message}`);
    } finally {
      bouton.disabled = false;
    }
  });
  $("[data-espace-titre]").tabIndex = -1;

  document.addEventListener("musee:change", afficher);
  afficher();
})();
