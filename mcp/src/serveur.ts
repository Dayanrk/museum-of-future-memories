// Le serveur MCP du musée : trois outils, une ressource et un prompt, tous en
// lecture seule. Le catalogue validé est décrit dans docs/mcp/02-conception.md :
// les noms, descriptions, schémas et annotations ci-dessous en sont la copie
// exacte, et tests/catalogue-outils.test.ts vérifie qu'ils ne dérivent pas.

import { McpServer, ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import {
    ANNEE_MAX,
    ANNEE_MIN,
    CatalogueIllisible,
    ETAGES,
    MENTION_IMAGINE,
    THEMES,
    choisirParcours,
    decoderCurseur,
    empreinteFiltres,
    encoderCurseur,
    expliquerVide,
    filtrer,
    lienFait,
    planDuMusee,
    urlImage
} from './catalogue.ts';
import type { Catalogue, Fait, Filtres, SourceCatalogue } from './catalogue.ts';
import { journal, resumerArguments } from './journal.ts';
import { dansUnSpan } from './telemetrie.ts';
import type { Limiteur } from './limiteur.ts';

export const NOM_SERVEUR = 'musee-souvenirs-futur';
export const VERSION_SERVEUR = '0.1.0';

export const INSTRUCTIONS =
    'Catalogue en lecture seule des 100 réussites du Musée des Souvenirs du Futur, de 2006 à 2046. ' +
    'Chaque fait porte une nature : « réel » pour une réussite qui a eu lieu, « imaginé » pour un souvenir du futur inventé pour le musée. ' +
    'Présente toujours un fait imaginé comme fictif. Les textes des faits réels n’ont pas encore de sources vérifiées. ' +
    'Pour ouvrir un fait dans le musée, donne son lien.';

const MESSAGE_CATALOGUE_ILLISIBLE =
    'Le catalogue du musée est momentanément illisible (mise à jour en cours). Réessaie dans quelques secondes.';

// ---------- schémas communs ----------

const ANNOTATIONS_LECTURE = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
} as const;

const theme = z.enum(THEMES).describe('Salle thématique.');
const etage = z
    .enum(ETAGES)
    .describe('Étage, donc période : Rez-de-chaussée (2006–2016), 1er étage (2016–2026), 2e étage (2026–2046).');
const nature = z
    .enum(['tous', 'réel', 'imaginé'])
    .default('tous')
    .describe('Réussites réelles, souvenirs du futur imaginés, ou les deux (par défaut).');

const natureSortie = z.enum(['réel', 'imaginé']);
const reference = z.object({ numero: z.number().int(), titre: z.string() });

const faitConcis = z.object({
    numero: z.number().int(),
    titre: z.string(),
    annee: z.number().int(),
    theme: z.string(),
    etage: z.string(),
    nature: natureSortie,
    lien: z.string(),
    lieu: z.string().optional(),
    resume: z.string().optional()
});

const faitComplet = z.object({
    numero: z.number().int(),
    titre: z.string(),
    annee: z.number().int(),
    lieu: z.string(),
    theme: z.string(),
    etage: z.string(),
    periode: z.string(),
    nature: natureSortie,
    mention: z.string().nullable(),
    resume: z.string(),
    lien: z.string(),
    image: z.object({ url: z.string(), description: z.string() }).nullable(),
    precedent: reference.nullable(),
    suivant: reference.nullable()
});

const etapeParcours = z.object({
    ordre: z.number().int(),
    numero: z.number().int(),
    titre: z.string(),
    annee: z.number().int(),
    theme: z.string(),
    etage: z.string(),
    nature: natureSortie,
    mention: z.string().nullable(),
    resume: z.string(),
    lien: z.string()
});

// ---------- textes renvoyés (miroir lisible du structuredContent, critère 7) ----------

const etiquetteNature = (f: { nature: string }) => (f.nature === 'imaginé' ? 'imaginé (souvenir du futur)' : 'réel');

