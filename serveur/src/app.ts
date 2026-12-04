// Le serveur HTTP : /api/… pour les comptes, tout le reste pour les fichiers du site.
// Même origine pour les deux : le cookie de session suffit, sans CORS.

import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { Api, LIMITES_PAR_DEFAUT } from './api.ts';
import type { Limites } from './api.ts';
import type { Base } from './base.ts';
import type { Config } from './config.ts';
import { journal } from './journal.ts';
import { servirStatique } from './statique.ts';

/** Le serveur HTTP, plus la purge des données arrivées au bout de leur durée de conservation. */
export type ServeurMusee = Server & { purger: Api['purger'] };

export function creerApplication(config: Config, base: Base, limites: Limites = LIMITES_PAR_DEFAUT): ServeurMusee {
    const api = new Api(base, config, limites);
    const enTetesStatiques = { hsts: config.cookieSecurise };

    const serveur = createServer(async (req, res) => {
        let chemin = '/';
        try {
            chemin = new URL(req.url ?? '/', 'http://musee.invalid').pathname;
        } catch {
            res.writeHead(400).end();
            return;
        }
        try {
            if (chemin === '/api' || chemin.startsWith('/api/')) await api.traiter(req, res, chemin);
            else await servirStatique(req, res, config.dossierSite, chemin, enTetesStatiques);
        } catch (erreur) {
            journal.error('erreur_interne', { chemin, message: erreur instanceof Error ? erreur.message : String(erreur) });
            if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Erreur interne.');
        }
    });

    // une requête lente ou bloquée ne garde pas une connexion indéfiniment
    serveur.headersTimeout = 15_000;
    serveur.requestTimeout = 30_000;
    serveur.keepAliveTimeout = 5_000;
    return Object.assign(serveur, { purger: (maintenant?: number) => api.purger(maintenant) });
}
