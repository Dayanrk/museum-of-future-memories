// Protections de l'étape 4 : moindre privilège imposé par Node, jeton HTTP facultatif
// (critères 13, 17, 20, 22).

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SourceCatalogue } from '../src/catalogue.ts';
import { creerServeurHttp } from '../src/http.ts';
import type { OptionsHttp } from '../src/http.ts';
import { BASE, FAITS_TEST, ICI } from './aide.ts';

const RACINE_MCP = path.resolve(ICI, '..');
const STDIO = path.join(RACINE_MCP, 'src', 'stdio.ts');
// Les mêmes droits que « npm start » : lire le code du serveur et le catalogue, rien d'autre.
const DROITS = ['--permission', `--allow-fs-read=${RACINE_MCP}`, `--allow-fs-read=${FAITS_TEST}`];

/** Envoie des messages au serveur stdio et garde stdin ouvert jusqu'à la réponse attendue. */
async function dialoguer(droits: string[], idAttendu: number, ...messages: unknown[]) {
    const enfant = spawn(process.execPath, [...droits, STDIO], { env: { ...process.env, MUSEE_FAITS: FAITS_TEST } });
    let sortie = '';
    enfant.stdout.on('data', (d) => (sortie += d));
    for (const m of messages) enfant.stdin.write(JSON.stringify(m) + '\n');
    const debut = Date.now();
    while (!sortie.includes(`"id":${idAttendu}`) && Date.now() - debut < 10_000) await new Promise((r) => setTimeout(r, 20));
    enfant.stdin.end();
    await new Promise((fini) => enfant.on('exit', fini));
    return sortie
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
}

describe('moindre privilège imposé par le runtime (critère 17)', () => {
    it('le serveur fonctionne avec la seule permission de lire son code et le catalogue', async () => {
        const reponses = await dialoguer(
            DROITS,
            2,
            { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
            { jsonrpc: '2.0', method: 'notifications/initialized' },
            { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'musee_chercher_faits', arguments: { mot_cle: 'Higgs' } } }
        );
        const appel = reponses.find((r) => r.id === 2);
        assert.equal(appel?.result?.structuredContent?.total, 1);
    });

    for (const [nom, code] of [
        ['écrire un fichier', "require('fs').writeFileSync(require('os').tmpdir() + '/musee-test.txt', 'x')"],
        ['lire un autre fichier', "require('fs').readFileSync('/etc/hosts')"],
        ['lancer un processus', "require('child_process').execSync('id')"],
        ['ouvrir une connexion réseau', "require('net').connect(80, 'example.com')"]
    ] as const) {
        it(`avec ces droits, un code qui tenterait de ${nom} est arrêté`, () => {
            const r = spawnSync(process.execPath, [...DROITS, '-e', code], { encoding: 'utf8', timeout: 10_000 });
            assert.notEqual(r.status, 0);
            assert.match(r.stderr, /ERR_ACCESS_DENIED|Access to this API has been restricted/);
        });
    }
});

describe('jeton HTTP exigé par défaut (critères 20 et 22)', () => {
    const OPTIONS: OptionsHttp = { hote: '127.0.0.1', port: 0, hotesAutorises: [], originesAutorisees: [], parMinute: 60, rafale: 30 };
    const JETON = 'a'.repeat(16) + 'b'.repeat(16) + 'c'.repeat(8);

    it('refuse de démarrer sans jeton', () => {
        assert.throws(() => creerServeurHttp(OPTIONS, new SourceCatalogue(FAITS_TEST), BASE), /MUSEE_MCP_JETON est obligatoire/);
    });

    it('refuse un jeton trop court au démarrage', () => {
        assert.throws(() => creerServeurHttp({ ...OPTIONS, jeton: 'court' }, new SourceCatalogue(FAITS_TEST), BASE), /32 caractères/);
    });

    it('exige le jeton : 401 sans ou avec un faux, accès avec le bon', async () => {
        const { serveur, gestionnaire } = creerServeurHttp({ ...OPTIONS, jeton: JETON }, new SourceCatalogue(FAITS_TEST), BASE);
        await new Promise<void>((fini) => serveur.listen(0, '127.0.0.1', fini));
        const url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}/mcp`;
        const corps = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
        const entetes = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

        const sans = await fetch(url, { method: 'POST', headers: entetes, body: corps });
        assert.equal(sans.status, 401);
        const faux = await fetch(url, { method: 'POST', headers: { ...entetes, Authorization: 'Bearer ' + 'x'.repeat(40) }, body: corps });
        assert.equal(faux.status, 401);
        const avec = await fetch(url, { method: 'POST', headers: { ...entetes, Authorization: `Bearer ${JETON}` }, body: corps });
        assert.equal(avec.status, 200);
        assert.ok(!(await avec.text()).includes(JETON), 'le jeton n’est jamais renvoyé');

        await gestionnaire.close();
        await new Promise((fini) => serveur.close(fini));
    });
});
