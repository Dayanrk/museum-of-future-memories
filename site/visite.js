// Visionneuse de la visite du 1er étage : photo par photo, boutons, flèches du clavier.
// Sortie de visite.html pour que la Content-Security-Policy interdise tout script en ligne.
(() => {
  const vues = [...document.querySelectorAll(".vue")];
  const liens = [...document.querySelectorAll(".sommaire a[href^='#vue-']")];
  const [prec, suiv] = document.querySelectorAll(".commandes button");
  const position = document.querySelector(".commandes .position");
  let i = 0;

  function montrer(n, depuisAdresse) {
    i = Math.max(0, Math.min(vues.length - 1, n));
    vues.forEach((v, k) => v.classList.toggle("active", k === i));
    liens.forEach((a, k) => k === i ? a.setAttribute("aria-current", "step") : a.removeAttribute("aria-current"));
    prec.disabled = i === 0;
    suiv.disabled = i === vues.length - 1;
    const titre = vues[i].querySelector("h2").textContent;
    position.textContent = `Étape ${i + 1} sur ${vues.length} : ${titre}`;
    if (!depuisAdresse) history.replaceState(null, "", `#vue-${i + 1}`);
    const suivante = vues[i + 1] && vues[i + 1].querySelector("img");
    if (suivante) suivante.loading = "eager";   // précharge la photo suivante
    // pour le compte (visite-compte.js) : progression, reprise, lecture à voix haute
    document.dispatchEvent(new CustomEvent("visite:vue", { detail: { index: i, total: vues.length, titre } }));
  }

  // si la photo est sortie de l'écran (on a cliqué en bas), on remonte jusqu'à elle, sans animation
  const zone = document.querySelector(".visionneuse");
  const voirPhoto = () => { if (zone.getBoundingClientRect().top < 0) zone.scrollIntoView({ block: "start" }); };
  prec.addEventListener("click", () => { montrer(i - 1); voirPhoto(); });
  suiv.addEventListener("click", () => { montrer(i + 1); voirPhoto(); });
  liens.forEach((a, k) => a.addEventListener("click", e => { e.preventDefault(); montrer(k); voirPhoto(); }));
  document.addEventListener("keydown", e => {
    if (e.target.closest("input, textarea, select, summary") || e.altKey || e.ctrlKey || e.metaKey) return;
    if (document.querySelector("dialog[open]")) return;   // une fenêtre est ouverte par-dessus
    if (e.key === "ArrowRight") montrer(i + 1);
    if (e.key === "ArrowLeft") montrer(i - 1);
  });
  const depart = /^#vue-(\d+)$/.exec(location.hash);
  montrer(depart ? +depart[1] - 1 : 0, true);
  window.Visite = { montrer: (n) => { montrer(n); voirPhoto(); }, index: () => i, total: vues.length };
})();
