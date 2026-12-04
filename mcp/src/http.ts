#!/usr/bin/env node
// Point d'entrée Streamable HTTP, prêt pour le jour où le site sera en ligne.
//
// Par défaut, il n'écoute que sur 127.0.0.1 et exige un jeton (MUSEE_MCP_JETON), même
// en local (critère 20). Pour l'exposer, il faut aussi donner explicitement les noms
// d'hôte acceptés (protection contre le DNS rebinding) et, si un navigateur doit
// l'appeler, les origines acceptées.
//
// Le transport lui-même (un seul endpoint POST, en-têtes MCP vérifiés, 202 pour les
// notifications, 405 aux GET/DELETE des clients 2025) est géré par le SDK officiel
// (createMcpHandler) ; ce fichier ajoute ce que le SDK laisse à l'hébergeur :
// contrôle Host/Origin, limitation de débit, taille des requêtes, délais, santé.

import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
    hostHeaderValidation,
    localhostHostValidation,
    localhostOriginValidation,
    originValidation,
    toNodeHandler
} from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { SourceCatalogue, urlSite } from './catalogue.ts';
import { journal } from './journal.ts';
import { Limiteur, entierEnv } from './limiteur.ts';
import { NOM_SERVEUR, VERSION_SERVEUR, creerServeur } from './serveur.ts';
import { activerTelemetrie } from './telemetrie.ts';

const TAILLE_MAX_REQUETE = 64 * 1024; // nos requêtes font quelques centaines d'octets
const CHEMIN_MCP = '/mcp';
const BOUCLE_LOCALE = new Set(['127.0.0.1', '::1', 'localhost']);

const liste = (nom: string) =>
    (process.env[nom] ?? '')
        .split(',')
        .map((valeur) => valeur.trim())
        .filter(Boolean);

function repondreJson(res: ServerResponse, statut: number, corps: unknown, entetes: Record<string, string> = {}): void {
    res.writeHead(statut, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...entetes });
    res.end(JSON.stringify(corps));
}

function erreurJsonRpc(code: number, message: string) {
    return { jsonrpc: '2.0', error: { code, message }, id: null };
}

const empreinte = (valeur: string) => createHash('sha256').update(valeur).digest();

function jetonValide(entete: string | undefined, attendu: Buffer): boolean {
    const recu = /^Bearer (.+)$/.exec(entete ?? '')?.[1];
    return recu !== undefined && timingSafeEqual(empreinte(recu), attendu);
}

export interface OptionsHttp {
    hote: string;
    port: number;
    hotesAutorises: string[];
    originesAutorisees: string[];
    parMinute: number;
    rafale: number;
    /** Jeton exigé dans Authorization: Bearer. Obligatoire. Jamais journalisé. */
    jeton?: string;
}

export function lireOptionsHttp(): OptionsHttp {
    return {
        hote: process.env.MUSEE_MCP_HOTE || '127.0.0.1',
        port: entierEnv('MUSEE_MCP_PORT', 8787),
        hotesAutorises: liste('MUSEE_MCP_HOTES_AUTORISES'),
        originesAutorisees: liste('MUSEE_MCP_ORIGINES_AUTORISEES'),
        parMinute: entierEnv('MUSEE_APPELS_PAR_MINUTE', 120),
        rafale: entierEnv('MUSEE_RAFALE', 40),
        jeton: process.env.MUSEE_MCP_JETON || undefined
    };
}