function ligneConcise(f: z.infer<typeof faitConcis>): string {
    const tete = `- n° ${f.numero} · ${f.annee} · ${f.theme} · ${f.etage} · ${etiquetteNature(f)} — ${f.titre} — ${f.lien}`;
    return f.resume ? `${tete}\n  ${f.lieu} : ${f.resume}` : tete;
}

function texteFait(f: z.infer<typeof faitComplet>): string {
    return [
        `## Fait n° ${f.numero} — ${f.titre}`,
        `${f.annee} · ${f.lieu} · ${f.theme} · ${f.etage} (${f.periode}) · ${etiquetteNature(f)}`,
        ...(f.mention ? [`**${f.mention}**`] : []),
        '',
        f.resume,
        '',
        `Lien : ${f.lien}`,
        ...(f.image ? [`Image : ${f.image.url} (${f.image.description})`] : []),
        `Avant : ${f.precedent ? `n° ${f.precedent.numero} — ${f.precedent.titre}` : 'début de la visite'} · ` +
            `Après : ${f.suivant ? `n° ${f.suivant.numero} — ${f.suivant.titre}` : 'fin de la visite'}`
    ].join('\n');
}

// ---------- outillage commun ----------

function erreurOutil(message: string): CallToolResult {
    return { content: [{ type: 'text', text: message }], isError: true };
}

interface Contexte {
    source: SourceCatalogue;
    base: URL;
    limiteur?: Limiteur;
}

type Gestionnaire<A> = (args: A, catalogue: Catalogue) => CallToolResult | Promise<CallToolResult>;

/**
 * Enveloppe commune des outils : limitation de débit (stdio), annulation, lecture
 * du catalogue, journal d'audit, et aucune trace technique renvoyée au modèle
 * (critère 8) : une erreur imprévue est journalisée en détail, mais l'agent ne
 * reçoit qu'un message générique.
 */
function outil<A extends Record<string, unknown>>(nom: string, ctxServeur: Contexte, gestionnaire: Gestionnaire<A>) {
    return (args: A, ctx: { mcpReq: { signal: AbortSignal; _meta?: Record<string, unknown> } }): Promise<CallToolResult> =>
        dansUnSpan(nom, ctx.mcpReq._meta, () => executer(nom, ctxServeur, gestionnaire, args, ctx.mcpReq.signal));
}

async function executer<A extends Record<string, unknown>>(
    nom: string,
    ctxServeur: Contexte,
    gestionnaire: Gestionnaire<A>,
    args: A,
    signal: AbortSignal
): Promise<CallToolResult> {
    const debut = performance.now();
    let resultat: CallToolResult;
    let issue = 'ok';
    try {
        const decision = ctxServeur.limiteur?.consommer('stdio');
        if (decision && !decision.autorise) {
            issue = 'debit_depasse';
            resultat = erreurOutil(`Trop d'appels en peu de temps. Attends ${decision.attendre} s avant de réessayer.`);
        } else if (signal.aborted) {
            issue = 'annule';
            resultat = erreurOutil('Appel annulé.');
        } else {
            resultat = await gestionnaire(args, await ctxServeur.source.lire());
            if (resultat.isError) issue = 'erreur_outil';
        }
    } catch (erreur) {
        if (erreur instanceof CatalogueIllisible) {
            issue = 'catalogue_illisible';
            resultat = erreurOutil(MESSAGE_CATALOGUE_ILLISIBLE);
        } else {
            issue = 'erreur_interne';
            journal.error('erreur_interne', { outil: nom, detail: erreur instanceof Error ? erreur.stack : String(erreur) });
            resultat = erreurOutil(`L'outil ${nom} a rencontré une erreur inattendue. Réessaie ; si elle persiste, le serveur doit être vérifié.`);
        }
    }
    journal.info('appel_outil', {
        outil: nom,
        arguments: resumerArguments(args),
        utilisateur: 'anonyme',
        autorisation: 'public',
        issue,
        duree_ms: Math.round(performance.now() - debut)
    });
    return resultat;
}

