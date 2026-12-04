// Tests de bout en bout avec de vrais clients MCP, contre le vrai site.
//
//  1. Démarre le site : le backend du musée (serveur/) s'il existe, sinon un serveur
//     statique, sur un port libre et avec une base en mémoire (rien n'est écrit).
//  2. Démarre le serveur MCP en HTTP (jeton) ; le mode stdio est lancé par chaque client.
//  3. Clients : l'Inspector officiel (CLI) en stdio et en HTTP, puis Claude Code en stdio
//     et en HTTP avec une vraie question.
//  4. Vérifie que les liens et les images renvoyés par le MCP s'ouvrent sur le site (200).
//
// Usage : node tests/clients-reels.ts [--sans-agent]   (sans Claude Code : aucun token consommé)

import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE_MCP = path.resolve(ICI, '..');
const DEPOT = path.resolve(RACINE_MCP, '..');
const FAITS = path.join(DEPOT, 'site', 'contenu', 'faits.json');
const INSPECTOR = '@modelcontextprotocol/inspector@2.17.0';
const SANS_AGENT = process.argv.includes('--sans-agent');

const resultats: { test: string; ok: boolean; detail: string }[] = [];
const noter = (test: string, ok: boolean, detail = '') => {
    resultats.push({ test, ok, detail });
    process.stderr.write(`${ok ? '✔' : '✖'} ${test}${detail ? ` — ${detail}` : ''}\n`);
};

function portLibre(): Promise<number> {
    return new Promise((fini) => {
        const s = createServer();
        s.listen(0, '127.0.0.1', () => {
            const port = (s.address() as { port: number }).port;
            s.close(() => fini(port));
        });
    });
}

async function attendre(url: string, essais = 100): Promise<boolean> {
    for (let i = 0; i < essais; i++) {
        try {
            if ((await fetch(url)).ok) return true;
        } catch {
            /* pas encore prêt */
        }
        await new Promise((r) => setTimeout(r, 100));
    }
    return false;
}