/** Construit le serveur HTTP sans l'ouvrir (les tests l'ouvrent sur un port libre). */
export function creerServeurHttp(options: OptionsHttp, source = new SourceCatalogue(), base = urlSite()) {
    const local = BOUCLE_LOCALE.has(options.hote);
    if (!local && options.hotesAutorises.length === 0) {
        throw new Error(
            `Écoute sur ${options.hote} refusée : donne les noms d'hôte publics acceptés dans MUSEE_MCP_HOTES_AUTORISES ` +
                '(protection contre le DNS rebinding).'
        );
    }
    const verifierHote = options.hotesAutorises.length > 0 ? hostHeaderValidation(options.hotesAutorises) : localhostHostValidation();
    const verifierOrigine =
        options.originesAutorisees.length > 0 ? originValidation(options.originesAutorisees) : localhostOriginValidation();

    // Jeton exigé par défaut (critère 20, décision de l'utilisateur du 4 décembre 2026).
    if (!options.jeton) {
        throw new Error('MUSEE_MCP_JETON est obligatoire en HTTP. Génère-le par exemple avec : openssl rand -hex 32');
    }
    if (options.jeton.length < 32) {
        throw new Error('MUSEE_MCP_JETON doit faire au moins 32 caractères (par exemple : openssl rand -hex 32).');
    }
    const empreinteJeton = empreinte(options.jeton);
    const limiteur = new Limiteur(options.parMinute, options.rafale);
    const gestionnaire = createMcpHandler(() => creerServeur({ source, base }), {
        onerror: (erreur) => journal.warn('requete_rejetee', { detail: erreur.message })
    });
    const versNode = toNodeHandler(gestionnaire);

    const serveur = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        const debut = performance.now();
        res.on('finish', () => {
            journal.info('requete_http', {
                methode: req.method,
                chemin: (req.url ?? '').split('?')[0],
                statut: res.statusCode,
                duree_ms: Math.round(performance.now() - debut)
            });
        });

        const chemin = (req.url ?? '/').split('?')[0];
        if (chemin === '/sante' && req.method === 'GET') {
            try {
                const catalogue = await source.lire();
                repondreJson(res, 200, { etat: 'ok', serveur: NOM_SERVEUR, version: VERSION_SERVEUR, faits: catalogue.faits.length });
            } catch {
                repondreJson(res, 503, { etat: 'catalogue_illisible' });
            }
            return;
        }
        if (chemin !== CHEMIN_MCP) {
            repondreJson(res, 404, { erreur: `Rien ici. Le serveur MCP répond sur ${CHEMIN_MCP}.` });
            return;
        }

        // Host et Origin : réponse 403 en cas de refus (critère 20, MUST de la spécification pour Origin).
        if (!verifierHote(req, res) || !verifierOrigine(req, res)) return;

        // Jeton exigé (MUSEE_MCP_JETON), même en local. Comparaison à temps constant.
        if (!jetonValide(req.headers.authorization, empreinteJeton)) {
            repondreJson(res, 401, erreurJsonRpc(-32001, 'Jeton manquant ou invalide : envoie « Authorization: Bearer <jeton> ».'), {
                'WWW-Authenticate': 'Bearer realm="musee-souvenirs-futur"'
            });
            return;
        }

        const decision = limiteur.consommer(req.socket.remoteAddress ?? 'inconnu');
        if (!decision.autorise) {
            repondreJson(res, 429, erreurJsonRpc(-32000, `Trop de requêtes. Réessaie dans ${decision.attendre} s.`), {
                'Retry-After': String(decision.attendre)
            });
            return;
        }

        const longueur = Number(req.headers['content-length'] ?? 0);
        if (Number.isFinite(longueur) && longueur > TAILLE_MAX_REQUETE) {
            repondreJson(res, 413, erreurJsonRpc(-32600, `Requête trop volumineuse (maximum ${TAILLE_MAX_REQUETE} octets).`));
            return;
        }

        try {
            await versNode(req, res);
        } catch (erreur) {
            journal.error('erreur_http', { detail: erreur instanceof Error ? erreur.stack : String(erreur) });
            if (!res.headersSent) repondreJson(res, 500, erreurJsonRpc(-32603, 'Erreur interne du serveur.'));
            else res.end();
        }
    });

    // Délais (critère 41) : une requête lente ou à moitié envoyée ne bloque pas le serveur.
    serveur.headersTimeout = 10_000;
    serveur.requestTimeout = 15_000;
    serveur.keepAliveTimeout = 5_000;

    return { serveur, gestionnaire };
}

async function principal(): Promise<void> {
    await activerTelemetrie();
    const options = lireOptionsHttp();
    const { serveur, gestionnaire } = creerServeurHttp(options);
    serveur.listen(options.port, options.hote, () => {
        journal.info('demarrage', {
            serveur: NOM_SERVEUR,
            version: VERSION_SERVEUR,
            transport: 'streamable-http',
            adresse: `http://${options.hote.includes(':') ? `[${options.hote}]` : options.hote}:${options.port}${CHEMIN_MCP}`
        });
    });
    const arreter = async () => {
        await gestionnaire.close();
        serveur.close(() => process.exit(0));
    };
    process.on('SIGINT', () => void arreter());
    process.on('SIGTERM', () => void arreter());
}

if (import.meta.main) {
    principal().catch((erreur) => {
        journal.error('demarrage_impossible', { detail: erreur instanceof Error ? erreur.message : String(erreur) });
        process.exit(1);
    });
}
