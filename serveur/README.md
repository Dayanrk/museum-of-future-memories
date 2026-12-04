# Serveur du musée

Le serveur sert le site (`site/`) et l'API des comptes visiteurs : inscription, connexion, réglages d'accessibilité, progression de la visite, favoris, billet souvenir.

Il est écrit en TypeScript et tourne avec Node seul, sans dépendance : `node:http` pour le serveur, `node:sqlite` pour la base, `node:crypto` pour les mots de passe. TypeScript ne sert qu'à vérifier les types (`npm run verifier-types`).

## Lancer

Il faut Node 24 ou plus récent (Node 25 recommandé).

```bash
cd serveur
npm start
```

Puis ouvrir <http://127.0.0.1:5200>. La base est créée toute seule dans `serveur/donnees/musee.sqlite`. Ce dossier est exclu de git, car il contient des données personnelles.

Le site reconnaît le serveur tout seul : `site/compte.js` appelle `/api/session` au chargement. Si le site est servi sans ce serveur (`python3 -m http.server`, hébergement statique), les comptes restent dans le navigateur, comme avant. Rien n'est à changer dans les pages.

## Réglages (variables d'environnement)

| Variable | Par défaut | Rôle |
|---|---|---|
| `MUSEE_PORT` | `5200` | port d'écoute |
| `MUSEE_HOTE` | `127.0.0.1` | adresse d'écoute (`0.0.0.0` pour l'exposer) |
| `MUSEE_BASE` | `serveur/donnees/musee.sqlite` | fichier SQLite |
| `MUSEE_SITE` | `site/` | dossier du site |
| `MUSEE_COOKIE_SECURISE` | non | `1` dès que le site est en HTTPS : cookie `Secure`, préfixe `__Host-` et `Strict-Transport-Security` |
| `MUSEE_SESSION_JOURS` | `30` | durée d'une session (prolongée tant que le visiteur revient) |
| `MUSEE_INACTIVITE_JOURS` | `730` | un compte sans visite pendant cette durée est supprimé avec toutes ses données (RGPD) |
| `MUSEE_DERRIERE_PROXY` | non | `1` derrière un reverse proxy : l'adresse du client est lue dans `X-Forwarded-For` |
| `MUSEE_ORIGINES_AUTORISEES` | vide | autres origines acceptées pour les requêtes qui écrivent, séparées par des virgules |
| `MUSEE_LOG` | `info` | niveau du journal (`debug`, `info`, `warn`, `error`) |

## API

Tout est en JSON, sous `/api`. Une erreur répond toujours par `{ "erreur": { "code", "message", "champ"? } }`. Le message est écrit pour le visiteur, et `champ` indique le champ du formulaire concerné.

| Méthode | Adresse | Rôle |
|---|---|---|
| `GET` | `/api/sante` | le serveur répond |
| `GET` | `/api/session` | `{ compte }` : le compte connecté, ou `null` (jamais 401) |
| `POST` | `/api/comptes` | créer un compte `{ prenom?, email, motDePasse, reglages? }` → 201 + session |
| `POST` | `/api/sessions` | se connecter `{ email, motDePasse }` |
| `DELETE` | `/api/sessions/courante` | se déconnecter |
| `GET` | `/api/moi` | le compte connecté (401 sans session) |
| `PATCH` | `/api/moi` | rectifier `{ prenom?, email?, motDePasse? }` ; le mot de passe est exigé pour changer d'adresse |
| `DELETE` | `/api/moi` | supprimer son compte et toutes ses données |
| `PUT` | `/api/moi/mot-de-passe` | `{ actuel, nouveau }` ; ferme les sessions des autres appareils |
| `GET` | `/api/moi/export` | toutes ses données dans un fichier JSON, sessions comprises (accès et portabilité, RGPD) |
| `PATCH` | `/api/moi/reglages` | réglages d'accessibilité (seulement ceux qui changent) |
| `POST` | `/api/moi/visite/etapes` | `{ index, total?, titre? }` : étape où l'on est |
| `POST` | `/api/moi/visite/pieces` | `{ ids: [...] }` : pièces vues (200 au plus par envoi) |
| `POST` | `/api/moi/visite/faits` | `{ fait, titre? }` : fait présenté dans la vitrine de l'accueil ; il compte comme vu (« fait-12 ») et la visite reprendra là |
| `PUT` | `/api/moi/favoris/:piece` | ajouter un favori `{ annee, titre, theme?, salle?, etage? }` (idempotent) |
| `DELETE` | `/api/moi/favoris/:piece` | retirer un favori (idempotent) |

