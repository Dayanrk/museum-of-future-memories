# Conformité RGPD du musée : « conforme by design »

Application au Musée des Souvenirs du Futur du guide « Mettre un site web en conformité : RGPD, traceurs, mentions légales » (Nuit de l'Info 2026, état du droit au 4 décembre 2026). Ordre suivi, celui du guide : **inventaire technique**, puis **corrections** (supprimer ce qui n'est pas nécessaire), puis **documents** qui décrivent le résultat.

- [`registre.md`](registre.md) : le registre des traitements (art. 30), une fiche par traitement.
- [`site/confidentialite.html`](../../site/confidentialite.html) : la politique de confidentialité (art. 13), avec la partie « Cookies et stockage ».
- [`site/mentions-legales.html`](../../site/mentions-legales.html) : les mentions légales (LCEN, art. 6).

## 1. Inventaire technique (avant corrections)

| Ce que faisait le site | Problème | Principe |
|---|---|---|
| Polices chargées depuis `fonts.googleapis.com` et `fonts.gstatic.com` sur les 3 pages, plus Atkinson Hyperlegible à la demande, et dans les anciennes versions `_v1/`, `_v2/` | L'adresse IP de chaque visiteur partait chez Google (le « piège classique » du guide), sans information ni consentement | Art. 82, art. 25, art. 44 |
| `localStorage["musee:mode"]` écrit pour **tout** visiteur, même sans compte | Traceur non strictement nécessaire | Art. 82 |
| Comptes gardés sans limite de durée | Pas de durée de conservation | Art. 5.1.e |
| Colonne `pieces_vues.vue_le` enregistrée, jamais lue | Donnée inutile | Minimisation, art. 5.1.c |
| Pas de moyen de corriger son e-mail ni son prénom | Droit de rectification | Exactitude, art. 16 |
| Export « toutes vos données » sans les sessions | Promesse inexacte | Transparence, art. 15 |
| Aucune information au moment de l'inscription | Pas de « première couche » | Art. 13 |
| Ni mentions légales, ni politique de confidentialité | Obligations légales | LCEN art. 6, art. 13 |
| Adresses IP et e-mails gardés en mémoire par la limitation de débit jusqu'à 10 000 clés | Conservation plus longue que nécessaire | Minimisation |
| Aucun en-tête interdisant les tiers ; scripts et styles en ligne | Pas de preuve technique | Art. 25, art. 32 |
| Voix de synthèse : première voix française venue (parfois une voix en ligne de Google) | Envoi possible du texte à un tiers | Art. 25 |

Ce qui était déjà bien et a été gardé : compte facultatif, réponses au questionnaire de besoins jamais envoyées, mots de passe en scrypt, cookie `HttpOnly`/`SameSite`, journal sans IP ni e-mail, base hors du dossier public et exclue de Git, export JSON et suppression en cascade, aucun bouton de partage, aucune vidéo ou carte tierce, aucune mesure d'audience.

## 2. Corrections

| Correction | Où |
|---|---|
| Polices hébergées avec le site (16 fichiers woff2, 621 Kio, licence OFL) ; une police n'est téléchargée que si la page l'utilise | `site/assets/polices/` |
| `Content-Security-Policy: default-src 'self'` sur chaque page (`<meta>`, pour l'hébergement statique) et chaque réponse du serveur (en-tête) : le navigateur refuse de contacter un autre domaine | toutes les pages, `serveur/src/statique.ts` |
| Scripts et styles en ligne sortis dans des fichiers, pour que la CSP n'ait aucune exception | `site/visite.js`, `.sprite`, `_v1/visite.js` |
| `Referrer-Policy: same-origin`, `Permissions-Policy` (caméra, micro, géolocalisation, Topics refusés), `Strict-Transport-Security` en HTTPS | `serveur/src/statique.ts`, `serveur/src/api.ts` |
| Plus rien n'est écrit dans le navigateur d'un visiteur sans compte ; l'ancienne clé `musee:mode` est effacée | `site/compte.js` |
| Suppression automatique des comptes après 2 ans sans visite (serveur toutes les heures ; navigateur au chargement en mode local), date annoncée dans « Mon espace » | `serveur/src/base.ts`, `serveur/src/principal.ts`, `site/compte.js`, `site/espace.js` |
| Colonne `vue_le` supprimée (migration 3) | `serveur/src/base.ts` |
| Rectification du prénom et de l'e-mail (mot de passe exigé pour l'e-mail) | `PATCH /api/moi`, « Modifier mes informations » |
| Export complet : sessions (sans jeton), durée de conservation, lien vers la politique | `GET /api/moi/export` |
| La limitation de débit oublie IP et e-mails dès que leur compteur est revenu à zéro | `serveur/src/limiteur.ts` |
| Information « première couche » sous le formulaire d'inscription, adaptée au mode (serveur ou navigateur) ; champs obligatoires et facultatifs signalés | `site/compte.js` |
| Voix de synthèse installée sur l'appareil choisie en priorité | `site/visite-compte.js` |
| Liens « Mentions légales · Confidentialité · Cookies et stockage » sur toutes les pages | pieds de page, `accueil.css` |
| Inventaire en direct du stockage et bouton « Tout effacer de ce navigateur » | `site/confidentialite.js` |

