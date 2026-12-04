// Conformité au protocole et stabilité du catalogue d'outils
// (critères 16, 27, 28, 30, 31, 32, 40 ; instantané du catalogue validé).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { SourceCatalogue, analyserCatalogue } from '../src/catalogue.ts';
import { creerServeur } from '../src/serveur.ts';
import { BASE, FAITS_CASSE, FAITS_REELS, FAITS_TEST, ICI, connecter, texte } from './aide.ts';

const INSTANTANE = path.join(ICI, 'catalogue-outils.json');
const STDIO = path.resolve(ICI, '../src/stdio.ts');
const TRACEPARENT = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
const META = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': { name: 'tests', version: '1' }
};

/** Requête 2026-07-28 brute, pour lire les champs que le client SDK absorbe (resultType, ttlMs…). */
async function brut(methode: string, params: Record<string, unknown> = {}) {
    const gestionnaire = createMcpHandler(() => creerServeur({ source: new SourceCatalogue(FAITS_TEST), base: BASE }));
    const reponse = await gestionnaire.fetch(
        new Request('http://test.local/mcp', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': '2026-07-28',
                'Mcp-Method': methode,
                ...(typeof params.name === 'string' ? { 'Mcp-Name': params.name } : {}),
                ...(typeof params.uri === 'string' ? { 'Mcp-Name': params.uri } : {})
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: methode, params: { ...params, _meta: META } })
        })
    );
    const corps = (await reponse.json()) as { result: Record<string, unknown> };
    await gestionnaire.close();
    return corps.result;
}

describe('révisions du protocole (critères 27 et 28)', () => {
    it('un client 2026-07-28 se connecte en ère moderne', async () => {
        const c = await connecter();
        assert.equal(c.client.getProtocolEra(), 'modern');
        await c.fermer();
    });

    it('un client 2025-11-25 (initialize) est servi aussi', async () => {
        const c = await connecter({ legacy: true });
        assert.equal(c.client.getProtocolEra(), 'legacy');
        const r = await c.client.callTool({ name: 'musee_lire_faits', arguments: { numeros: [1] } });
        assert.equal(r.isError ?? false, false);
        await c.fermer();
    });

    it('server/discover annonce exactement les capacités implémentées (critère 30)', async () => {
        const r = await brut('server/discover');
        assert.deepEqual(r.capabilities, {
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false }
        });
        assert.deepEqual(r.supportedVersions, ['2026-07-28']);
        assert.equal(r.resultType, 'complete');
    });

    it('chaque résultat porte resultType, et les listes des indications de cache (critère 31)', async () => {
        const liste = await brut('tools/list');
        assert.equal(liste.resultType, 'complete');
        assert.equal(liste.ttlMs, 3_600_000);
        assert.equal(liste.cacheScope, 'public');
        const appel = await brut('tools/call', { name: 'musee_lire_faits', arguments: { numeros: [1] } });
        assert.equal(appel.resultType, 'complete');
        const lecture = await brut('resources/read', { uri: 'musee://plan' });
        assert.equal(lecture.ttlMs, 60_000);
    });
});

describe('catalogue d’outils (critères 2, 3, 9, 16, 31)', () => {
    it('est identique à l’instantané validé (toute dérive repasse par l’utilisateur)', async () => {
        const c = await connecter();
        const { tools } = await c.client.listTools();
        const actuel = tools.map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            annotations: t.annotations,
            inputSchema: t.inputSchema,
            outputSchema: t.outputSchema
        }));
        if (process.env.MAJ_INSTANTANE === '1') await writeFile(INSTANTANE, JSON.stringify(actuel, null, 2) + '\n');
        const attendu = JSON.parse(await readFile(INSTANTANE, 'utf8'));
        assert.deepEqual(actuel, attendu);
        await c.fermer();
    });

    it('liste stable et ordonnée d’un appel à l’autre', async () => {
        const a = await connecter();
        const b = await connecter();
        assert.deepEqual(await a.client.listTools(), await b.client.listTools());
        await a.fermer();
        await b.fermer();
    });

    it('noms préfixés, en ASCII, 64 caractères au plus, et annotations complètes', async () => {
        const c = await connecter();
        const { tools } = await c.client.listTools();
        assert.equal(tools.length, 3);
        for (const t of tools) {
            assert.match(t.name, /^musee_[a-z_]{1,58}$/);
            assert.ok(t.title, `${t.name} a un titre`);
            assert.deepEqual(t.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
            assert.equal((t.inputSchema as { additionalProperties?: boolean }).additionalProperties, false);
        }
        await c.fermer();
    });

    it('aucune instruction cachée ni caractère invisible dans les métadonnées (critère 15)', async () => {
        const c = await connecter();
        const { tools } = await c.client.listTools();
        const metadonnees = JSON.stringify(tools);
        assert.doesNotMatch(metadonnees, /[​-‏‪-‮⁦-⁩]/);
        assert.doesNotMatch(metadonnees, /<[a-z!]/i, 'pas de balise HTML ou de commentaire');
        // Tout identifiant cité dans une description est un outil de ce serveur ou un champ de ses schémas.
        const connus = new Set<string>(tools.map((t) => t.name));
        const collecter = (schema: unknown): void => {
            if (!schema || typeof schema !== 'object') return;
            for (const [cle, valeur] of Object.entries(schema as Record<string, unknown>)) {
                if (cle === 'properties' && valeur && typeof valeur === 'object') Object.keys(valeur).forEach((k) => connus.add(k));
                collecter(valeur);
            }
        };
        tools.forEach((t) => {
            collecter(t.inputSchema);
            collecter(t.outputSchema);
        });
        for (const t of tools) {
            const identifiants = (t.description ?? '').match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
            for (const nom of identifiants) assert.ok(connus.has(nom), `${t.name} cite « ${nom} », inconnu de ce serveur`);
        }
        await c.fermer();
    });
});

