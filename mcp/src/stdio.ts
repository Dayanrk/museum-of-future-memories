#!/usr/bin/env node
// Point d'entrée stdio : le serveur est lancé par l'hôte (Claude Desktop, Claude Code…)
// comme processus enfant. stdout ne transporte que les messages MCP ; tout le reste
// va sur stderr (critère 32). Le serveur s'arrête quand l'hôte ferme stdin.
//
// Les clients 2025-11-25 sont servis aussi : serveStdio choisit la révision à
// l'ouverture de la connexion (option legacy: 'serve' par défaut, critère 28).

import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { SourceCatalogue, urlSite } from './catalogue.ts';
import { journal } from './journal.ts';
import { Limiteur, entierEnv } from './limiteur.ts';
import { NOM_SERVEUR, VERSION_SERVEUR, creerServeur } from './serveur.ts';
import { activerTelemetrie } from './telemetrie.ts';

try {
    await activerTelemetrie();
    const source = new SourceCatalogue();
    const base = urlSite();
    const limiteur = new Limiteur(entierEnv('MUSEE_APPELS_PAR_MINUTE', 120), entierEnv('MUSEE_RAFALE', 40));

    const poignee = serveStdio(() => creerServeur({ source, base, limiteur }));
    journal.info('demarrage', { serveur: NOM_SERVEUR, version: VERSION_SERVEUR, transport: 'stdio', catalogue: source.chemin });

    const arreter = () => {
        void poignee.close().then(() => process.exit(0));
    };
    process.on('SIGINT', arreter);
    process.on('SIGTERM', arreter);
} catch (erreur) {
    journal.error('demarrage_impossible', { detail: erreur instanceof Error ? erreur.message : String(erreur) });
    process.exit(1);
}
