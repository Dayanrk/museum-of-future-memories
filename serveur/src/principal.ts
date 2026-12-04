#!/usr/bin/env node
// Point d'entrée : `npm start` dans serveur/ (ou `node serveur/src/principal.ts`).
// Sert le site et l'API sur http://127.0.0.1:5200 par défaut (voir serveur/README.md).

import { creerApplication } from './app.ts';
import { Base } from './base.ts';
import { lireConfig } from './config.ts';
import { journal } from './journal.ts';

const config = lireConfig();
const base = new Base(config.fichierBase);
const serveur = creerApplication(config, base);

serveur.listen(config.port, config.hote, () => {
    journal.info('demarre', { url: `http://${config.hote}:${config.port}/`, site: config.dossierSite });
    process.stderr.write(`\n  Musée des Souvenirs du Futur → http://${config.hote}:${config.port}/\n\n`);
});

// Durées de conservation (RGPD), appliquées au démarrage puis toutes les heures :
// sessions expirées, comptes sans visite depuis MUSEE_INACTIVITE_JOURS (2 ans par défaut),
// adresses IP et e-mails gardés en mémoire par la limitation de débit.
function purger(): void {
    const { sessions, comptes, cles } = serveur.purger();
    if (sessions || comptes) journal.info('purge', { sessions, comptes_inactifs: comptes, cles_limiteur: cles });
}
purger();
const purge = setInterval(purger, 60 * 60 * 1000);
purge.unref();

function arreter(signal: string): void {
    journal.info('arret', { signal });
    clearInterval(purge);
    serveur.close(() => {
        base.fermer();
        process.exit(0);
    });
    serveur.closeIdleConnections();
    setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', () => arreter('SIGINT'));
process.on('SIGTERM', () => arreter('SIGTERM'));
