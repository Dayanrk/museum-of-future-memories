// Mode Streamable HTTP : exposition, en-têtes, limites (critères 20, 33, 41, 43, 44).

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { SourceCatalogue } from '../src/catalogue.ts';
import { creerServeurHttp } from '../src/http.ts';
import type { OptionsHttp } from '../src/http.ts';
import { Limiteur } from '../src/limiteur.ts';
import { BASE, FAITS_TEST, connecter, texte } from './aide.ts';

const JETON = 'jeton-de-test-'.padEnd(48, 'x');
const OPTIONS: OptionsHttp = { hote: '127.0.0.1', port: 0, hotesAutorises: [], originesAutorisees: [], parMinute: 60, rafale: 30, jeton: JETON };

async function ouvrir(options: Partial<OptionsHttp> = {}) {
    const { serveur, gestionnaire } = creerServeurHttp({ ...OPTIONS, ...options }, new SourceCatalogue(FAITS_TEST), BASE);
    await new Promise<void>((fini) => serveur.listen(0, '127.0.0.1', fini));
    const { port } = serveur.address() as AddressInfo;
    return {
        url: `http://127.0.0.1:${port}`,
        async fermer() {
            await gestionnaire.close();
            await new Promise((fini) => serveur.close(fini));
        }
    };
}

const POST_MCP = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${JETON}` };

describe('serveur HTTP', () => {
    let s: Awaited<ReturnType<typeof ouvrir>>;
    before(async () => (s = await ouvrir()));
    after(async () => s.fermer());

    it('un vrai client se connecte sur /mcp en 2026-07-28 et appelle un outil', async () => {
        const client = new Client({ name: 'tests', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
        await client.connect(new StreamableHTTPClientTransport(new URL(`${s.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${JETON}` } } }));
        const r = await client.callTool({ name: 'musee_chercher_faits', arguments: { mot_cle: 'Higgs' } });
        assert.equal((r.structuredContent as { total: number }).total, 1);
        await client.close();
    });

    it('/sante répond pour la supervision (critère 44)', async () => {
        const r = await fetch(`${s.url}/sante`);
        assert.equal(r.status, 200);
        assert.deepEqual(await r.json(), { etat: 'ok', serveur: 'musee-souvenirs-futur', version: '0.1.0', faits: 7 });
    });

    it('tout autre chemin répond 404', async () => {
        assert.equal((await fetch(`${s.url}/admin`)).status, 404);
    });

    it('Origin inconnue : 403 (critère 20, MUST de la spécification)', async () => {
        const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers: { ...POST_MCP, Origin: 'https://evil.example' }, body: '{}' });
        assert.equal(r.status, 403);
    });

    it('Host inconnu (DNS rebinding) : 403', async () => {
        const { request } = await import('node:http');
        const statut = await new Promise<number>((fini, echec) => {
            const req = request(`${s.url}/mcp`, { method: 'POST', headers: { ...POST_MCP, Host: 'evil.example' } }, (res) => {
                res.resume();
                fini(res.statusCode ?? 0);
            });
            req.on('error', echec);
            req.end('{}');
        });
        assert.equal(statut, 403);
    });

    it('GET et DELETE des clients 2025 : 405 (critère 33)', async () => {
        const auth = { Authorization: `Bearer ${JETON}` };
        assert.equal((await fetch(`${s.url}/mcp`, { headers: { Accept: 'text/event-stream', ...auth } })).status, 405);
        assert.equal((await fetch(`${s.url}/mcp`, { method: 'DELETE', headers: auth })).status, 405);
    });

    it('en-tête Mcp-Method contraire au corps : 400 et code -32020 (critère 33)', async () => {
        const r = await fetch(`${s.url}/mcp`, {
            method: 'POST',
            headers: { ...POST_MCP, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'prompts/list' },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/list',
                params: {
                    _meta: {
                        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                        'io.modelcontextprotocol/clientCapabilities': {},
                        'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }
                    }
                }
            })
        });
        assert.equal(r.status, 400);
        assert.equal(((await r.json()) as { error: { code: number } }).error.code, -32020);
    });

    it('requête trop volumineuse : 413', async () => {
        const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers: POST_MCP, body: 'x'.repeat(70_000) });
        assert.equal(r.status, 413);
    });
});

describe('limitation de débit (critère 43)', () => {
    it('HTTP : au-delà de la rafale, 429 avec Retry-After', async () => {
        const s = await ouvrir({ rafale: 3, parMinute: 1 });
        const statuts: number[] = [];
        for (let i = 0; i < 5; i++) {
            const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers: POST_MCP, body: '{}' });
            statuts.push(r.status);
            if (r.status === 429) assert.ok(Number(r.headers.get('retry-after')) > 0);
            await r.body?.cancel();
        }
        assert.deepEqual(statuts.slice(3), [429, 429]);
        await s.fermer();
    });

    it('stdio : au-delà de la rafale, erreur d’outil qui dit combien attendre', async () => {
        const c = await connecter({ limiteur: new Limiteur(1, 2) });
        const appel = () => c.client.callTool({ name: 'musee_lire_faits', arguments: { numeros: [1] } });
        await appel();
        await appel();
        const refuse = await appel();
        assert.equal(refuse.isError, true);
        assert.match(texte(refuse), /Attends \d+ s/);
        await c.fermer();
    });

    it('le seau se remplit avec le temps', () => {
        const l = new Limiteur(60, 1);
        assert.equal(l.consommer('a', 0).autorise, true);
        assert.equal(l.consommer('a', 0).autorise, false);
        assert.equal(l.consommer('a', 1000).autorise, true);
        assert.equal(l.consommer('b', 0).autorise, true, 'chaque clé a son propre seau');
    });
});

describe('exposition (critère 20)', () => {
    it('refuse d’écouter hors de la machine sans liste de noms d’hôte', () => {
        assert.throws(() => creerServeurHttp({ ...OPTIONS, hote: '0.0.0.0' }, new SourceCatalogue(FAITS_TEST), BASE), /MUSEE_MCP_HOTES_AUTORISES/);
    });

    it('accepte une exposition explicite avec ses noms d’hôte', () => {
        const { serveur } = creerServeurHttp({ ...OPTIONS, hote: '0.0.0.0', hotesAutorises: ['musee.example'] }, new SourceCatalogue(FAITS_TEST), BASE);
        assert.ok(serveur);
    });
});