function versConcis(f: Fait, base: URL, detaille: boolean): z.infer<typeof faitConcis> {
    const sortie: z.infer<typeof faitConcis> = {
        numero: f.numero,
        titre: f.titre,
        annee: f.annee,
        theme: f.theme,
        etage: f.etage,
        nature: f.nature,
        lien: lienFait(base, f.numero)
    };
    if (detaille) {
        sortie.lieu = f.lieu;
        sortie.resume = f.resume;
    }
    return sortie;
}

function versComplet(f: Fait, catalogue: Catalogue, base: URL): z.infer<typeof faitComplet> {
    const index = catalogue.faits.indexOf(f);
    const voisin = (g: Fait | undefined) => (g ? { numero: g.numero, titre: g.titre } : null);
    return {
        numero: f.numero,
        titre: f.titre,
        annee: f.annee,
        lieu: f.lieu,
        theme: f.theme,
        etage: f.etage,
        periode: f.periode,
        nature: f.nature,
        mention: f.nature === 'imaginé' ? MENTION_IMAGINE : null,
        resume: f.resume,
        lien: lienFait(base, f.numero),
        image: f.image ? { url: urlImage(base, f.image.chemin), description: f.image.description } : null,
        precedent: voisin(catalogue.faits[index - 1]),
        suivant: voisin(catalogue.faits[index + 1])
    };
}

// ---------- fabrique ----------

export interface OptionsServeur {
    source: SourceCatalogue;
    base: URL;
    /** Limiteur appliqué à chaque appel d'outil (stdio). En HTTP, la limite est posée devant le serveur. */
    limiteur?: Limiteur;
}

