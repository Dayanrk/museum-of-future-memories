// Outils communs aux tests : un client MCP relié au serveur en mémoire, par le même
// createMcpHandler que celui qu'on déploie (aucun port ouvert).

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { SourceCatalogue } from '../src/catalogue.ts';
import type { Limiteur } from '../src/limiteur.ts';
import { creerServeur } from '../src/serveur.ts';

export const ICI = path.dirname(fileURLToPath(import.meta.url));
export const FAITS_TEST = path.join(ICI, 'donnees', 'faits-test.json');
export const FAITS_CASSE = path.join(ICI, 'donnees', 'faits-casse.json');
export const FAITS_REELS = path.resolve(ICI, '../../site/contenu/faits.json');
export const BASE = new URL('https://musee.test/');

export async function connecter(options: { chemin?: string; legacy?: boolean; limiteur?: Limiteur } = {}) {
    const source = new SourceCatalogue(options.chemin ?? FAITS_TEST);
    const gestionnaire = createMcpHandler(() => creerServeur({ source, base: BASE, limiteur: options.limiteur }));
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
        fetch: (url, init) => gestionnaire.fetch(new Request(url, init))
    });
    const client = new Client(
        { name: 'tests', version: '1.0.0' },
        options.legacy ? {} : { versionNegotiation: { mode: { pin: '2026-07-28' } } }
    );
    await client.connect(transport);
    return {
        client,
        source,
        async fermer() {
            await client.close();
            await gestionnaire.close();
        }
    };
}

/** Texte du premier bloc d'un résultat d'outil. */
export function texte(resultat: { content?: unknown }): string {
    const blocs = resultat.content as { type: string; text?: string }[] | undefined;
    return blocs?.find((b) => b.type === 'text')?.text ?? '';
}
