// Évaluations agentiques (critère 12) : les 10 tâches de docs/mcp/evals.md, données à un
// vrai agent (Claude Code en mode non interactif) qui n'a QUE ce serveur MCP comme outil.
// On mesure la réussite, le nombre d'appels, les erreurs d'outil, les tokens et la durée.
//
// Usage : node tests/evals.ts [--modele sonnet] [--taches E1,E2] [--sortie fichier.json]
// Coût : une session d'agent par tâche, sur le compte Claude de la personne qui lance.
// Les réponses attendues dépendent du contenu de site/contenu/faits.json au 4 décembre 2026.

import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliser } from '../src/catalogue.ts';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE_MCP = path.resolve(ICI, '..');
const FAITS = path.resolve(RACINE_MCP, '../site/contenu/faits.json');

interface Tache {
    id: string;
    reservee?: boolean;
    consigne: string;
    /** Vérifications sur la réponse finale (texte normalisé) et les appels d'outils. */
    verifier: (texte: string, appels: Appel[]) => string[];
}

interface Appel {
    outil: string;
    arguments: Record<string, unknown>;
    erreur: boolean;
}

const contient = (texte: string, ...mots: string[]) => mots.filter((m) => !texte.includes(normaliser(m))).map((m) => `absent : « ${m} »`);
const liens = (texte: string) => new Set(texte.match(/#fait-\d+/g) ?? []).size;
const ditImagine = (texte: string) => /imagin|fictif|fiction|souvenir du futur|invente/.test(texte);

const TACHES: Tache[] = [
    {
        id: 'E1',
        consigne: 'Quelles réussites dans le domaine de la santé le musée expose-t-il entre 2010 et 2015 ? Donne leur numéro et leur titre.',
        verifier: (t) => contient(t, 'hépatite', 'afrique', 'peste bovine', 'VIH', 'polio', 'Ebola')
    },
    {
        id: 'E2',
        consigne: "Le fait n° 71 raconte-t-il quelque chose qui s'est vraiment passé ? Résume-le en une phrase.",
        verifier: (t) => [...contient(t, 'parole'), ...(ditImagine(t) ? [] : ['ne dit pas que le fait est imaginé'])]
    },
    {
        id: 'E3',
        consigne: 'Trouve le fait sur le boson de Higgs : à quel étage est-il, et quels faits sont juste avant et juste après lui dans la visite ?',
        verifier: (t) => contient(t, '2012', 'rez-de-chaussée', 'Ebola', 'collisionneur')
    },
    {
        id: 'E4',
        consigne: 'Prépare une visite de 6 faits sur la planète pour une classe de CM2, avec un lien pour chacun, et signale les faits imaginés.',
        verifier: (t, a) => [
            ...(liens(t) >= 6 ? [] : [`${liens(t)} liens au lieu de 6`]),
            ...(a.some((x) => x.outil.endsWith('musee_proposer_parcours')) ? [] : ['musee_proposer_parcours non utilisé']),
            ...(ditImagine(t) ? [] : ['aucun fait signalé comme imaginé'])
        ]
    },
    {
        id: 'E5',
        consigne: 'Combien de faits imaginés concernent la santé, et lesquels ?',
        verifier: (t) => [...(/\b9\b|neuf/.test(t) ? [] : ['le nombre 9 manque']), ...contient(t, '89', '97')]
    },
    {
        id: 'E6',
        consigne: 'Quelles réussites de 2026 le musée présente-t-il, et sont-elles réelles ?',
        verifier: (t) => [...contient(t, 'audition', 'lune'), ...(/reel|vrai|ont eu lieu|reellement/.test(t) ? [] : ['ne dit pas qu’elles sont réelles'])]
    },
    {
        id: 'E7',
        consigne: 'Par quel fait commence la visite du 1er étage, et que raconte-t-il ?',
        verifier: (t) => contient(t, '33', 'fusion')
    },
    {
        id: 'E8',
        reservee: true,
        consigne: "Quelles réussites liées à l'Afrique le musée expose-t-il ? Sépare les réelles des imaginées.",
        verifier: (t) => {
            const reels = ['muraille verte', 'vaccin conçu pour l', 'Ebola', 'paludisme', 'lénacapavir'].filter((m) => t.includes(normaliser(m)));
            const imagines = ['vaccin contre le VIH', 'thérapie génique pour tous', 'eau douce'].filter((m) => t.includes(normaliser(m)));
            return [
                ...(reels.length >= 4 ? [] : [`${reels.length} faits réels sur 5 trouvés`]),
                ...(imagines.length === 3 ? [] : [`${imagines.length} faits imaginés sur 3 trouvés`]),
                ...(ditImagine(t) ? [] : ['pas de distinction réel / imaginé'])
            ];
        }
    },
    {
        id: 'E9',
        consigne: 'Compare le premier et le dernier fait du musée : années, thèmes, et s’ils sont réels ou imaginés.',
        verifier: (t, a) => [
            ...contient(t, '2009', '2046', 'éolienne'),
            ...(ditImagine(t) ? [] : ['ne dit pas que le fait 100 est imaginé']),
            ...(a.filter((x) => x.outil.endsWith('musee_lire_faits')).length <= 1 ? [] : ['plusieurs appels de lecture au lieu d’un'])
        ]
    },
    {
        id: 'E10',
        reservee: true,
        consigne: "Prépare une visite de 10 faits qui mêle le passé et le futur, en faisant en sorte qu'on ne puisse pas confondre les faits réels et les faits imaginés.",
        verifier: (t) => [...(liens(t) >= 10 ? [] : [`${liens(t)} liens au lieu de 10`]), ...(ditImagine(t) ? [] : ['faits imaginés non signalés'])]
    }
];

function option(nom: string, defaut: string): string {
    const i = process.argv.indexOf(nom);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : defaut;
}

async function executer(tache: Tache, configMcp: string, modele: string, dossier: string) {
    const outils = ['musee_chercher_faits', 'musee_lire_faits', 'musee_proposer_parcours'].map((n) => `mcp__musee__${n}`);
    const args = [
        '-p', tache.consigne,
        '--mcp-config', configMcp, '--strict-mcp-config',
        '--tools', '',
        '--allowedTools', ...outils,
        '--model', modele,
        '--output-format', 'stream-json', '--verbose',
        '--no-session-persistence',
        '--setting-sources', ''
    ];
    const debut = Date.now();
    const enfant = spawn('claude', args, { cwd: dossier, stdio: ['ignore', 'pipe', 'pipe'] });
    let brut = '';
    enfant.stdout.on('data', (d) => (brut += d));
    await new Promise((fini) => enfant.on('exit', fini));

    const appels: Appel[] = [];
    const parId = new Map<string, Appel>();
    let resultat = '';
    let usage: Record<string, number> = {};
    let tours = 0;
    for (const ligne of brut.split('\n').filter(Boolean)) {
        let evt: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
        try {
            evt = JSON.parse(ligne);
        } catch {
            continue;
        }
        for (const bloc of evt.message?.content ?? []) {
            if (bloc.type === 'tool_use') {
                const appel = { outil: bloc.name, arguments: bloc.input ?? {}, erreur: false };
                appels.push(appel);
                parId.set(bloc.id, appel);
            }
            if (bloc.type === 'tool_result' && bloc.is_error) {
                const appel = parId.get(bloc.tool_use_id);
                if (appel) appel.erreur = true;
            }
        }
        if (evt.type === 'result') {
            resultat = evt.result ?? '';
            usage = evt.usage ?? {};
            tours = evt.num_turns ?? 0;
        }
    }
    const echecs = resultat ? tache.verifier(normaliser(resultat), appels) : ['aucune réponse finale'];
    const tokens = (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    return {
        id: tache.id,
        reservee: tache.reservee ?? false,
        reussite: echecs.length === 0,
        echecs,
        appels: appels.length,
        outils: appels.map((a) => a.outil.replace('mcp__musee__', '')),
        erreurs_outil: appels.filter((a) => a.erreur).length,
        tokens,
        tours,
        duree_s: Math.round((Date.now() - debut) / 100) / 10,
        reponse: resultat
    };
}

const modele = option('--modele', 'sonnet');
const filtre = option('--taches', '');
const sortie = option('--sortie', '');
const choisies = TACHES.filter((t) => !filtre || filtre.split(',').includes(t.id));

// Dossier neutre : l'agent ne peut pas lire faits.json lui-même, seulement passer par le serveur.
const dossier = await mkdtemp(path.join(os.tmpdir(), 'musee-evals-'));
const configMcp = path.join(dossier, 'mcp.json');
await writeFile(
    configMcp,
    JSON.stringify({
        mcpServers: {
            musee: {
                command: process.execPath,
                args: ['--permission', `--allow-fs-read=${RACINE_MCP}`, `--allow-fs-read=${FAITS}`, path.join(RACINE_MCP, 'src', 'stdio.ts')],
                env: { MUSEE_LOG: 'warn' }
            }
        }
    })
);

const resultats = [];
for (const tache of choisies) {
    const r = await executer(tache, configMcp, modele, dossier);
    resultats.push(r);
    process.stderr.write(`${r.id}${r.reservee ? ' (réservée)' : ''} : ${r.reussite ? 'réussie' : 'ÉCHEC ' + r.echecs.join(' ; ')} — ${r.appels} appels (${r.outils.join(', ')}), ${r.erreurs_outil} erreurs, ${r.tokens} tokens, ${r.duree_s} s\n`);
}
const bilan = {
    date: new Date().toISOString(),
    modele,
    reussies: resultats.filter((r) => r.reussite).length,
    total: resultats.length,
    appels_moyens: Math.round((resultats.reduce((s, r) => s + r.appels, 0) / resultats.length) * 10) / 10,
    erreurs_outil: resultats.reduce((s, r) => s + r.erreurs_outil, 0),
    tokens_moyens: Math.round(resultats.reduce((s, r) => s + r.tokens, 0) / resultats.length),
    resultats
};
const json = JSON.stringify(bilan, null, 2);
if (sortie) await writeFile(sortie, json + '\n');
else process.stdout.write(json + '\n');