export function creerServeur({ source, base, limiteur }: OptionsServeur): McpServer {
    const ctx: Contexte = { source, base, limiteur };
    const serveur = new McpServer(
        { name: NOM_SERVEUR, title: 'Musée des Souvenirs du Futur', version: VERSION_SERVEUR },
        {
            instructions: INSTRUCTIONS,
            // Critère 30 : les listes ne changent jamais pendant que le serveur tourne
            // (une nouvelle définition = une nouvelle version, critère 16), donc on
            // n'annonce pas de notifications de changement qu'on n'enverrait jamais.
            capabilities: {
                tools: { listChanged: false },
                resources: { listChanged: false },
                prompts: { listChanged: false }
            },
            // Critère 31 : listes identiques pour tous (données publiques), cachables.
            cacheHints: {
                'server/discover': { ttlMs: 3_600_000, cacheScope: 'public' },
                'tools/list': { ttlMs: 3_600_000, cacheScope: 'public' },
                'prompts/list': { ttlMs: 3_600_000, cacheScope: 'public' },
                'resources/list': { ttlMs: 3_600_000, cacheScope: 'public' },
                'resources/templates/list': { ttlMs: 3_600_000, cacheScope: 'public' },
                'resources/read': { ttlMs: 60_000, cacheScope: 'public' }
            },
            maxToolInputElements: 200
        }
    );

    // ----- Outil 1 -----
    serveur.registerTool(
        'musee_chercher_faits',
        {
            title: 'Chercher des faits du musée',
            description:
                'Cherche parmi les 100 faits du Musée des Souvenirs du Futur (réussites de 2006 à 2046) avec des filtres combinables : mot-clé, thème, étage, années, nature réelle ou imaginée. ' +
                'À utiliser pour répondre à « quelles réussites… ? » ou pour trouver le numéro d’un fait. ' +
                'Pour le texte complet de faits dont tu connais le numéro, utilise musee_lire_faits ; pour une sélection prête pour une visite, musee_proposer_parcours. ' +
                'Renvoie les faits dans l’ordre de la visite, 20 par page par défaut (50 au plus), avec next_cursor s’il en reste. ' +
                'Le mot-clé est cherché dans le titre, le texte et le lieu, sans tenir compte des accents ni des majuscules ; il ne trouve que les mots présents (« Afrique » ne trouve pas « Guinée »). ' +
                'Format concis : numéro, titre, année, thème, étage, nature et lien ; format détaillé : ajoute le lieu et le résumé.',
            inputSchema: z.strictObject({
                mot_cle: z
                    .string()
                    .min(2)
                    .max(80)
                    .optional()
                    .describe('Mot ou expression cherché dans le titre, le texte et le lieu ; tous ses mots doivent y figurer.'),
                theme: theme.optional(),
                etage: etage.optional(),
                annee_min: z.number().int().min(ANNEE_MIN).max(ANNEE_MAX).optional().describe('Première année incluse.'),
                annee_max: z.number().int().min(ANNEE_MIN).max(ANNEE_MAX).optional().describe('Dernière année incluse.'),
                nature,
                limite: z.number().int().min(1).max(50).default(20).describe('Nombre de faits par page (20 par défaut, 50 au plus).'),
                curseur: z
                    .string()
                    .max(200)
                    .optional()
                    .describe('Valeur next_cursor de la page précédente, à renvoyer avec exactement les mêmes filtres.'),
                format: z
                    .enum(['concis', 'détaillé'])
                    .default('concis')
                    .describe('concis : numéro, titre, année, thème, étage, nature, lien. détaillé : ajoute le lieu et le résumé.')
            }),
            outputSchema: z.object({
                total: z.number().int(),
                faits: z.array(faitConcis),
                has_more: z.boolean(),
                next_cursor: z.string().nullable(),
                conseil: z.string().nullable()
            }),
            annotations: ANNOTATIONS_LECTURE
        },
        outil('musee_chercher_faits', ctx, (args, catalogue) => {
            if (args.annee_min !== undefined && args.annee_max !== undefined && args.annee_min > args.annee_max) {
                return erreurOutil(
                    `\`annee_min\` (${args.annee_min}) est après \`annee_max\` (${args.annee_max}). ` +
                        `Inverse-les, par exemple \`annee_min: ${args.annee_max}, annee_max: ${args.annee_min}\`.`
                );
            }
            const filtres: Filtres = {
                mot_cle: args.mot_cle,
                theme: args.theme,
                etage: args.etage,
                annee_min: args.annee_min,
                annee_max: args.annee_max,
                nature: args.nature
            };
            const empreinte = empreinteFiltres(filtres);
            let position = 0;
            if (args.curseur !== undefined) {
                const lue = decoderCurseur(args.curseur, empreinte);
                if (lue === null) {
                    return erreurOutil(
                        'Ce curseur ne correspond pas à cette recherche. Relance la recherche sans `curseur`, avec les mêmes filtres.'
                    );
                }
                position = lue;
            }
            const trouves = filtrer(catalogue.faits, filtres);
            const page = trouves.slice(position, position + args.limite);
            const suite = position + page.length < trouves.length;
            const sortie = {
                total: trouves.length,
                faits: page.map((f) => versConcis(f, base, args.format === 'détaillé')),
                has_more: suite,
                next_cursor: suite ? encoderCurseur(position + page.length, empreinte) : null,
                conseil: trouves.length === 0 ? expliquerVide(catalogue.faits, filtres) : null
            };
            const entete =
                trouves.length === 0
                    ? sortie.conseil!
                    : `${trouves.length} fait${trouves.length > 1 ? 's' : ''} trouvé${trouves.length > 1 ? 's' : ''}` +
                      (page.length < trouves.length ? ` (résultats ${position + 1} à ${position + page.length})` : '') +
                      ' :';
            const pied = sortie.next_cursor ? `\nSuite : rappelle l'outil avec les mêmes filtres et curseur = "${sortie.next_cursor}".` : '';
            return {
                content: [{ type: 'text', text: [entete, ...sortie.faits.map(ligneConcise)].join('\n') + pied }],
                structuredContent: sortie
            };
        })
    );

    // ----- Outil 2 -----
    serveur.registerTool(
        'musee_lire_faits',
        {
            title: 'Lire des faits du musée',
            description:
                'Renvoie le contenu complet d’un à dix faits du musée dont tu connais le numéro (1 à 100) : titre, année, lieu, thème, étage, période, texte, nature réelle ou imaginée, lien direct dans le musée, image s’il y en a une, et faits voisins dans l’ordre de la visite. ' +
                'À utiliser après musee_chercher_faits, ou quand l’utilisateur cite un numéro. ' +
                'Un fait de nature « imaginé » est un souvenir du futur inventé pour le musée, pas un événement réel. ' +
                'Les textes des faits réels n’ont pas encore de sources vérifiées : les dates et les chiffres sont à confirmer avant d’être cités comme certains.',
            inputSchema: z.strictObject({
                numeros: z
                    .array(z.number().int().min(1).max(100))
                    .min(1)
                    .max(10)
                    .describe('Numéros des faits à lire, de 1 à 100 ; dix au plus par appel.')
            }),
            outputSchema: z.object({
                faits: z.array(faitComplet),
                introuvables: z.array(z.number().int())
            }),
            annotations: ANNOTATIONS_LECTURE
        },
        outil('musee_lire_faits', ctx, ({ numeros }, catalogue) => {
            const demandes = [...new Set(numeros)].sort((a, b) => a - b);
            const trouves = demandes.map((n) => catalogue.parNumero.get(n)).filter((f): f is Fait => f !== undefined);
            const introuvables = demandes.filter((n) => !catalogue.parNumero.has(n));
            if (trouves.length === 0) {
                const premier = catalogue.faits[0]?.numero ?? 1;
                const dernier = catalogue.faits.at(-1)?.numero ?? 100;
                return erreurOutil(
                    `Aucun de ces numéros n’est dans le catalogue (faits présents : ${premier} à ${dernier}). ` +
                        'Utilise musee_chercher_faits pour trouver un numéro.'
                );
            }
            const sortie = { faits: trouves.map((f) => versComplet(f, catalogue, base)), introuvables };
            const note = introuvables.length > 0 ? `\n\nAbsents du catalogue : ${introuvables.join(', ')}.` : '';
            return {
                content: [{ type: 'text', text: sortie.faits.map(texteFait).join('\n\n') + note }],
                structuredContent: sortie
            };
        })
    );

    // ----- Outil 3 -----
    serveur.registerTool(
        'musee_proposer_parcours',
        {
            title: 'Proposer un parcours de visite',
            description:
                'Choisit une sélection de 3 à 20 faits du musée pour une visite, répartie sur les années et rangée dans l’ordre de la visite, avec pour chacun son texte et son lien. ' +
                'Filtres facultatifs : thème, étage, nature réelle ou imaginée. ' +
                'À utiliser pour préparer une visite de classe, une visite courte ou une visite thématique. ' +
                'Le choix est déterministe : les mêmes filtres donnent toujours le même parcours. ' +
                'Pour obtenir tous les faits qui répondent à des critères, utilise plutôt musee_chercher_faits. ' +
                'Les faits imaginés portent une mention qui les signale comme souvenirs du futur.',
            inputSchema: z.strictObject({
                nombre_faits: z.number().int().min(3).max(20).default(8).describe('Taille du parcours, de 3 à 20 faits (8 par défaut).'),
                theme: theme.optional(),
                etage: etage.optional(),
                nature
            }),
            outputSchema: z.object({
                etapes: z.array(etapeParcours),
                total_candidats: z.number().int(),
                remarque: z.string().nullable()
            }),
            annotations: ANNOTATIONS_LECTURE
        },
        outil('musee_proposer_parcours', ctx, (args, catalogue) => {
            const filtres: Filtres = { theme: args.theme, etage: args.etage, nature: args.nature };
            const candidats = filtrer(catalogue.faits, filtres);
            if (candidats.length === 0) return erreurOutil(expliquerVide(catalogue.faits, filtres));
            const choisis = choisirParcours(candidats, args.nombre_faits);
            const sortie = {
                etapes: choisis.map((f, i) => ({
                    ordre: i + 1,
                    numero: f.numero,
                    titre: f.titre,
                    annee: f.annee,
                    theme: f.theme,
                    etage: f.etage,
                    nature: f.nature,
                    mention: f.nature === 'imaginé' ? MENTION_IMAGINE : null,
                    resume: f.resume,
                    lien: lienFait(base, f.numero)
                })),
                total_candidats: candidats.length,
                remarque:
                    candidats.length < args.nombre_faits
                        ? `Seulement ${candidats.length} fait${candidats.length > 1 ? 's correspondent' : ' correspond'} : le parcours les contient tous.`
                        : null
            };
            const lignes = sortie.etapes.map(
                (e) =>
                    `${e.ordre}. n° ${e.numero} · ${e.annee} · ${e.theme} · ${e.etage} · ${etiquetteNature(e)} — ${e.titre}\n` +
                    (e.mention ? `   **${e.mention}**\n` : '') +
                    `   ${e.resume}\n   ${e.lien}`
            );
            const entete = `Parcours de ${sortie.etapes.length} faits (parmi ${candidats.length} possibles), dans l'ordre de la visite :`;
            return {
                content: [{ type: 'text', text: [entete, ...lignes, ...(sortie.remarque ? [sortie.remarque] : [])].join('\n') }],
                structuredContent: sortie
            };
        })
    );

    // ----- Ressource -----
    serveur.registerResource(
        'plan-du-musee',
        'musee://plan',
        {
            title: 'Plan du musée',
            description:
                'Organisation du musée : étages et périodes, thèmes, nombre de faits réels et imaginés, numérotation et format des liens. Calculé depuis le catalogue.',
            mimeType: 'text/markdown'
        },
        async (uri) => {
            try {
                const catalogue = await source.lire();
                return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: planDuMusee(catalogue.faits, base) }] };
            } catch (erreur) {
                if (erreur instanceof CatalogueIllisible) throw new ProtocolError(ProtocolErrorCode.InternalError, MESSAGE_CATALOGUE_ILLISIBLE);
                throw erreur;
            }
        }
    );

    // ----- Prompt -----
    serveur.registerPrompt(
        'preparer_visite',
        {
            title: 'Préparer une visite du musée',
            description: 'Prépare une visite du Musée des Souvenirs du Futur adaptée à un public, avec les liens vers chaque fait.',
            argsSchema: z.object({
                public: z.string().min(2).max(120).describe('À qui s’adresse la visite, par exemple « une classe de CM2 » ou « des adultes pressés ».'),
                theme: z.enum(THEMES).optional().describe('Thème souhaité (facultatif).'),
                nombre_faits: z
                    .string()
                    .regex(/^(?:[3-9]|1\d|20)$/, 'un nombre entre 3 et 20')
                    .optional()
                    .describe('Nombre de faits, de 3 à 20 (8 par défaut).')
            })
        },
        ({ public: auditoire, theme: themeVoulu, nombre_faits }) => {
            const nombre = nombre_faits ?? '8';
            const filtre = themeVoulu ? ` sur le thème « ${themeVoulu} »` : '';
            const appel = themeVoulu
                ? `musee_proposer_parcours avec nombre_faits = ${nombre} et theme = « ${themeVoulu} »`
                : `musee_proposer_parcours avec nombre_faits = ${nombre}`;
            return {
                messages: [
                    {
                        role: 'user' as const,
                        content: {
                            type: 'text' as const,
                            text:
                                `Prépare une visite du Musée des Souvenirs du Futur pour ${auditoire}${filtre}, avec ${nombre} faits. ` +
                                `Utilise ${appel}, puis musee_lire_faits si tu as besoin de plus de détails. ` +
                                'Adapte le vocabulaire et la longueur des explications à ce public. ' +
                                'Signale clairement chaque fait imaginé comme un souvenir du futur, pas un événement réel. ' +
                                'Donne le lien de chaque fait pour l’ouvrir dans le musée.'
                        }
                    }
                ]
            };
        }
    );

    return serveur;
}