**Pas de bandeau cookies** : le seul cookie (`musee_session`) et les clés `localStorage`/`sessionStorage` restantes sont strictement nécessaires au service demandé (session d'authentification, préférence d'affichage choisie). Ils sont exemptés de consentement ; un bandeau serait trompeur. **Pas de mesure d'audience** : choix de l'équipe. **Pas de boutons de partage.**

## 3. Grille d'audit du guide (partie 12)

| # | Point | Résultat |
|---|---|---|
| 1 | F12 → Réseau : domaines contactés | Un seul : celui du musée, sur toutes les pages et vues (accueil, vitrine, visite, espace, pages légales), en mode serveur comme en mode statique. Garanti par la CSP. |
| 2 | F12 → Application : cookies et stockage | Visiteur sans compte : **rien**. Connecté : `musee_session` (cookie `HttpOnly`) et `musee:compte`. Réglage choisi sans compte : `musee:reglages-invite` (sessionStorage). Tous listés dans `confidentialite.html#cookies`. |
| 3 | Formulaires et champs | Inscription : e-mail et mot de passe obligatoires (le service ne marche pas sans), prénom facultatif ; mention à côté du formulaire. Questionnaire : facultatif, réponses non envoyées. Rectification : mot de passe seulement pour changer d'e-mail. |
| 4 | Chaque promesse est vraie | « Rien n'est envoyé au musée » (mode local), « jamais vos réponses », « supprimé après 2 ans », « toutes vos données » (export), « aucun service extérieur » : chacune est vérifiée par le code ou un test. |
| 5 | Mesure d'audience | Aucune. |
| 6 | Boutons de partage | Aucun. |
| 7 | Mentions légales puis politique, à partir de l'inventaire | Fait ; champs d'identité à compléter (voir plus bas). |
| 8 | Registre | `registre.md`, 5 fiches, hébergeur et MCP compris. |
| 9 | Relecture croisée | Chaque donnée, stockage et tiers du site figure dans les documents ; les tests ci-dessous vérifient les affirmations techniques. |

## 4. Preuves automatiques

`cd serveur && npm test` (38 tests) vérifie notamment :

- qu'**aucun fichier** HTML, CSS ou JS du site ne charge quoi que ce soit depuis un autre domaine (un lien `<a href>` n'est pas un chargement) ;
- que **chaque page** porte la CSP, sans script, style ni gestionnaire d'événement en ligne ;
- que mentions légales, confidentialité et cookies sont liés **depuis toutes les pages** ;
- la purge des comptes inactifs, la rectification, l'export complet, la suppression de `vue_le`, l'oubli des clés du limiteur, les en-têtes de sécurité.

## 5. Visite témoin (à refaire devant le jury)

1. `cd serveur && npm start`, ouvrir <http://127.0.0.1:5200> dans une fenêtre de navigation privée, F12.
2. Onglet Réseau : recharger, entrer dans le hall, ouvrir une vitrine, aller sur la visite. Filtrer par domaine : un seul.
3. Onglet Application : aucun cookie, `localStorage` et `sessionStorage` vides.
4. Créer un compte : lire la mention sous le formulaire ; `musee_session` (HttpOnly) et `musee:compte` apparaissent, rien d'autre.
5. « Mon espace » : date de suppression automatique ; « Modifier mes informations » ; « Télécharger mes données ».
6. `confidentialite.html#cookies` : la liste en direct montre les mêmes éléments ; « Tout effacer de ce navigateur » les retire et ferme la session.

## 6. À faire avant la mise en ligne

- [ ] Remplir les champs `[À compléter]` : `grep -rn "À compléter" site/ docs/rgpd/` (éditeur, contact, directeur de la publication, hébergeur, pays, durée de ses journaux). L'adresse de contact doit exister et être lue.
- [ ] Héberger dans l'Union européenne de préférence ; sinon, déclarer le transfert et sa garantie.
- [ ] Servir en HTTPS et lancer le serveur avec `MUSEE_COOKIE_SECURISE=1`.
- [ ] Régler la conservation des journaux (stderr) à 6 mois au plus chez l'hébergeur.
- [ ] Garder les conditions et l'accord de traitement des données (DPA) de l'hébergeur.
