# Registre des activités de traitement (RGPD, article 30)

Musée des Souvenirs du Futur · tenu à jour avec le code · dernière mise à jour : 4 décembre 2026.

**Responsable du traitement** : [À compléter : nom de l'éditeur], [À compléter : adresse e-mail de contact]. Pas de délégué à la protection des données (non obligatoire).

Une fiche par traitement. Chaque durée est appliquée par le code ; la colonne « Preuve » renvoie au fichier qui le fait et au test qui le vérifie (`serveur/tests/api.test.ts`).

---

## Fiche 1 · Comptes visiteurs (et sessions de connexion)

| Rubrique | Contenu |
|---|---|
| Finalité | Permettre au visiteur qui le demande de retrouver ses réglages d'accessibilité, sa progression, ses favoris et son billet souvenir ; le garder connecté. |
| Base légale | Exécution du service demandé (art. 6.1.b). Le compte est facultatif : toute la visite reste possible sans. |
| Personnes concernées | Visiteurs qui créent un compte. |
| Données | E-mail (obligatoire) ; empreinte scrypt du mot de passe (obligatoire) ; prénom (facultatif) ; réglages d'accessibilité ; étapes et faits vus, dernier fait ; favoris ; dates de création, de modification et de dernière visite (`actif_le`) ; sessions : empreinte SHA-256 du jeton, dates d'ouverture et d'expiration. |
| Données exclues | Réponses au questionnaire de besoins (jamais envoyées : elles pourraient révéler une donnée de santé) ; date de chaque pièce vue (colonne `vue_le` supprimée, migration 3 : elle n'était lue nulle part). |
| Destinataires | Administrateurs du serveur ; sous-traitant : l'hébergeur (fiche 4). |
| Transferts hors UE | Aucun prévu (hébergeur UE exigé). [À compléter si l'hébergeur retenu est hors UE] |
| Durées | Compte : jusqu'à sa suppression par le visiteur, sinon 2 ans après la dernière visite (`MUSEE_INACTIVITE_JOURS`, 730). Session : 30 jours après la dernière visite, effacée à la déconnexion. |
| Sécurité | scrypt (N = 2^15) ; leurre à temps constant ; cookie `HttpOnly`, `SameSite=Lax`, `Secure` + `__Host-` en HTTPS ; jeton renouvelé à chaque connexion ; contrôle d'origine (CSRF) ; corps JSON seulement, 16 Kio ; requêtes SQL paramétrées ; base hors du dossier public et exclue de Git. |
| Droits | Accès et portabilité : « Télécharger mes données » (`GET /api/moi/export`, complet, sessions comprises) ; rectification : « Modifier mes informations » (`PATCH /api/moi`, mot de passe exigé pour l'e-mail) ; effacement : « Supprimer mon compte » (cascade). |
| Preuve | `serveur/src/base.ts` (`purgerComptesInactifs`, `purgerSessions`), `serveur/src/principal.ts` (purge toutes les heures) ; tests « un compte sans visite depuis 2 ans est supprimé… », « export complet… », « RGPD, rectification… », « minimisation… ». |

**Variante sans serveur** (hébergement statique) : le compte reste dans le `localStorage` du navigateur du visiteur, mot de passe haché avec PBKDF2. Le musée ne reçoit rien ; les comptes sans visite depuis 2 ans sont effacés du navigateur au chargement (`site/compte.js`, `entretenirComptesLocaux`).

## Fiche 2 · Protection contre les essais de mot de passe (limitation de débit)

| Rubrique | Contenu |
|---|---|
| Finalité | Ralentir les attaques par force brute et le spam d'inscriptions. |
| Base légale | Intérêt légitime : sécurité des comptes (art. 6.1.f). Droit d'opposition (art. 21). |
| Personnes concernées | Tout visiteur qui appelle l'API des comptes. |
| Données | Adresse IP ; adresse e-mail visée par une tentative de connexion ; compteur. |
| Destinataires | Aucun : mémoire vive du processus. |
| Transferts hors UE | Aucun. |
| Durées | Jamais écrites sur disque ; oubliées dès que le compteur est revenu à zéro (quelques minutes), vérification toutes les heures ; 10 000 clés au plus. |
| Sécurité | Rien n'est persisté ; perdu au redémarrage. |
| Preuve | `serveur/src/limiteur.ts` (`purger`), `Api.purger` ; test « la limitation de débit oublie les adresses… ». |

## Fiche 3 · Journal technique du serveur

| Rubrique | Contenu |
|---|---|
| Finalité | Détecter les pannes et les erreurs. |
| Base légale | Intérêt légitime : faire fonctionner le service (art. 6.1.f). |
| Personnes concernées | Visiteurs qui appellent l'API des comptes. |
| Données | Méthode, chemin, statut, durée ; numéro interne du compte à sa création et à sa suppression. Jamais d'IP, d'e-mail, de mot de passe, de jeton ni de texte saisi. |
| Destinataires | Administrateurs ; l'hébergeur qui stocke la sortie d'erreur (stderr). |
| Transferts hors UE | Aucun prévu. |
| Durées | 6 mois au plus : **à régler chez l'hébergeur** (rotation des journaux), le serveur écrit seulement sur stderr. |
| Preuve | `serveur/src/journal.ts`, `serveur/src/api.ts` (`journal.info('api', …)`). |

## Fiche 4 · Hébergement du site

| Rubrique | Contenu |
|---|---|
| Finalité | Transmettre les pages, images et vidéos aux navigateurs. |
| Base légale | Intérêt légitime : rendre le site accessible (art. 6.1.f). |
| Personnes concernées | Tous les visiteurs. |
| Données | Adresse IP, date, page demandée, navigateur (journaux d'accès de l'hébergeur). |
| Destinataires | [À compléter : nom de l'hébergeur], sous-traitant (art. 28) : conditions d'utilisation et accord de traitement des données (DPA) à conserver. |
| Transferts hors UE | [À compléter : pays de stockage ; si hors UE, garantie (Data Privacy Framework, clauses contractuelles types)] |
| Durées | [À compléter : durée des journaux d'accès de l'hébergeur] |
| Sécurité | HTTPS obligatoire en ligne (`MUSEE_COOKIE_SECURISE=1`, qui active aussi `Strict-Transport-Security`). |

## Fiche 5 · Serveur MCP du catalogue (s'il est déployé en HTTP)

| Rubrique | Contenu |
|---|---|
| Finalité | Permettre à des assistants IA de lire le catalogue public des 100 faits (lecture seule). |
| Base légale | Intérêt légitime : sécurité du service (art. 6.1.f), pour la limitation de débit. |
| Personnes concernées | Détenteurs du jeton d'accès (`MUSEE_MCP_JETON`) : l'équipe et ses clients IA, pas les visiteurs du musée. |
| Données | Adresse IP du client, en mémoire, pour la limitation de débit. Le journal (`mcp/src/journal.ts`) n'écrit ni IP ni argument saisi. |
| Destinataires | Aucun. |
| Durées | Mémoire vive seulement, 10 000 clés au plus (les plus anciennes oubliées d'abord). Amélioration possible : la même purge que `serveur/src/limiteur.ts`. |

---

## Ce qui n'est pas un traitement du musée

- **Questionnaire de besoins** : traité uniquement dans la page ; rien n'est envoyé ni enregistré, sauf les réglages qui en découlent (fiche 1).
- **Lecture à voix haute** : synthèse vocale du navigateur ; le musée choisit de préférence une voix installée sur l'appareil (`site/visite-compte.js`). Une voix « en ligne » est un choix du navigateur, qui envoie alors un texte public à son éditeur.
- **Mesure d'audience** : aucune (choix de l'équipe, 4 décembre 2026).
