// Musée des Souvenirs du Futur — compte visiteur (facultatif), réglages d'accessibilité,
// progression de la visite et pièces favorites.
//
// La visite reste libre : sans compte, tout fonctionne et les réglages d'accessibilité
// s'appliquent quand même (jusqu'à la fermeture de l'onglet). Le compte sert à s'en souvenir.
//
// Où est gardé le compte ? C'est choisi tout seul, au chargement de la page :
//  - « serveur » : le site est servi par serveur/ (Node, voir serveur/README.md). Le compte
//    est dans la base du musée et suit le visiteur d'un appareil à l'autre. Une copie reste
//    dans ce navigateur : l'affichage est immédiat et les onglets ouverts restent d'accord.
//    Chaque changement s'applique d'abord à la copie, puis part au serveur, dans l'ordre ;
//    si le serveur le refuse, on reprend son état, qui fait foi.
//  - « local » : site statique sans serveur (python -m http.server, hébergement statique).
//    Le compte reste dans ce navigateur (localStorage, mots de passe hachés avec PBKDF2).
// Les pages passent toutes par l'objet window.Musee et n'ont pas à savoir lequel est utilisé.
//
// Chargé dans <head> sans « defer » : les réglages sont appliqués avant l'affichage de la
// page (pas de flash en petit texte ou en couleurs normales).
//
// RGPD et traceurs (art. 82 de la loi Informatique et Libertés) : un visiteur sans compte
// ne laisse rien dans son navigateur. Seuls sont écrits, et seulement quand il les demande :
//  - sessionStorage « musee:reglages-invite » : réglages d'accessibilité choisis sans compte
//    (préférence d'affichage, effacée à la fermeture de l'onglet) ;
//  - localStorage « musee:compte » (mode serveur) : copie du compte connecté, effacée à la
//    déconnexion ; le cookie de session « musee_session » est posé par le serveur ;
//  - localStorage « musee:comptes » et « musee:session » (mode local) : les comptes créés
//    dans ce navigateur et celui qui est connecté.
// Tous sont strictement nécessaires au service demandé : aucun consentement à recueillir,
// donc aucun bandeau. La liste est tenue à jour dans confidentialite.html#cookies.
(() => {
  "use strict";

  // le JavaScript fonctionne : les pages peuvent afficher ce qui en dépend (styles.css, « .js »)
  document.documentElement.classList.add("js");

  const TOTAL_MUSEE = 100;
  const API = "/api";
  const CLE_COPIE = "musee:compte";       // mode serveur : copie du compte connecté
  const CLE_COMPTES = "musee:comptes";    // mode local : les comptes de ce navigateur
  const CLE_SESSION = "musee:session";    // mode local : adresse du compte connecté
  const CLE_INVITE = "musee:reglages-invite";
  // RGPD, limitation de la conservation : un compte sans visite pendant 2 ans est supprimé
  // (même durée que le serveur, MUSEE_INACTIVITE_JOURS)
  const INACTIVITE_JOURS = 730;
  const UN_JOUR = 24 * 60 * 60 * 1000;

  // ---------- réglages d'accessibilité ----------
  const DEFAUT = { texte: "normal", contraste: false, calme: false, lisible: false, focus: false, voix: false, modeTexte: false };

  const REGLAGES = [
    { id: "contraste", titre: "Contraste renforcé", detail: "Texte blanc sur fond noir uni, traits plus marqués." },
    { id: "calme", titre: "Aucune animation", detail: "Coupe les effets de mouvement, les hologrammes qui scintillent et les vidéos de transition." },
    { id: "lisible", titre: "Texte plus facile à lire", detail: "Police très lisible (Atkinson Hyperlegible), lettres et lignes plus espacées." },
    { id: "focus", titre: "Repère de position très visible", detail: "Un épais cadre jaune autour de l'élément actif quand on navigue au clavier." },
    { id: "voix", titre: "Lecture à voix haute", detail: "Un bouton « Écouter » sur chaque salle de la visite." },
    { id: "modeTexte", titre: "Commencer la visite en mode texte", detail: "La liste complète des réussites, salle par salle, sans photos." },
  ];
  const TAILLES = [["normal", "Normale"], ["grand", "Grande"], ["tres-grand", "Très grande"]];

  // Questionnaire facultatif : on demande ce dont la personne a besoin, pas son handicap.
  // Seuls les réglages qui en découlent sont enregistrés, jamais les réponses
  // (ce seraient des données de santé, protégées par le RGPD).
  const BESOINS = [
    { id: "vue", titre: "Je ne vois pas ou je vois mal", detail: "Texte plus grand, contraste renforcé, lecture à voix haute, visite en mode texte.",
      reglages: { texte: "grand", contraste: true, voix: true, modeTexte: true, focus: true } },
    { id: "audition", titre: "Je n'entends pas ou j'entends mal", detail: "Le musée n'utilise aucun son : tout est écrit. Rien à changer, bonne visite !",
      reglages: {} },
    { id: "mouvement", titre: "Les mouvements à l'écran me gênent", detail: "Mal des transports, vertiges, épilepsie : plus aucune animation ni scintillement.",
      reglages: { calme: true } },
    { id: "lecture", titre: "Lire me demande des efforts", detail: "Dyslexie, fatigue, français en apprentissage : police plus lisible, texte plus grand, lecture à voix haute.",
      reglages: { lisible: true, texte: "grand", voix: true } },
    { id: "clavier", titre: "Je navigue au clavier ou avec un contacteur", detail: "Repère de position très visible.",
      reglages: { focus: true } },
  ];
  const ORDRE_TAILLE = { normal: 0, grand: 1, "tres-grand": 2 };

  // ---------- stockage dans le navigateur ----------
  const zone = (nom) => { try { const z = window[nom]; z.length; return z; } catch { return null; } };
  const LOCAL = zone("localStorage");
  const ONGLET = zone("sessionStorage");
  const lireJSON = (z, cle) => { try { return JSON.parse(z.getItem(cle)); } catch { return null; } };
  const ecrireJSON = (z, cle, valeur) => { try { z.setItem(cle, JSON.stringify(valeur)); return true; } catch { return false; } };
  const lireTexte = (z, cle) => { try { return z.getItem(cle); } catch { return null; } };
  const ecrireTexte = (z, cle, valeur) => { try { z.setItem(cle, valeur); } catch { /* navigation privée : tant pis */ } };
  const effacer = (z, cle) => { try { z.removeItem(cle); } catch { /* rien à effacer */ } };
  const maintenant = () => new Date().toISOString();

  class ErreurCompte extends Error {
    constructor(champ, message, statut = null) { super(message); this.champ = champ; this.statut = statut; }
  }

  // ---------- serveur ou navigateur ----------
  // Le mode n'est jamais écrit dans le navigateur : en attendant la réponse du serveur, on
  // part de ce qu'on trouve (une copie de compte = mode serveur). Les anciennes versions
  // écrivaient « musee:mode » pour tous les visiteurs : on l'efface.
  effacer(LOCAL, "musee:mode");
  let copie = lireJSON(LOCAL, CLE_COPIE);   // gardée aussi en mémoire (navigation privée)
  let mode = copie ? "serveur" : "local";

  function poserCopie(c) {
    copie = c || null;
    if (copie) ecrireJSON(LOCAL, CLE_COPIE, copie); else effacer(LOCAL, CLE_COPIE);
  }

  function changerMode(nouveau) {
    mode = nouveau;
    if (mode === "local") { poserCopie(null); entretenirComptesLocaux(); }
  }

  // Mode local : les comptes sans visite depuis 2 ans sont effacés de ce navigateur, et le
  // compte connecté note sa visite (au plus une fois par jour).
  function entretenirComptesLocaux() {
    const tous = lireJSON(LOCAL, CLE_COMPTES);
    if (!tous) return;
    const limite = Date.now() - INACTIVITE_JOURS * UN_JOUR;
    const connecte = emailSession();
    let change = false;
    for (const [email, c] of Object.entries(tous)) {
      if (email === connecte) {
        if (!c.actif || Date.parse(c.actif) < Date.now() - UN_JOUR) { c.actif = maintenant(); change = true; }
      } else if (Date.parse(c.actif || c.maj || c.cree) < limite) {
        delete tous[email];
        change = true;
      }
    }
    if (change) ecrireJSON(LOCAL, CLE_COMPTES, tous);
  }

  const tousLesComptes = () => lireJSON(LOCAL, CLE_COMPTES) || {};
  const emailSession = () => lireTexte(LOCAL, CLE_SESSION);

  function compteBrut() {
    if (mode === "serveur") return copie;
    const e = emailSession();
    return e ? tousLesComptes()[e] || null : null;
  }

  function compte() {
    const c = compteBrut();
    if (!c) return null;
    const { sel, hash, ...visible } = c;
    if (mode === "serveur") return structuredClone(visible);   // les pages ne peuvent pas abîmer la copie
    // date de suppression automatique (le serveur la donne lui-même)
    visible.suppressionAuto = new Date(Date.parse(c.actif || c.maj || c.cree) + INACTIVITE_JOURS * UN_JOUR).toISOString();
    return visible;
  }

  // ---------- dialogue avec le serveur ----------
  const HORS_LIGNE = "Le musée ne répond pas. Vérifiez votre connexion à Internet, puis réessayez.";

  async function api(methode, chemin, corps) {
    const options = { method: methode, credentials: "same-origin", headers: { Accept: "application/json" } };
    if (corps !== undefined) { options.headers["Content-Type"] = "application/json"; options.body = JSON.stringify(corps); }
    let r;
    try { r = await fetch(API + chemin, options); } catch { throw new ErreurCompte(null, HORS_LIGNE, 0); }
    const json = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) {
      const e = (json && json.erreur) || {};
      throw new ErreurCompte(e.champ || null, e.message || "Le musée n'a pas pu enregistrer ce changement. Réessayez.", r.status);
    }
    return json;
  }

  // Les changements partent un par un, dans l'ordre où le visiteur les a faits.
  let file = Promise.resolve();
  let ecritures = 0;   // changements faits ici depuis le chargement de la page

  function envoyer(methode, chemin, corps) {
    file = file.then(() => api(methode, chemin, corps)).catch(resynchroniser);
    return file;
  }

  // Reprend le compte tel que le serveur le connaît, après les changements déjà en file.
  // Si d'autres changements sont faits ici pendant la requête, la réponse est déjà dépassée :
  // on ne l'applique pas et on recommence après eux (la copie ne perd jamais un changement).
  function rafraichir() {
    file = file.then(async () => {
      const avant = ecritures;
      try {
        const c = await api("GET", "/moi");
        if (ecritures !== avant) { rafraichir(); return; }
        poserCopie(c);
      } catch (e) {
        if (e.statut !== 401) return;
        poserCopie(null);
      }
      signaler();
    });
    return file;
  }

  // Un changement n'est pas passé : on reprend l'état du serveur, qui fait foi.
  function resynchroniser(err) {
    if (err.statut === 0) return;   // hors ligne : la copie sera remplacée au prochain chargement
    console.warn("[musée]", err.message);
    if (err.statut === 401) { poserCopie(null); signaler(); return; }   // session expirée ou fermée ailleurs
    rafraichir();
  }

  // Change le compte connecté : tout de suite ici, puis sur le serveur (en mode serveur).
  // `requete` : [méthode, chemin, corps], ou une fonction qui la renvoie après le changement.
  function modifier(changement, requete) {
    if (mode === "serveur") {
      if (!copie) return null;
      const c = structuredClone(copie);
      changement(c);
      c.maj = maintenant();
      poserCopie(c);
      signaler();
      const r = typeof requete === "function" ? requete() : requete;
      if (r) { ecritures++; envoyer(...r); }
      return c;
    }
    const tous = tousLesComptes();
    const c = tous[emailSession()];
    if (!c) return null;
    changement(c);
    c.maj = maintenant();
    ecrireJSON(LOCAL, CLE_COMPTES, tous);
    signaler();
    return c;
  }

  // ---------- appliquer les réglages à la page ----------
  function reglages() {
    const c = compteBrut();
    return { ...DEFAUT, ...(c ? c.reglages : lireJSON(ONGLET, CLE_INVITE)) };
  }

  function appliquer(r) {
    const h = document.documentElement;
    h.classList.toggle("a11y-texte-grand", r.texte === "grand");
    h.classList.toggle("a11y-texte-tres-grand", r.texte === "tres-grand");
    // « lisible » : la police Atkinson Hyperlegible est hébergée avec le site (assets/polices/),
    // le navigateur ne la télécharge que quand ce réglage est activé
    ["contraste", "calme", "lisible", "focus", "voix"].forEach((k) => h.classList.toggle(`a11y-${k}`, !!r[k]));
  }

  function changerReglages(changement) {
    const r = { ...reglages(), ...changement };
    if (!modifier((c) => { c.reglages = r; }, ["PATCH", "/moi/reglages", r])) { ecrireJSON(ONGLET, CLE_INVITE, r); signaler(); }
    return r;
  }

  function signaler() {
    appliquer(reglages());
    document.dispatchEvent(new CustomEvent("musee:change"));
  }

  appliquer(reglages());

  // un autre onglet s'est connecté, déconnecté ou a changé un réglage
  window.addEventListener("storage", (e) => {
    if (e.key !== null && !e.key.startsWith("musee:")) return;
    if (e.key === null || e.key === CLE_COPIE) {
      copie = lireJSON(LOCAL, CLE_COPIE);
      if (copie) mode = "serveur";
    }
    signaler();
  });

  // Au chargement : le site est-il servi par serveur/ ? Si oui, on prend le compte à jour.
  // (Un serveur statique répond 404 sans l'en-tête X-Musee-Api : on reste en mode local.)
  // /api/session répond 200 même sans compte : pas d'erreur 401 dans la console à chaque page.
  const pret = (async () => {
    if (!window.fetch || !/^https?:$/.test(location.protocol)) { changerMode("local"); return; }
    const avant = ecritures;
    try {
      const r = await fetch(`${API}/session`, { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (r.headers.get("X-Musee-Api") !== "1") changerMode("local");
      else {
        changerMode("serveur");
        if (r.ok) {
          const { compte: c } = await r.json();
          // la page a déjà noté quelque chose (pièces vues…) pendant la requête : réponse dépassée
          if (!c || ecritures === avant) poserCopie(c); else rafraichir();
        }
      }
    } catch { /* hors ligne : on garde ce qu'on savait */ }
    signaler();
  })();

  // ---------- mots de passe (mode local seulement : en mode serveur, c'est le serveur qui hache) ----------
  const octetsEnHex = (octets) => [...new Uint8Array(octets)].map((o) => o.toString(16).padStart(2, "0")).join("");
  const hexEnOctets = (hex) => Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));

  async function hacher(motDePasse, selHex) {
    if (!window.crypto || !crypto.subtle) throw new ErreurCompte(null, "Ce navigateur ne permet pas de créer de compte sur cette adresse (connexion non sécurisée).");
    const sel = selHex ? hexEnOctets(selHex) : crypto.getRandomValues(new Uint8Array(16));
    const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(motDePasse), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: sel, iterations: 150000, hash: "SHA-256" }, cle, 256);
    return { sel: octetsEnHex(sel), hash: octetsEnHex(bits) };
  }

  // ---------- inscription, connexion ----------
  const normaliser = (email) => email.trim().toLowerCase();

  function ouvrirSession(email) {
    try { LOCAL.setItem(CLE_SESSION, email); } catch { throw new ErreurCompte(null, "Ce navigateur bloque l'enregistrement (navigation privée ?)."); }
    effacer(ONGLET, CLE_INVITE);
    entretenirComptesLocaux();   // la visite repousse la suppression automatique
    signaler();
  }

  function ouvrirSessionServeur(c) {
    poserCopie(c);
    effacer(ONGLET, CLE_INVITE);
    signaler();
  }

  async function inscrire({ prenom = "", email, motDePasse }) {
    await pret;
    email = normaliser(email);
    prenom = prenom.trim().slice(0, 40);
    if (mode === "serveur") {
      // les réglages choisis avant l'inscription sont gardés
      ouvrirSessionServeur(await api("POST", "/comptes", { prenom, email, motDePasse, reglages: reglages() }));
      return;
    }
    if (!LOCAL) throw new ErreurCompte(null, "Ce navigateur bloque l'enregistrement (navigation privée ?). Vous pouvez visiter sans compte.");
    if (tousLesComptes()[email]) throw new ErreurCompte("email", "Un compte existe déjà avec cette adresse. Connectez-vous plutôt.");
    const { sel, hash } = await hacher(motDePasse);
    const tous = tousLesComptes();
    tous[email] = {
      email, prenom, sel, hash, cree: maintenant(), maj: maintenant(), actif: maintenant(),
      reglages: reglages(),
      visite: { debut: null, derniere: null, vues: [], pieces: [], dernierFait: null, dernierFaitTitre: null },
      favoris: [],
    };
    if (!ecrireJSON(LOCAL, CLE_COMPTES, tous)) throw new ErreurCompte(null, "Impossible d'enregistrer le compte dans ce navigateur (navigation privée ?).");
    ouvrirSession(email);
  }

  async function connecter(email, motDePasse) {
    await pret;
    if (mode === "serveur") {
      ouvrirSessionServeur(await api("POST", "/sessions", { email: normaliser(email), motDePasse }));
      return;
    }
    const c = tousLesComptes()[normaliser(email)];
    const essai = c ? await hacher(motDePasse, c.sel) : null;
    if (!c || essai.hash !== c.hash) throw new ErreurCompte("motDePasse", "Adresse e-mail ou mot de passe incorrect.");
    ouvrirSession(c.email);
  }

  function deconnecter() {
    if (mode === "serveur") {
      poserCopie(null);
      signaler();
      return envoyer("DELETE", "/sessions/courante");   // après les derniers changements en attente
    }
    effacer(LOCAL, CLE_SESSION);
    signaler();
    return Promise.resolve();
  }

  // Définitive : en mode serveur, on attend la réponse avant de dire que c'est fait.
  async function supprimerCompte() {
    if (mode === "serveur") {
      await file;
      await api("DELETE", "/moi");
      poserCopie(null);
      signaler();
      return;
    }
    const tous = tousLesComptes();
    delete tous[emailSession()];
    ecrireJSON(LOCAL, CLE_COMPTES, tous);
    deconnecter();
  }

  async function changerMotDePasse(actuel, nouveau) {
    if (mode === "serveur") { await api("PUT", "/moi/mot-de-passe", { actuel, nouveau }); return; }
    const c = compteBrut();
    if (!c) throw new ErreurCompte(null, "Vous n'êtes plus connecté.");
    if ((await hacher(actuel, c.sel)).hash !== c.hash) throw new ErreurCompte("actuel", "Mot de passe actuel incorrect.");
    const { sel, hash } = await hacher(nouveau);
    modifier((x) => { x.sel = sel; x.hash = hash; });
  }

  // RGPD, droit de rectification : corriger son prénom ou son adresse e-mail.
  // Changer d'adresse demande le mot de passe (sinon, une session oubliée ouverte suffirait
  // à s'approprier le compte).
  async function changerInfos({ prenom = "", email, motDePasse = "" }) {
    await pret;
    prenom = prenom.trim().slice(0, 40);
    email = normaliser(email);
    const c = compteBrut();
    if (!c) throw new ErreurCompte(null, "Vous n'êtes plus connecté.");
    const nouvelleAdresse = email !== c.email;
    if (nouvelleAdresse && !motDePasse) throw new ErreurCompte("motDePasse", "Indiquez votre mot de passe pour changer d'adresse.");
    if (mode === "serveur") {
      await file;
      poserCopie(await api("PATCH", "/moi", { prenom, ...(nouvelleAdresse ? { email, motDePasse } : {}) }));
      signaler();
      return;
    }
    if (!nouvelleAdresse) { modifier((x) => { x.prenom = prenom; }); return; }
    if ((await hacher(motDePasse, c.sel)).hash !== c.hash) throw new ErreurCompte("motDePasse", "Mot de passe incorrect.");
    const tous = tousLesComptes();
    if (tous[email]) throw new ErreurCompte("email", "Un autre compte utilise déjà cette adresse.");
    tous[email] = { ...tous[c.email], email, prenom, maj: maintenant() };
    delete tous[c.email];
    if (!ecrireJSON(LOCAL, CLE_COMPTES, tous)) throw new ErreurCompte(null, "Impossible d'enregistrer dans ce navigateur.");
    ecrireTexte(LOCAL, CLE_SESSION, email);
    signaler();
  }

  // Ce que le musée a écrit dans ce navigateur, en ce moment (confidentialite.html#cookies).
  function stockage() {
    const liste = [];
    for (const [z, nom] of [[LOCAL, "localStorage"], [ONGLET, "sessionStorage"]]) {
      if (!z) continue;
      try { Object.keys(z).filter((cle) => cle.startsWith("musee:")).sort().forEach((cle) => liste.push({ zone: nom, cle })); }
      catch { /* stockage inaccessible */ }
    }
    return liste;
  }

  // Efface tout ce que le musée a écrit dans ce navigateur (et ferme la session, ce qui
  // efface le cookie). En mode local, les comptes de ce navigateur disparaissent avec.
  async function effacerNavigateur() {
    if (mode === "serveur" && copie) await deconnecter();
    for (const { zone: nom, cle } of stockage()) effacer(nom === "localStorage" ? LOCAL : ONGLET, cle);
    copie = null;
    signaler();
  }

  // Télécharge toutes les données du compte dans un fichier JSON (RGPD : droits d'accès et à la portabilité).
  async function exporter() {
    const donnees = mode === "serveur"
      ? await api("GET", "/moi/export")
      : { musee: "Musée des Souvenirs du Futur", exporte_le: maintenant(),
        note: "Toutes les données de votre compte, gardées dans ce navigateur uniquement. Le mot de passe n'y figure pas.", compte: compte() };
    const lien = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(new Blob([JSON.stringify(donnees, null, 2)], { type: "application/json" })),
      download: "mes-donnees-musee-des-souvenirs-du-futur.json",
    });
    document.body.append(lien);
    lien.click();
    lien.remove();
    setTimeout(() => URL.revokeObjectURL(lien.href), 10000);
  }

  // ---------- visite et favoris ----------
  const idPiece = (annee, titre) => `${annee}-${titre}`.normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  function noterVue(index, total, titre) {
    if (!compteBrut()) return;
    modifier((c) => {
      const v = c.visite;
      v.debut = v.debut || maintenant();
      v.derniere = index;
      v.derniereTitre = titre;
      v.totalVues = total;
      if (!v.vues.includes(index)) v.vues.push(index);
    }, ["POST", "/moi/visite/etapes", { index, total, titre }]);
  }

  function noterPieces(ids) {
    const c = compteBrut();
    if (!c) return;
    const nouvelles = [...new Set(ids)].filter((id) => id && !c.visite.pieces.includes(id));
    for (let i = 0; i < nouvelles.length; i += 200) {   // le serveur en prend 200 par envoi
      const lot = nouvelles.slice(i, i + 200);
      modifier((x) => { x.visite.debut = x.visite.debut || maintenant(); x.visite.pieces.push(...lot); },
        ["POST", "/moi/visite/pieces", { ids: lot }]);
    }
  }

  // ---------- visite par faits (accueil, #fait-N : vitrine.js) ----------
  const idFait = (n) => `fait-${n}`;
  const nbFaitsVus = (c = compteBrut()) => (c ? c.visite.pieces.filter((id) => /^fait-\d+$/.test(id)).length : 0);

  // le fait présenté dans la vitrine : il compte comme vu, et la visite reprendra là
  function noterFait(n, titre = "") {
    if (!compteBrut()) return;
    modifier((c) => {
      const v = c.visite;
      v.debut = v.debut || maintenant();
      v.dernierFait = n;
      v.dernierFaitTitre = titre;
      if (!v.pieces.includes(idFait(n))) v.pieces.push(idFait(n));
    }, ["POST", "/moi/visite/faits", { fait: n, titre }]);
  }

  const estFavori = (id) => { const c = compteBrut(); return !!c && c.favoris.some((f) => f.id === id); };

  // renvoie true (ajoutée), false (retirée) ou null (pas de compte)
  function basculerFavori(piece) {
    const { id, annee, titre, theme = "", salle = "", etage = "" } = piece;
    const chemin = `/moi/favoris/${encodeURIComponent(id)}`;
    let ajoutee = false;
    const c = modifier((x) => {
      const i = x.favoris.findIndex((f) => f.id === id);
      if (i >= 0) x.favoris.splice(i, 1);
      else { x.favoris.push({ id, annee, titre, theme, salle, etage, ajoutee: maintenant() }); ajoutee = true; }
    }, () => (ajoutee ? ["PUT", chemin, { annee, titre, theme, salle, etage }] : ["DELETE", chemin]));
    return c ? ajoutee : null;
  }

  // numéro du billet souvenir : donné par le serveur, sinon tiré de l'adresse e-mail
  function numeroBillet() {
    const c = compteBrut();
    if (!c) return null;
    if (c.billet) return c.billet;
    let h = 7;
    for (const car of c.email) h = (h * 31 + car.charCodeAt(0)) % 100000;
    return `2046-${String(h).padStart(5, "0")}`;
  }

  // ======================================================================
  // Interface : la fenêtre du compte (connexion, inscription, questionnaire,
  // réglages) est la même sur toutes les pages ; elle est construite ici.
  // ======================================================================
  const echapper = (t) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const optionHTML = (nom, titre, detail, type = "checkbox", valeur = "") => `
        <label class="cpt-option">
          <input type="${type}" name="${nom}"${valeur ? ` value="${valeur}"` : ""}>
          <span><b>${echapper(titre)}</b><small>${echapper(detail)}</small></span>
        </label>`;

  const MODELE = `
  <dialog class="cpt" id="cpt">
    <div class="cpt-panneau">
      <button class="cpt-fermer" type="button" data-cpt-fermer aria-label="Fermer">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>

      <section data-cpt-vue="entree" hidden>
        <p class="cpt-surtitre">Entrée libre</p>
        <h2 id="cpt-t-entree" tabindex="-1">Bienvenue au musée</h2>
        <p>La visite est libre et gratuite. Avec un compte, le musée se souvient de vous :</p>
        <ul class="cpt-atouts">
          <li>vos réglages d'accessibilité, retrouvés à chaque visite ;</li>
          <li>où vous en êtes, pour reprendre au dernier fait vu ;</li>
          <li>vos pièces favorites et votre billet souvenir.</li>
        </ul>
        <div class="cpt-actions">
          <button class="cpt-btn cpt-plein" type="button" data-cpt-aller="inscription">Créer un compte</button>
          <button class="cpt-btn cpt-ligne" type="button" data-cpt-aller="connexion">Se connecter</button>
        </div>
        <a class="cpt-sans-compte" href="index.html#hall" data-cpt-entrer>Visiter sans compte <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg></a>
      </section>

      <section data-cpt-vue="connexion" hidden>
        <p class="cpt-surtitre">Mon compte</p>
        <h2 id="cpt-t-connexion" tabindex="-1">Se connecter</h2>
        <p class="cpt-message" data-cpt-message hidden></p>
        <form class="cpt-form" data-cpt-form="connexion" novalidate>
          <div class="cpt-champ">
            <label for="cpt-c-email">Adresse e-mail</label>
            <input id="cpt-c-email" name="email" type="email" autocomplete="username" inputmode="email" required aria-describedby="cpt-c-email-err">
            <p class="cpt-erreur" id="cpt-c-email-err" aria-live="polite"></p>
          </div>
          <div class="cpt-champ">
            <label for="cpt-c-mdp">Mot de passe</label>
            <div class="cpt-mdp">
              <input id="cpt-c-mdp" name="motDePasse" type="password" autocomplete="current-password" required aria-describedby="cpt-c-mdp-err">
              <button class="cpt-voir" type="button" aria-pressed="false" aria-controls="cpt-c-mdp">Afficher</button>
            </div>
            <p class="cpt-erreur" id="cpt-c-mdp-err" aria-live="polite"></p>
          </div>
          <p class="cpt-erreur" data-cpt-erreur-generale aria-live="polite"></p>
          <div class="cpt-actions">
            <button class="cpt-btn cpt-plein" type="submit">Se connecter</button>
          </div>
        </form>
        <p class="cpt-bascule">Pas encore de compte ? <button class="cpt-lien" type="button" data-cpt-aller="inscription">Créer un compte</button></p>
        <p class="cpt-mention"><a href="confidentialite.html#comptes">Ce que le musée fait de vos données</a></p>
      </section>

      <section data-cpt-vue="inscription" hidden>
        <p class="cpt-surtitre">Créer un compte · étape 1 sur 2</p>
        <h2 id="cpt-t-inscription" tabindex="-1">Créer un compte</h2>
        <p class="cpt-message" data-cpt-message hidden></p>
        <form class="cpt-form" data-cpt-form="inscription" novalidate>
          <div class="cpt-champ">
            <label for="cpt-i-prenom">Prénom <span class="cpt-facultatif">(facultatif)</span></label>
            <input id="cpt-i-prenom" name="prenom" type="text" autocomplete="given-name" maxlength="40" aria-describedby="cpt-i-prenom-aide">
            <p class="cpt-aide" id="cpt-i-prenom-aide">Il sera écrit sur votre billet souvenir.</p>
          </div>
          <div class="cpt-champ">
            <label for="cpt-i-email">Adresse e-mail <span class="cpt-facultatif">(obligatoire)</span></label>
            <input id="cpt-i-email" name="email" type="email" autocomplete="email" inputmode="email" required aria-describedby="cpt-i-email-err">
            <p class="cpt-erreur" id="cpt-i-email-err" aria-live="polite"></p>
          </div>
          <div class="cpt-champ">
            <label for="cpt-i-mdp">Mot de passe <span class="cpt-facultatif">(obligatoire)</span></label>
            <div class="cpt-mdp">
              <input id="cpt-i-mdp" name="motDePasse" type="password" autocomplete="new-password" minlength="8" required aria-describedby="cpt-i-mdp-aide cpt-i-mdp-err">
              <button class="cpt-voir" type="button" aria-pressed="false" aria-controls="cpt-i-mdp">Afficher</button>
            </div>
            <p class="cpt-aide" id="cpt-i-mdp-aide">8 caractères minimum.</p>
            <p class="cpt-erreur" id="cpt-i-mdp-err" aria-live="polite"></p>
          </div>
          <!-- RGPD, art. 13 : l'information « première couche », juste à côté du formulaire -->
          <p class="cpt-mention" id="cpt-i-mention" data-cpt-mention></p>
          <p class="cpt-erreur" data-cpt-erreur-generale aria-live="polite"></p>
          <div class="cpt-actions">
            <button class="cpt-btn cpt-plein" type="submit">Continuer</button>
          </div>
        </form>
        <p class="cpt-bascule">Déjà un compte ? <button class="cpt-lien" type="button" data-cpt-aller="connexion">Se connecter</button></p>
      </section>

      <section data-cpt-vue="besoins" hidden>
        <p class="cpt-surtitre" data-cpt-besoins-surtitre>Créer un compte · étape 2 sur 2 · facultatif</p>
        <h2 id="cpt-t-besoins" tabindex="-1">Comment rendre la visite plus confortable ?</h2>
        <p>Cochez ce qui vous correspond : le musée s'adapte tout de suite. Nous gardons seulement les réglages qui en découlent, jamais vos réponses : elles ne quittent pas cette page.</p>
        <fieldset class="cpt-liste" data-cpt-besoins>
          <legend class="cpt-sr">Ce qui vous correspond</legend>
          ${BESOINS.map((b) => optionHTML("besoin", b.titre, b.detail, "checkbox", b.id)).join("")}
        </fieldset>
        <div class="cpt-actions">
          <button class="cpt-btn cpt-plein" type="button" data-cpt-terminer-besoins>Terminer</button>
          <button class="cpt-btn cpt-ligne" type="button" data-cpt-passer-besoins>Passer cette étape</button>
        </div>
      </section>

      <section data-cpt-vue="bienvenue" hidden>
        <p class="cpt-surtitre" data-cpt-bienvenue-surtitre>Votre compte</p>
        <h2 id="cpt-t-bienvenue" tabindex="-1" data-cpt-bienvenue-titre>Bienvenue !</h2>
        <p data-cpt-bienvenue-texte></p>
        <div class="cpt-actions">
          <a class="cpt-btn cpt-plein" href="index.html#hall" data-cpt-reprendre>Commencer la visite <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg></a>
          <a class="cpt-btn cpt-ligne" href="compte.html">Mon espace</a>
        </div>
      </section>

      <section data-cpt-vue="reglages" hidden>
        <p class="cpt-surtitre">Accessibilité</p>
        <h2 id="cpt-t-reglages" tabindex="-1">Réglages de la visite</h2>
        <p class="cpt-note" data-cpt-note-reglages></p>
        <form class="cpt-form" data-cpt-form="reglages">
          <fieldset class="cpt-groupe">
            <legend>Taille du texte</legend>
            <div class="cpt-segments">
              ${TAILLES.map(([v, t]) => `<label><input type="radio" name="texte" value="${v}"><span>${t}</span></label>`).join("")}
            </div>
          </fieldset>
          <fieldset class="cpt-liste">
            <legend class="cpt-sr">Options</legend>
            ${REGLAGES.map((r) => optionHTML(r.id, r.titre, r.detail)).join("")}
          </fieldset>
        </form>
        <div class="cpt-actions">
          <button class="cpt-btn cpt-plein" type="button" data-cpt-fermer>Terminé</button>
          <button class="cpt-btn cpt-ligne" type="button" data-cpt-zero>Tout remettre à zéro</button>
        </div>
      </section>

      <section data-cpt-vue="infos" hidden>
        <p class="cpt-surtitre">Mon compte</p>
        <h2 id="cpt-t-infos" tabindex="-1">Modifier mes informations</h2>
        <p class="cpt-message" data-cpt-message role="status" hidden></p>
        <form class="cpt-form" data-cpt-form="infos" novalidate>
          <div class="cpt-champ">
            <label for="cpt-n-prenom">Prénom <span class="cpt-facultatif">(facultatif)</span></label>
            <input id="cpt-n-prenom" name="prenom" type="text" autocomplete="given-name" maxlength="40" aria-describedby="cpt-n-prenom-aide">
            <p class="cpt-aide" id="cpt-n-prenom-aide">Écrit sur votre billet souvenir. Laissez vide pour ne pas en donner.</p>
          </div>
          <div class="cpt-champ">
            <label for="cpt-n-email">Adresse e-mail <span class="cpt-facultatif">(obligatoire)</span></label>
            <input id="cpt-n-email" name="email" type="email" autocomplete="email" inputmode="email" required aria-describedby="cpt-n-email-err">
            <p class="cpt-erreur" id="cpt-n-email-err" aria-live="polite"></p>
          </div>
          <div class="cpt-champ">
            <label for="cpt-n-mdp">Mot de passe actuel <span class="cpt-facultatif">(seulement pour changer d'adresse)</span></label>
            <div class="cpt-mdp">
              <input id="cpt-n-mdp" name="motDePasse" type="password" autocomplete="current-password" aria-describedby="cpt-n-mdp-err">
              <button class="cpt-voir" type="button" aria-pressed="false" aria-controls="cpt-n-mdp">Afficher</button>
            </div>
            <p class="cpt-erreur" id="cpt-n-mdp-err" aria-live="polite"></p>
          </div>
          <p class="cpt-erreur" data-cpt-erreur-generale aria-live="polite"></p>
          <div class="cpt-actions">
            <button class="cpt-btn cpt-plein" type="submit">Enregistrer</button>
            <button class="cpt-btn cpt-ligne" type="button" data-cpt-fermer>Fermer</button>
          </div>
        </form>
      </section>

      <section data-cpt-vue="motdepasse" hidden>
        <p class="cpt-surtitre">Mon compte</p>
        <h2 id="cpt-t-motdepasse" tabindex="-1">Changer de mot de passe</h2>
        <p class="cpt-message" data-cpt-message role="status" hidden></p>
        <form class="cpt-form" data-cpt-form="motdepasse" novalidate>
          <div class="cpt-champ">
            <label for="cpt-m-actuel">Mot de passe actuel</label>
            <div class="cpt-mdp">
              <input id="cpt-m-actuel" name="actuel" type="password" autocomplete="current-password" required aria-describedby="cpt-m-actuel-err">
              <button class="cpt-voir" type="button" aria-pressed="false" aria-controls="cpt-m-actuel">Afficher</button>
            </div>
            <p class="cpt-erreur" id="cpt-m-actuel-err" aria-live="polite"></p>
          </div>
          <div class="cpt-champ">
            <label for="cpt-m-nouveau">Nouveau mot de passe</label>
            <div class="cpt-mdp">
              <input id="cpt-m-nouveau" name="nouveau" type="password" autocomplete="new-password" minlength="8" required aria-describedby="cpt-m-nouveau-aide cpt-m-nouveau-err">
              <button class="cpt-voir" type="button" aria-pressed="false" aria-controls="cpt-m-nouveau">Afficher</button>
            </div>
            <p class="cpt-aide" id="cpt-m-nouveau-aide" data-cpt-aide-mdp>8 caractères minimum.</p>
            <p class="cpt-erreur" id="cpt-m-nouveau-err" aria-live="polite"></p>
          </div>
          <p class="cpt-erreur" data-cpt-erreur-generale aria-live="polite"></p>
          <div class="cpt-actions">
            <button class="cpt-btn cpt-plein" type="submit">Changer le mot de passe</button>
            <button class="cpt-btn cpt-ligne" type="button" data-cpt-fermer>Fermer</button>
          </div>
        </form>
      </section>
    </div>
  </dialog>`;

  let dialogue = null;
  let avantBesoins = null;   // réglages au début du questionnaire (pour « Passer »)
  let refaireBesoins = false; // questionnaire relancé depuis « Mon espace » (pas d'écran de bienvenue)

  const vue = (nom) => dialogue.querySelector(`[data-cpt-vue="${nom}"]`);

  function montrerVue(nom, options = {}) {
    const message = options.message || "";
    dialogue.querySelectorAll("[data-cpt-vue]").forEach((v) => { v.hidden = v.dataset.cptVue !== nom; });
    const v = vue(nom);
    dialogue.setAttribute("aria-labelledby", v.querySelector("h2").id);
    const msg = v.querySelector("[data-cpt-message]");
    if (msg) { msg.textContent = message; msg.hidden = !message; }
    if (nom === "reglages") remplirReglages();
    if (nom === "besoins") preparerBesoins(options.refaire);
    if (nom === "inscription") remplirMention();
    if (nom === "infos") remplirInfos();
    if (nom === "motdepasse") {
      dialogue.querySelector("[data-cpt-aide-mdp]").textContent = mode === "serveur"
        ? "8 caractères minimum. Vos autres appareils seront déconnectés."
        : "8 caractères minimum.";
    }
    const champ = ["connexion", "inscription", "motdepasse", "infos"].includes(nom) && !message ? v.querySelector("input") : null;
    (champ || v.querySelector("h2")).focus();
  }

  function ouvrir(nom = "connexion", options = {}) {
    if (!dialogue) { location.href = "compte.html"; return; }
    dialogue.querySelectorAll('[data-cpt-form="connexion"], [data-cpt-form="inscription"], [data-cpt-form="motdepasse"], [data-cpt-form="infos"]').forEach((f) => { f.reset(); effacerErreurs(f); });
    dialogue.querySelectorAll(".cpt-voir").forEach((b) => montrerMotDePasse(b, false));
    if (!dialogue.open) dialogue.showModal();
    montrerVue(nom, options);
  }

  function fermer() { if (dialogue && dialogue.open) dialogue.close(); }

  // sur l'accueil, « entrer » joue la vidéo façade → hall (accueil.js) au lieu de changer de page
  function entrer(e) {
    if (!window.MuseeLieux) return;   // ailleurs : le lien mène à la visite
    e.preventDefault();
    fermer();
    window.MuseeLieux.entrer();
  }

  // ---------- erreurs de formulaire ----------
  function effacerErreurs(form) {
    form.querySelectorAll(".cpt-erreur").forEach((p) => { p.textContent = ""; });
    form.querySelectorAll("[aria-invalid]").forEach((i) => i.removeAttribute("aria-invalid"));
  }

  function erreur(form, champ, message) {
    const input = champ && form.elements[champ];
    const zoneErreur = input && document.getElementById(`${input.id}-err`);
    if (zoneErreur) {
      input.setAttribute("aria-invalid", "true");
      zoneErreur.textContent = message;
      input.focus();
    } else {
      form.querySelector("[data-cpt-erreur-generale]").textContent = message;
    }
  }

  function occupe(form, oui) {
    const b = form.querySelector('[type="submit"]');
    b.disabled = oui;
    b.setAttribute("aria-busy", String(oui));
  }

  function montrerMotDePasse(bouton, oui) {
    const input = document.getElementById(bouton.getAttribute("aria-controls"));
    input.type = oui ? "text" : "password";
    bouton.setAttribute("aria-pressed", String(oui));
    bouton.textContent = oui ? "Masquer" : "Afficher";
  }

  function verifierEmail(form) {
    const input = form.elements.email;
    const email = input.value.trim();
    if (email && input.checkValidity()) return email;
    erreur(form, "email", email ? "Cette adresse ne semble pas valide. Exemple : prenom@exemple.fr" : "Indiquez votre adresse e-mail.");
    return null;
  }

  // ---------- information au moment de la collecte (RGPD, art. 13) ----------
  // Ce que deviennent les données dépend du mode : serveur du musée, ou ce navigateur seul.
  function remplirMention() {
    const p = dialogue.querySelector("[data-cpt-mention]");
    const lien = Object.assign(document.createElement("a"), { href: "confidentialite.html#comptes", textContent: "Vos droits et tous les détails" });
    p.replaceChildren(
      mode === "serveur"
        ? "À quoi servent ces données ? Seulement à votre compte : vous connecter et retrouver vos réglages, votre progression et vos favoris. " +
          "Elles sont gardées sur le serveur du musée, chez son hébergeur, ne sont transmises à personne et ne servent jamais à vous écrire. " +
          "Le compte est supprimé quand vous le décidez, ou après 2 ans sans visite. "
        : "À quoi servent ces données ? Seulement à votre compte, qui reste dans ce navigateur : rien n'est envoyé au musée. " +
          "Vous le supprimez quand vous voulez depuis « Mon espace » ; après 2 ans sans visite, il s'efface tout seul. ",
      lien, ".");
  }

  function remplirInfos() {
    const c = compte();
    const form = dialogue.querySelector('[data-cpt-form="infos"]');
    if (!c) return;
    form.elements.prenom.value = c.prenom || "";
    form.elements.email.value = c.email;
    form.elements.motDePasse.value = "";
  }

  // ---------- après connexion / inscription ----------
  function montrerBienvenue(nouveau) {
    const c = compte();
    const v = c.visite;
    const n = v.dernierFait;
    dialogue.querySelector("[data-cpt-bienvenue-surtitre]").textContent = nouveau ? "Compte créé" : "Connecté";
    dialogue.querySelector("[data-cpt-bienvenue-titre]").textContent =
      `${nouveau ? "Bienvenue" : "Bon retour"}${c.prenom ? `, ${c.prenom}` : ""} !`;
    dialogue.querySelector("[data-cpt-bienvenue-texte]").textContent = nouveau
      ? "Votre compte est prêt. Le musée retiendra vos réglages, le dernier fait que vous avez vu et vos favoris. Pendant la visite, touchez « Garder en favori » sous un fait pour le retrouver dans votre espace."
      : n
        ? `Vos réglages sont appliqués. Vous reprendrez la visite au fait ${n} sur ${TOTAL_MUSEE}${v.dernierFaitTitre ? ` : ${v.dernierFaitTitre}` : ""}.`
        : "Vos réglages sont appliqués. Bonne visite !";
    const lien = dialogue.querySelector("[data-cpt-reprendre]");
    lien.firstChild.textContent = n ? "Reprendre la visite " : "Commencer la visite ";
    lien.href = n ? `index.html#fait-${n}` : "index.html#hall";
    montrerVue("bienvenue");
  }

  // ---------- questionnaire ----------
  function preparerBesoins(refaire = false) {
    refaireBesoins = refaire;
    dialogue.querySelector("[data-cpt-besoins-surtitre]").textContent = refaire ? "Questionnaire · facultatif" : "Créer un compte · étape 2 sur 2 · facultatif";
    dialogue.querySelector("[data-cpt-passer-besoins]").textContent = refaire ? "Annuler" : "Passer cette étape";
    avantBesoins = reglages();
    vue("besoins").querySelectorAll("input").forEach((i) => { i.checked = false; });
  }

  function appliquerBesoins() {
    const r = { ...avantBesoins };
    vue("besoins").querySelectorAll("input:checked").forEach((i) => {
      const besoin = BESOINS.find((b) => b.id === i.value);
      for (const [k, val] of Object.entries(besoin.reglages)) {
        if (k === "texte") { if (ORDRE_TAILLE[val] > ORDRE_TAILLE[r.texte]) r.texte = val; }
        else r[k] = val;
      }
    });
    changerReglages(r);
  }

  // ---------- réglages ----------
  function remplirReglages() {
    const r = reglages();
    const form = dialogue.querySelector('[data-cpt-form="reglages"]');
    form.querySelectorAll("input").forEach((i) => { i.checked = i.type === "radio" ? r[i.name] === i.value : !!r[i.name]; });
    const note = dialogue.querySelector("[data-cpt-note-reglages]");
    note.textContent = "";
    if (compte()) {
      note.textContent = "Ces réglages sont enregistrés dans votre compte : vous les retrouverez à chaque visite.";
    } else {
      const bouton = Object.assign(document.createElement("button"), { type: "button", className: "cpt-lien", textContent: "Créez un compte" });
      bouton.dataset.cptAller = "inscription";
      note.append("Ils s'appliquent tout de suite, jusqu'à la fermeture de l'onglet. ", bouton, " pour les retrouver à chaque visite.");
    }
  }

  // ---------- en-têtes de toutes les pages ----------
  function majEntetes() {
    const c = compte();
    document.querySelectorAll("[data-cpt-libelle]").forEach((el) => { el.textContent = c ? "Mon espace" : "Se connecter"; });
    document.querySelectorAll('[data-cpt="compte"]').forEach((a) => {
      a.setAttribute("aria-haspopup", c ? "false" : "dialog");
      if (c && c.prenom) a.title = `Connecté : ${c.prenom}`; else a.removeAttribute("title");
    });
  }

  function installer() {
    if (typeof HTMLDialogElement !== "function") { majEntetes(); return; }
    document.body.insertAdjacentHTML("beforeend", MODELE);
    dialogue = document.getElementById("cpt");

    // boutons des pages : data-cpt="compte" | "entree" | "reglages" | "inscription" | "connexion"
    document.addEventListener("click", (e) => {
      const el = e.target.closest("[data-cpt]");
      if (!el) return;
      const action = el.dataset.cpt;
      const connecte = !!compte();
      if ((action === "compte" || action === "connexion") && !connecte) { e.preventDefault(); ouvrir("connexion"); }
      else if (action === "inscription" && !connecte) { e.preventDefault(); ouvrir("inscription"); }
      else if (action === "entree" && !connecte) {
        e.preventDefault();
        ouvrir("entree");
        if (window.MuseeLieux) window.MuseeLieux.precharger();   // la vidéo d'entrée se charge pendant la lecture
      }
      else if (action === "entree") entrer(e);
      else if (action === "reglages") { e.preventDefault(); ouvrir("reglages"); }
      else if (action === "motdepasse" && connecte) { e.preventDefault(); ouvrir("motdepasse"); }
      else if (action === "infos" && connecte) { e.preventDefault(); ouvrir("infos"); }
    });

    dialogue.addEventListener("click", (e) => {
      if (e.target === dialogue) { fermer(); return; }   // clic à côté du panneau
      const aller = e.target.closest("[data-cpt-aller]");
      if (aller) { ouvrir(aller.dataset.cptAller); return; }
      if (e.target.closest("[data-cpt-fermer]")) { fermer(); return; }
      if (e.target.closest("[data-cpt-entrer]")) { entrer(e); return; }
      const voir = e.target.closest(".cpt-voir");
      if (voir) { montrerMotDePasse(voir, voir.getAttribute("aria-pressed") !== "true"); return; }
      if (e.target.closest("[data-cpt-zero]")) { changerReglages({ ...DEFAUT }); remplirReglages(); return; }
      const apresBesoins = () => (refaireBesoins ? fermer() : montrerBienvenue(true));
      if (e.target.closest("[data-cpt-terminer-besoins]")) { apresBesoins(); return; }
      if (e.target.closest("[data-cpt-passer-besoins]")) { changerReglages(avantBesoins); apresBesoins(); return; }
      // « Commencer / Reprendre la visite » : sur l'accueil, on reste sur la page (entrée dans le hall,
      // ou vitrine ouverte au dernier fait vu) ; ailleurs, le lien mène à index.html#hall ou #fait-N
      const reprendre = e.target.closest("[data-cpt-reprendre]");
      if (reprendre) {
        const n = compte().visite.dernierFait;
        if (n && window.Vitrine) { e.preventDefault(); fermer(); window.Vitrine.ouvrir(n); }
        else if (!n) entrer(e);
      }
    });

    dialogue.querySelector('[data-cpt-form="connexion"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      effacerErreurs(form);
      const email = verifierEmail(form);
      if (!email) return;
      const mdp = form.elements.motDePasse.value;
      if (!mdp) { erreur(form, "motDePasse", "Indiquez votre mot de passe."); return; }
      occupe(form, true);
      try { await connecter(email, mdp); montrerBienvenue(false); }
      catch (err) { erreur(form, err.champ, err.message); }
      finally { occupe(form, false); }
    });

    dialogue.querySelector('[data-cpt-form="inscription"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      effacerErreurs(form);
      const email = verifierEmail(form);
      if (!email) return;
      const mdp = form.elements.motDePasse.value;
      if (mdp.length < 8) {
        erreur(form, "motDePasse", mdp ? `Encore ${8 - mdp.length} caractère${8 - mdp.length > 1 ? "s" : ""} : il en faut 8 au minimum.` : "Choisissez un mot de passe de 8 caractères minimum.");
        return;
      }
      occupe(form, true);
      try { await inscrire({ prenom: form.elements.prenom.value, email, motDePasse: mdp }); montrerVue("besoins"); }
      catch (err) { erreur(form, err.champ, err.message); }
      finally { occupe(form, false); }
    });

    dialogue.querySelector('[data-cpt-form="motdepasse"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      effacerErreurs(form);
      const actuel = form.elements.actuel.value;
      const nouveau = form.elements.nouveau.value;
      if (!actuel) { erreur(form, "actuel", "Indiquez votre mot de passe actuel."); return; }
      if (nouveau.length < 8) {
        erreur(form, "nouveau", nouveau ? `Encore ${8 - nouveau.length} caractère${8 - nouveau.length > 1 ? "s" : ""} : il en faut 8 au minimum.` : "Choisissez un mot de passe de 8 caractères minimum.");
        return;
      }
      occupe(form, true);
      try {
        await changerMotDePasse(actuel, nouveau);
        form.reset();
        montrerVue("motdepasse", { message: mode === "serveur"
          ? "C'est fait : votre mot de passe est changé. Vos autres appareils devront se reconnecter."
          : "C'est fait : votre mot de passe est changé." });
      } catch (err) { erreur(form, err.champ, err.message); }
      finally { occupe(form, false); }
    });

    dialogue.querySelector('[data-cpt-form="infos"]').addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      effacerErreurs(form);
      const email = verifierEmail(form);
      if (!email) return;
      occupe(form, true);
      try {
        await changerInfos({ prenom: form.elements.prenom.value, email, motDePasse: form.elements.motDePasse.value });
        montrerVue("infos", { message: "C'est enregistré." });
      } catch (err) { erreur(form, err.champ, err.message); }
      finally { occupe(form, false); }
    });

    // la mention d'information suit le mode, connu seulement après la réponse du serveur
    pret.then(() => { if (!vue("inscription").hidden) remplirMention(); });

    vue("besoins").addEventListener("change", appliquerBesoins);

    dialogue.querySelector('[data-cpt-form="reglages"]').addEventListener("change", (e) => {
      const i = e.target;
      changerReglages({ [i.name]: i.type === "radio" ? i.value : i.checked });
    });

    document.addEventListener("musee:change", majEntetes);
    majEntetes();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", installer);
  else installer();

  window.Musee = {
    TOTAL_MUSEE, REGLAGES, TAILLES, BESOINS,
    mode: () => mode, pret,
    compte, inscrire, connecter, deconnecter, supprimerCompte, changerMotDePasse, changerInfos, exporter,
    stockage, effacerNavigateur, INACTIVITE_JOURS,
    reglages, changerReglages,
    idPiece, noterVue, noterPieces, estFavori, basculerFavori, numeroBillet,
    idFait, noterFait, nbFaitsVus,
    ouvrir, fermer,
  };
})();
