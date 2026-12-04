// Politique de confidentialité, partie « Cookies et stockage » : montre ce que le musée a
// écrit dans ce navigateur, en ce moment, et permet de tout effacer d'un clic.
// Le tableau de la page dit ce qui peut être écrit ; cette liste le prouve.
(() => {
  const M = window.Musee;
  const boite = document.querySelector("[data-stockage]");
  if (!M || !boite) return;

  const etat = boite.querySelector("[data-stockage-etat]");
  const liste = boite.querySelector("[data-stockage-liste]");
  const bouton = boite.querySelector("[data-stockage-effacer]");
  const statut = boite.querySelector("[data-stockage-statut]");

  function afficher() {
    const entrees = M.stockage();
    const connecteServeur = M.mode() === "serveur" && !!M.compte();
    liste.replaceChildren(
      ...(connecteServeur ? [li("musee_session", "cookie de connexion, illisible par les pages")] : []),
      ...entrees.map((e) => li(e.cle, e.zone)));
    const n = liste.children.length;
    etat.textContent = n
      ? `${n} élément${n > 1 ? "s" : ""}, tous liés à ce que vous avez demandé :`
      : "rien. Le musée n'a rien écrit dans ce navigateur.";
    liste.hidden = !n;
    bouton.hidden = !n;
  }

  function li(nom, zone) {
    const item = document.createElement("li");
    const code = Object.assign(document.createElement("code"), { textContent: nom });
    item.append(code, ` (${zone})`);
    return item;
  }

  bouton.addEventListener("click", async () => {
    const local = M.mode() === "local" && M.stockage().some((e) => e.cle === "musee:comptes");
    if (local && !window.confirm("Les comptes créés dans ce navigateur seront supprimés avec leurs réglages, leur progression et leurs favoris. Continuer ?")) return;
    bouton.disabled = true;
    try {
      await M.effacerNavigateur();
      statut.textContent = "C'est fait : le musée n'a plus rien dans ce navigateur.";
    } catch (err) {
      statut.textContent = `L'effacement n'a pas abouti : ${err.message}`;
    } finally {
      bouton.disabled = false;
      afficher();
    }
  });

  document.addEventListener("musee:change", afficher);
  M.pret.then(afficher);
  afficher();
})();