const processus: ChildProcess[] = [];
function lancer(commande: string, args: string[], env: Record<string, string>, cwd = DEPOT) {
    const p = spawn(commande, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
    processus.push(p);
    return p;
}

const STDIO = ['--permission', `--allow-fs-read=${RACINE_MCP}`, `--allow-fs-read=${FAITS}`, path.join(RACINE_MCP, 'src', 'stdio.ts')];

function inspector(cible: string[], methode: string[], entetes: string[] = [], env: Record<string, string> = {}) {
    const r = spawnSync('npx', ['-y', INSPECTOR, '--cli', ...cible, ...entetes, ...methode], {
        encoding: 'utf8',
        timeout: 60_000,
        env: { ...process.env, ...env }
    });
    try {
        return JSON.parse(r.stdout);
    } catch {
        return { erreur: (r.stderr || r.stdout).slice(-300) };
    }
}

async function agent(question: string, configMcp: object, dossier: string) {
    const fichier = path.join(dossier, `mcp-${randomBytes(4).toString('hex')}.json`);
    await writeFile(fichier, JSON.stringify(configMcp));
    const outils = ['musee_chercher_faits', 'musee_lire_faits', 'musee_proposer_parcours'].map((n) => `mcp__musee__${n}`);
    const r = spawnSync(
        'claude',
        ['-p', question, '--mcp-config', fichier, '--strict-mcp-config', '--tools', '', '--allowedTools', ...outils,
            '--model', 'sonnet', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--setting-sources', ''],
        { cwd: dossier, encoding: 'utf8', timeout: 180_000 }
    );
    let reponse = '';
    const appels: string[] = [];
    let erreurs = 0;
    for (const ligne of r.stdout.split('\n').filter(Boolean)) {
        try {
            const evt = JSON.parse(ligne);
            for (const b of evt.message?.content ?? []) {
                if (b.type === 'tool_use') appels.push(b.name.replace('mcp__musee__', ''));
                if (b.type === 'tool_result' && b.is_error) erreurs++;
            }
            if (evt.type === 'result') reponse = evt.result ?? '';
        } catch {
            /* ligne non JSON */
        }
    }
    return { reponse, appels, erreurs };
}

async function verifierLiens(urls: string[], libelle: string) {
    // L'ancre (#fait-N) est lue par le navigateur, pas par le serveur : on vérifie la page.
    const uniques = [...new Set(urls)];
    const pages = [...new Set(uniques.map((u) => u.split('#')[0]))];
    const echecs: string[] = [];
    for (const page of pages) {
        let statut = 'injoignable';
        for (let essai = 0; essai < 2 && statut !== '200'; essai++) {
            try {
                const r = await fetch(page);
                statut = String(r.status);
                await r.arrayBuffer();
            } catch (e) {
                statut = e instanceof Error ? e.message : String(e);
            }
        }
        if (statut !== '200') echecs.push(`${page} → ${statut}`);
    }
    noter(libelle, pages.length > 0 && echecs.length === 0, `${uniques.length} liens, ${pages.length} pages${echecs.length ? `, échecs : ${echecs.join(' ; ')}` : ''}`);
}

try {
    // ---------- 1. le site ----------
    const portSite = await portLibre();
    const avecBackend = existsSync(path.join(DEPOT, 'serveur', 'src', 'principal.ts'));
    if (avecBackend) {
        lancer(process.execPath, ['serveur/src/principal.ts'], { MUSEE_PORT: String(portSite), MUSEE_BASE: ':memory:' });
    } else {
        lancer('python3', ['-m', 'http.server', String(portSite), '--bind', '127.0.0.1', '--directory', 'site'], {});
    }
    const site = `http://127.0.0.1:${portSite}/`;
    noter(`site démarré (${avecBackend ? 'backend serveur/' : 'serveur statique'})`, await attendre(site), site);
    if (avecBackend) {
        const sante = await fetch(`${site}api/sante`).then((r) => r.status).catch(() => 0);
        noter('API du backend joignable', sante === 200, `/api/sante → ${sante}`);
    }

    // ---------- 2. le serveur MCP en HTTP ----------
    const portMcp = await portLibre();
    const jeton = randomBytes(32).toString('hex');
    lancer(process.execPath, ['--permission', `--allow-fs-read=${RACINE_MCP}`, `--allow-fs-read=${FAITS}`, '--allow-net', path.join(RACINE_MCP, 'src', 'http.ts')], {
        MUSEE_MCP_PORT: String(portMcp),
        MUSEE_MCP_JETON: jeton,
        MUSEE_URL_SITE: site,
        MUSEE_LOG: 'warn'
    });
    const urlMcp = `http://127.0.0.1:${portMcp}/mcp`;
    noter('serveur MCP HTTP démarré', await attendre(`http://127.0.0.1:${portMcp}/sante`), urlMcp);
    const auth = ['--header', `Authorization: Bearer ${jeton}`];
    const envStdio = { MUSEE_URL_SITE: site };

    // ---------- 3a. Inspector, stdio et HTTP ----------
    for (const [mode, cible, entetes] of [
        ['stdio', ['node', ...STDIO], []],
        ['HTTP', [urlMcp], auth]
    ] as [string, string[], string[]][]) {
        const liste = inspector(cible, ['--method', 'tools/list'], entetes, envStdio);
        const noms = (liste.tools ?? []).map((t: { name: string }) => t.name).join(', ');
        noter(`Inspector ${mode} : tools/list`, noms === 'musee_chercher_faits, musee_lire_faits, musee_proposer_parcours', noms || liste.erreur);

        const recherche = inspector(cible, ['--method', 'tools/call', '--tool-name', 'musee_chercher_faits', '--tool-arg', 'theme=Santé', '--tool-arg', 'annee_min=2010', '--tool-arg', 'annee_max=2015'], entetes, envStdio);
        const numeros = (recherche.structuredContent?.faits ?? []).map((f: { numero: number }) => f.numero).join(',');
        noter(`Inspector ${mode} : recherche Santé 2010–2015`, numeros === '4,5,8,9,10,11', numeros || recherche.erreur);

        const lecture = inspector(cible, ['--method', 'tools/call', '--tool-name', 'musee_lire_faits', '--tool-arg', 'numeros=[1,71]'], entetes, envStdio);
        const faits = lecture.structuredContent?.faits ?? [];
        noter(`Inspector ${mode} : lecture 1 et 71`, faits.length === 2 && faits[1]?.nature === 'imaginé', faits.map((f: { numero: number; nature: string }) => `${f.numero}:${f.nature}`).join(' ') || lecture.erreur);
        if (mode === 'HTTP') {
            await verifierLiens(faits.map((f: { lien: string }) => f.lien), 'liens des faits ouverts sur le site');
            const images = faits.map((f: { image: { url: string } | null }) => f.image?.url).filter(Boolean);
            if (images.length) await verifierLiens(images, 'images des faits servies par le site');
        }

        const parcours = inspector(cible, ['--method', 'tools/call', '--tool-name', 'musee_proposer_parcours', '--tool-arg', 'nombre_faits=5'], entetes, envStdio);
        noter(`Inspector ${mode} : parcours de 5 faits`, parcours.structuredContent?.etapes?.length === 5, String(parcours.structuredContent?.etapes?.map((e: { numero: number }) => e.numero) ?? parcours.erreur));

        const plan = inspector(cible, ['--method', 'resources/read', '--uri', 'musee://plan'], entetes, envStdio);
        noter(`Inspector ${mode} : ressource musee://plan`, /Plan du Musée/.test(plan.contents?.[0]?.text ?? ''), plan.erreur ?? '');

        const prompt = inspector(cible, ['--method', 'prompts/get', '--prompt-name', 'preparer_visite', '--prompt-args', 'public=une classe de 5e'], entetes, envStdio);
        noter(`Inspector ${mode} : prompt preparer_visite`, /classe de 5e/.test(prompt.messages?.[0]?.content?.text ?? ''), prompt.erreur ?? '');
    }
    const sansJeton = inspector([urlMcp], ['--method', 'tools/list']);
    noter('HTTP sans jeton refusé', !sansJeton.tools, sansJeton.erreur ? 'refusé' : 'ACCEPTÉ');

    // ---------- 3b. Claude Code, stdio et HTTP ----------
    if (!SANS_AGENT) {
        const dossier = await mkdtemp(path.join(os.tmpdir(), 'musee-clients-'));
        const question =
            'Je prépare une visite pour une classe de 5e sur la santé : propose 5 faits du musée avec leur lien, et dis clairement lesquels sont imaginés.';
        for (const [mode, config] of [
            ['stdio', { mcpServers: { musee: { command: process.execPath, args: STDIO, env: { MUSEE_URL_SITE: site, MUSEE_LOG: 'warn' } } } }],
            ['HTTP', { mcpServers: { musee: { type: 'http', url: urlMcp, headers: { Authorization: `Bearer ${jeton}` } } } }]
        ] as [string, object][]) {
            const r = await agent(question, config, dossier);
            const liens = r.reponse.match(/https?:\/\/127\.0\.0\.1:\d+\/index\.html#fait-\d+/g) ?? [];
            noter(
                `Claude Code ${mode} : visite santé`,
                r.appels.length > 0 && r.erreurs === 0 && new Set(liens).size >= 5 && /imagin|fictif|souvenir du futur/i.test(r.reponse),
                `${r.appels.length} appels (${r.appels.join(', ')}), ${r.erreurs} erreurs, ${new Set(liens).size} liens`
            );
            await verifierLiens(liens, `Claude Code ${mode} : liens de la réponse ouverts sur le site`);
            if (mode === 'stdio') process.stdout.write(`\n--- Réponse de Claude Code (stdio) ---\n${r.reponse}\n\n`);
        }
    }
} finally {
    for (const p of processus) p.kill();
    const ok = resultats.filter((r) => r.ok).length;
    process.stderr.write(`\n${ok}/${resultats.length} vérifications réussies\n`);
    process.exitCode = ok === resultats.length ? 0 : 1;
}
