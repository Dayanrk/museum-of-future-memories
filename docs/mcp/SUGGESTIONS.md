# Améliorations suggérées pour le musée

Classées de la plus rentable à la moins rentable pour un serveur MCP. Aucune n'est réalisée sans accord.

## 1. Des sources et un statut de vérification pour chaque fait
- **Constat :** les faits 2006–2024 ont été « écrits de mémoire (dates et chiffres à relire avant publication) » (`docs/liste-faits-2006-2026.md`, l. 7–8). `site/contenu/faits.json` n'a aucun champ de source.
- **Amélioration :** ajouter à chaque fait réel un champ `sources` (une ou deux URL de référence) et un champ `verifie` (date de relecture), puis relire les 64 faits réels.
- **Ce que ça débloque :** l'outil qui lit un fait peut renvoyer ses sources, et l'agent peut les citer au lieu de répéter un chiffre non vérifié. Sans cela, le serveur MCP diffuse d'éventuelles erreurs à grande échelle, avec l'apparence d'une source officielle.
- **Effort :** moyen (64 faits à sourcer ; `site/contenu/faits.json`, `outils/noter_faits.py`).
- **Effet sur le site existant :** le cartel peut afficher une ligne « Sources », ce qui renforce la crédibilité du musée.

## 2. Mettre le site en ligne
- **Constat :** le site n'est servi qu'en local (`python3 -m http.server`, `.claude/launch.json`) ; le dépôt GitHub est public mais le site n'est hébergé nulle part.
- **Amélioration :** un hébergement statique (GitHub Pages, Netlify ou Cloudflare Pages). Attention au poids : `site/assets/` fait environ 250 Mo, surtout `parcours/` (106 Mo) qui ne sert plus pour les faits et peut être exclu.
- **Ce que ça débloque :** des liens directs dans les réponses de l'agent (`https://…/#fait-12`), et la possibilité d'un serveur MCP distant en Streamable HTTP, utilisable depuis claude.ai ou ChatGPT, qui ne peuvent pas joindre un serveur local.
- **Effort :** petit (configuration d'hébergement ; tri des assets).
- **Effet sur le site existant :** aucun changement de fonctionnement ; le musée devient visitable par le jury et le public.

## 3. Une version « facile à lire » de chaque fait
- **Constat :** l'accessibilité est au cœur du sujet (« ouvert à toutes et tous ») et le site prévoit un réglage « Lire me demande des efforts » (`site/compte.js`, l. 45–46), mais chaque fait n'a qu'un seul texte (`resume`), de niveau adulte.
- **Amélioration :** ajouter un champ `resume_facile` (FALC : phrases courtes, mots simples, une idée par phrase).
- **Ce que ça débloque :** un paramètre de niveau de lecture dans l'outil qui lit un fait, pour qu'un agent adapte la visite à un enfant, à une personne dyslexique ou à quelqu'un qui apprend le français.
- **Effort :** moyen (100 textes courts à écrire et relire).
- **Effet sur le site existant :** le réglage « texte plus facile à lire » peut aussi afficher ce texte simplifié dans la vitrine.

## 4. Des comptes côté serveur — backend réalisé, accès MCP à concevoir
- **Constat (mis à jour le 4 décembre 2026) :** le serveur du musée (`serveur/`) existe maintenant. Il gère les comptes, les réglages, la progression, les favoris et le billet souvenir, en SQLite, avec des sessions par cookie. La suggestion d'origine est donc réalisée côté site.
- **Ce qui reste pour le MCP :** donner à un agent l'accès aux données d'**un** visiteur, et à elles seulement. Le cookie de session du site ne convient pas : un serveur MCP HTTP protégé doit être une ressource OAuth 2.1 (critères 35 à 37) et ne doit jamais relayer le jeton reçu (critère 36). Il faut aussi isoler strictement les visiteurs entre eux (critère 19) et rendre les écritures rejouables (critère 42).
- **Ce que ça débloquerait :** des outils personnels : voir sa progression, reprendre sa visite, lister ou ajouter des favoris, obtenir son billet souvenir.
- **Effort :** gros. Il faut un serveur d'autorisation OAuth (ou un fournisseur externe), des scopes en lecture et en écriture, des outils séparés par niveau de risque et de nouveaux tests de sécurité. Le catalogue d'outils devra repasser par l'étape 2 et être validé.
- **Effet sur le site existant :** aucun, si l'autorisation est ajoutée à côté de la session par cookie.

## 5. Les réglages d'accessibilité dans un fichier de données
- **Constat :** le questionnaire de besoins et les réglages d'accessibilité sont écrits en dur dans le code de `site/compte.js` (l. 25–50), pas dans un fichier de données.
- **Amélioration :** les déplacer dans `site/contenu/accessibilite.json`, que `compte.js` chargerait comme `vitrine.js` charge `faits.json`.
- **Ce que ça débloque :** une ressource MCP `musee://accessibilite` qui permettrait à un agent de conseiller les bons réglages (« je suis malvoyant, comment visiter ? ») sans recopier le texte du site, donc sans risque d'écart entre les deux.
- **Effort :** petit (`site/compte.js` et un nouveau fichier JSON).
- **Effet sur le site existant :** aucun changement visible. Attention : `compte.js` est chargé sans `defer` pour appliquer les réglages avant l'affichage. Il faut donc garder un jeu de réglages par défaut dans le code, ou lire le JSON de façon synchrone.

## Petite correction
- **README obsolète :** `README.md` (l. 9) promet encore un compte « pour être informé des nouveautés du futur », promesse retirée du site. À mettre à jour.