describe('lecture du catalogue (critères 14 et 8)', () => {
    it('écarte les entrées invalides et garde les autres', async () => {
        const faits = analyserCatalogue(await readFile(FAITS_TEST, 'utf8'));
        assert.deepEqual(faits.map((f) => f.numero), [1, 2, 3, 4, 40, 65, 100]);
    });

    it('le vrai catalogue du site se lit en entier', async () => {
        const faits = analyserCatalogue(await readFile(FAITS_REELS, 'utf8'));
        assert.equal(faits.length, 100);
        assert.ok(faits.every((f) => ['Planète', 'Santé', 'Sciences', 'Technologies & IA'].includes(f.theme)));
        assert.ok(faits.every((f) => ['Rez-de-chaussée', '1er étage', '2e étage'].includes(f.etage)));
    });

    it('fichier illisible au démarrage : message clair, sans détail technique', async () => {
        const c = await connecter({ chemin: FAITS_CASSE });
        const r = await c.client.callTool({ name: 'musee_lire_faits', arguments: { numeros: [1] } });
        assert.equal(r.isError, true);
        assert.equal(texte(r), 'Le catalogue du musée est momentanément illisible (mise à jour en cours). Réessaie dans quelques secondes.');
        await c.fermer();
    });

    it('fichier cassé pendant une mise à jour : la dernière version valide est servie', async () => {
        const dossier = await mkdtemp(path.join(os.tmpdir(), 'musee-'));
        const chemin = path.join(dossier, 'faits.json');
        await copyFile(FAITS_TEST, chemin);
        const c = await connecter({ chemin });
        const avant = await c.client.callTool({ name: 'musee_lire_faits', arguments: { numeros: [1] } });
        assert.equal(avant.isError ?? false, false);
        await writeFile(chemin, '{"faits": [');
        const pendant = await c.client.callTool({ name: 'musee_lire_faits', arguments: { numeros: [1] } });
        assert.equal(pendant.isError ?? false, false);
        await c.fermer();
    });
});

describe('transport stdio (critère 32) et traces (critère 40)', () => {
    let lignesSortie: string[] = [];
    let erreurs = '';
    let code: number | null = null;

    before(async () => {
        const enfant = spawn(process.execPath, [STDIO], {
            env: { ...process.env, MUSEE_FAITS: FAITS_TEST, MUSEE_OTEL: 'console' },
            stdio: ['pipe', 'pipe', 'pipe']
        });
        let sortie = '';
        enfant.stdout.on('data', (d) => (sortie += d));
        enfant.stderr.on('data', (d) => (erreurs += d));
        const envoyer = (m: unknown) => enfant.stdin.write(JSON.stringify(m) + '\n');
        envoyer({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'tests', version: '1' } }
        });
        envoyer({ jsonrpc: '2.0', method: 'notifications/initialized' });
        envoyer({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'musee_lire_faits', arguments: { numeros: [65] }, _meta: { traceparent: TRACEPARENT } } });
        // Attend la réponse au tools/call, puis ferme stdin comme le ferait l'hôte.
        await new Promise<void>((fini) => {
            const t = setInterval(() => {
                if (sortie.includes('"id":2')) {
                    clearInterval(t);
                    fini();
                }
            }, 20);
        });
        enfant.stdin.end();
        code = await new Promise((fini) => {
            const minuteur = setTimeout(() => {
                enfant.kill();
                fini(-1);
            }, 5000);
            enfant.on('exit', (c) => {
                clearTimeout(minuteur);
                fini(c);
            });
        });
        lignesSortie = sortie.split('\n').filter(Boolean);
    });

    it('stdout ne contient que des messages JSON-RPC, un par ligne', () => {
        assert.ok(lignesSortie.length >= 2);
        for (const ligne of lignesSortie) {
            const message = JSON.parse(ligne);
            assert.equal(message.jsonrpc, '2.0');
            assert.ok('result' in message || 'error' in message, 'le serveur n’émet que des réponses');
        }
    });

    it('les journaux vont sur stderr, en JSON', () => {
        const lignes = erreurs.split('\n').filter(Boolean);
        assert.ok(lignes.some((l) => JSON.parse(l).evt === 'demarrage'));
        assert.ok(lignes.some((l) => JSON.parse(l).evt === 'appel_outil'));
    });

    it('le serveur s’arrête quand l’hôte ferme stdin', () => {
        assert.equal(code, 0);
    });

    it('avec MUSEE_OTEL=console, un span par appel, rattaché au traceparent, sans les arguments', () => {
        const spans = erreurs
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l))
            .filter((l) => l.evt === 'span');
        const appel = spans.find((s) => s.nom === 'tools/call musee_lire_faits');
        assert.ok(appel, `span tools/call trouvé parmi : ${spans.map((s) => s.nom).join(', ')}`);
        assert.equal(appel.attributs['mcp.method.name'], 'tools/call');
        assert.equal(appel.trace, '0af7651916cd43dd8448eb211c80319c', 'rattaché à la trace envoyée par le client');
        assert.equal(appel.parent, 'b7ad6b7169203331');
        assert.ok(!JSON.stringify(appel.attributs).includes('"numeros"'), 'les arguments ne sont pas enregistrés');
    });
});

after(() => undefined);