Le compte renvoyé a la même forme que l'ancien compte local de `compte.js` :

```json
{
  "email": "ada@exemple.fr", "prenom": "Ada", "cree": "…", "maj": "…", "billet": "2046-00001",
  "reglages": { "texte": "normal", "contraste": false, "calme": true, "lisible": false, "focus": false, "voix": false, "modeTexte": false },
  "visite": { "debut": "…", "derniere": 2, "derniereTitre": "Galerie est", "totalVues": 6, "vues": [0, 1, 2], "pieces": ["fait-1", "fait-2"], "dernierFait": 2, "dernierFaitTitre": "La Grande Muraille verte" },
  "favoris": [{ "id": "2020-…", "annee": "2020", "titre": "…", "theme": "planete", "salle": "…", "etage": "1er étage", "ajoutee": "…" }]
}
```

## Sécurité

- **Mots de passe** : hachés avec scrypt (N = 2^15, r = 8, p = 3), jamais stockés en clair. Une adresse inconnue coûte le même calcul qu'une vraie : on ne peut pas deviner qui a un compte en mesurant le temps de réponse.
- **Sessions** : jeton aléatoire de 256 bits dans un cookie `HttpOnly` et `SameSite=Lax`, illisible par le JavaScript des pages. La base n'en garde que l'empreinte SHA-256. Un nouveau jeton est créé à chaque connexion, contre la fixation de session. Les sessions expirées sont effacées toutes les heures.
- **CSRF** : une requête qui écrit est refusée si son en-tête `Origin` n'est pas celui du site, et le corps doit être du JSON. Un formulaire d'un autre site ne peut donc rien envoyer.
- **Débit** : 10 inscriptions d'affilée par adresse, puis 2 par minute. 20 essais de connexion par adresse, et 10 par compte visé, d'où qu'ils viennent, puis le débit est ralenti. Au-delà, le serveur répond 429 avec `Retry-After`. Les compteurs vivent dans le processus.
- **Entrées** : tout est vérifié dans `src/validation.ts` (types, longueurs, valeurs permises). Les réglages inconnus sont ignorés, les caractères de contrôle retirés, le corps limité à 16 Kio, et toutes les requêtes SQL sont paramétrées.
- **Fichiers** : rien n'est servi hors de `site/`, ni aucun fichier caché (`.git`, `.DS_Store`…).
- **En-têtes** : `Content-Security-Policy: default-src 'self'` (le navigateur ne contacte aucun autre domaine), `Referrer-Policy: same-origin`, `Permissions-Policy` (caméra, micro, géolocalisation, Topics refusés), `X-Frame-Options`, `nosniff`.

## Données personnelles (RGPD)

Le musée garde seulement : l'adresse e-mail, le prénom (facultatif), l'empreinte du mot de passe, les réglages d'accessibilité, les pièces et étapes vues, les favoris et la date de la dernière visite. Les réponses au questionnaire de besoins ne sont jamais envoyées : seuls les réglages qui en découlent le sont. La date de chaque pièce vue, qui ne servait à rien, n'est plus enregistrée (migration 3).

- **Droits** : télécharger toutes ses données (`/api/moi/export`, « Télécharger mes données »), corriger son prénom et son adresse (`PATCH /api/moi`, « Modifier mes informations »), supprimer son compte, ce qui efface tout en cascade.
- **Durées, appliquées par le code** (au démarrage puis toutes les heures, `principal.ts`) : sessions expirées effacées ; comptes sans visite depuis 2 ans supprimés (`MUSEE_INACTIVITE_JOURS`) ; adresses IP et e-mails du limiteur de débit oubliés dès que leur compteur est revenu à zéro, jamais écrits sur disque.
- **Journal** : jamais d'adresse IP, d'adresse e-mail, de mot de passe ni de jeton. Sa durée de conservation (6 mois au plus) se règle chez l'hébergeur.

Registre des traitements et démarche complète : [`docs/rgpd/`](../docs/rgpd/).

## Tests

```bash
npm test              # 38 tests de bout en bout : un vrai serveur, une base en mémoire, et les fichiers du site
npm run verifier-types
```

## Limites connues

- Les compteurs de débit sont gardés en mémoire. Avec plusieurs instances, il faut les placer dans un reverse proxy.
- Pas de « mot de passe oublié » : cela demande d'envoyer des e-mails, ce que le serveur ne fait pas.
- Les comptes déjà créés dans un navigateur (mode local) ne sont pas recopiés sur le serveur.
