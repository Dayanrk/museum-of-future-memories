// Réglages du serveur, lus dans l'environnement (aucun fichier de configuration).

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = resolve(ICI, '..', '..');

export interface Config {
    hote: string;
    port: number;
    /** Dossier du site statique (HTML, CSS, JS, images). */
    dossierSite: string;
    /** Fichier SQLite des comptes, ou « :memory: » (tests). */
    fichierBase: string;
    /** Cookie de session réservé à HTTPS. À activer dès que le site est en ligne. */
    cookieSecurise: boolean;
    dureeSessionJours: number;
    /** Un compte sans aucune visite pendant ce nombre de jours est supprimé (RGPD, limitation de la conservation). */
    inactiviteJours: number;
    /** Origines acceptées en plus de celle du site (même hôte) pour les requêtes qui écrivent. */
    originesAutorisees: string[];
    /** Le serveur est derrière un reverse proxy : l'adresse du client est lue dans X-Forwarded-For. */
    derriereProxy: boolean;
}

function entier(env: NodeJS.ProcessEnv, nom: string, defaut: number): number {
    const brut = env[nom];
    if (brut === undefined || brut === '') return defaut;
    const valeur = Number(brut);
    if (!Number.isInteger(valeur) || valeur < 0) {
        throw new Error(`La variable ${nom} doit être un entier positif (reçu : « ${brut} »).`);
    }
    return valeur;
}

const oui = (valeur: string | undefined) => valeur === '1' || valeur === 'true' || valeur === 'oui';

export function lireConfig(env: NodeJS.ProcessEnv = process.env): Config {
    return {
        hote: env.MUSEE_HOTE || '127.0.0.1',
        port: entier(env, 'MUSEE_PORT', 5200),
        dossierSite: resolve(env.MUSEE_SITE || resolve(RACINE, 'site')),
        fichierBase: env.MUSEE_BASE || resolve(RACINE, 'serveur', 'donnees', 'musee.sqlite'),
        cookieSecurise: oui(env.MUSEE_COOKIE_SECURISE),
        dureeSessionJours: entier(env, 'MUSEE_SESSION_JOURS', 30) || 30,
        inactiviteJours: entier(env, 'MUSEE_INACTIVITE_JOURS', 730) || 730,
        originesAutorisees: (env.MUSEE_ORIGINES_AUTORISEES ?? '')
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean),
        derriereProxy: oui(env.MUSEE_DERRIERE_PROXY)
    };
}
