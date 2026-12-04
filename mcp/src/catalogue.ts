// Le catalogue des 100 faits, lu depuis site/contenu/faits.json.
//
// Ce fichier est la source unique du musée : le site le lit (site/vitrine.js) et
// d'autres tâches le mettent à jour, en y ajoutant les images des faits. Le serveur
// ne le modifie jamais. Il le relit dès qu'il change, et garde la dernière version
// valide si une lecture tombe au milieu d'une écriture.

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/v4';
import { journal } from './journal.ts';

export const THEMES = ['Planète', 'Santé', 'Sciences', 'Technologies & IA'] as const;
export const ETAGES = ['Rez-de-chaussée', '1er étage', '2e étage'] as const;
export const NATURES = ['réel', 'imaginé'] as const;
export const ANNEE_MIN = 2006;
export const ANNEE_MAX = 2046;
export const MENTION_IMAGINE = 'Souvenir du futur — fait imaginé, pas un événement réel.';

export type Theme = (typeof THEMES)[number];
export type Etage = (typeof ETAGES)[number];
export type Nature = (typeof NATURES)[number];

export interface Fait {
    numero: number;
    titre: string;
    annee: number;
    lieu: string;
    theme: string;
    etage: string;
    periode: string;
    resume: string;
    nature: Nature;
    /** Chemin relatif au site (assets/…), validé ; null s'il n'y a pas d'image. */
    image: { chemin: string; description: string } | null;
    /** Titre, résumé et lieu sans accents ni majuscules, pour la recherche. */
    texteRecherche: string;
}

export class CatalogueIllisible extends Error {}

// Les champs attendus dans faits.json. Les champs inconnus sont tolérés : le
// fichier est partagé avec le site, qui peut en ajouter.
const FaitBrut = z.object({
    fait: z.number().int().min(1).max(100),
    etage: z.string(),
    periode: z.string(),
    theme: z.string(),
    lieu: z.string(),
    annee: z.number().int().min(1900).max(2100),
    titre: z.string().min(1),
    resume: z.string().min(1),
    imagine: z.boolean().optional(),
    image: z.string().optional(),
    image_alt: z.string().optional()
});

const FichierBrut = z.object({ faits: z.array(z.unknown()) });

/** Supprime les caractères de contrôle et borne la longueur (critère 14). */
function nettoyer(texte: string, max: number): string {
    // eslint-disable-next-line no-control-regex
    const propre = texte.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '').trim();
    return propre.length > max ? propre.slice(0, max - 1) + '…' : propre;
}

/** Minuscules, sans accents, apostrophes unifiées : « L’Inde » et « l'inde » se trouvent pareil. */
export function normaliser(texte: string): string {
    return texte
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .replace(/[’‘`´]/g, "'")
        .toLowerCase();
}

/** N'accepte qu'un chemin relatif simple vers un fichier du site (pas d'URL, pas de « .. »). */
function cheminImageSur(chemin: string | undefined): string | null {
    if (!chemin) return null;
    if (!/^[A-Za-z0-9_\-/]+\.(webp|png|jpe?g|avif)$/.test(chemin)) return null;
    if (chemin.startsWith('/') || chemin.split('/').includes('..')) return null;
    return chemin;
}

function convertir(brut: z.infer<typeof FaitBrut>): Fait {
    const titre = nettoyer(brut.titre, 200);
    const resume = nettoyer(brut.resume, 1200);
    const lieu = nettoyer(brut.lieu, 200);
    const chemin = cheminImageSur(brut.image);
    return {
        numero: brut.fait,
        titre,
        annee: brut.annee,
        lieu,
        theme: nettoyer(brut.theme, 60),
        etage: nettoyer(brut.etage, 60),
        periode: nettoyer(brut.periode, 30),
        resume,
        nature: brut.imagine === true ? 'imaginé' : 'réel',
        image: chemin ? { chemin, description: nettoyer(brut.image_alt ?? '', 600) } : null,
        texteRecherche: normaliser(`${titre} ${resume} ${lieu}`)
    };
}

/** Analyse le contenu de faits.json. Les entrées invalides sont écartées et signalées. */
export function analyserCatalogue(json: string): Fait[] {
    let donnees: unknown;
    try {
        donnees = JSON.parse(json);
    } catch {
        throw new CatalogueIllisible('faits.json n’est pas du JSON valide');
    }
    const fichier = FichierBrut.safeParse(donnees);
    if (!fichier.success) throw new CatalogueIllisible('faits.json ne contient pas de liste « faits »');

    const parNumero = new Map<number, Fait>();
    fichier.data.faits.forEach((entree, index) => {
        const lu = FaitBrut.safeParse(entree);
        if (!lu.success) {
            journal.warn('fait_ignore', { index, raison: lu.error.issues[0]?.message ?? 'format invalide' });
            return;
        }
        if (parNumero.has(lu.data.fait)) {
            journal.warn('fait_en_double', { numero: lu.data.fait });
            return;
        }
        const fait = convertir(lu.data);
        if (!(THEMES as readonly string[]).includes(fait.theme)) journal.warn('theme_inconnu', { numero: fait.numero });
        if (!(ETAGES as readonly string[]).includes(fait.etage)) journal.warn('etage_inconnu', { numero: fait.numero });
        parNumero.set(fait.numero, fait);
    });
    return [...parNumero.values()].sort((a, b) => a.numero - b.numero);
}

export interface Catalogue {
    faits: Fait[];
    parNumero: Map<number, Fait>;
}

function cheminParDefaut(): string {
    const ici = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(ici, '../../site/contenu/faits.json');
}

/** Lecteur avec cache : relit le fichier seulement s'il a changé. */
export class SourceCatalogue {
    readonly chemin: string;
    private cache: { cle: string; catalogue: Catalogue } | null = null;

    constructor(chemin = process.env.MUSEE_FAITS || cheminParDefaut()) {
        this.chemin = path.resolve(chemin);
    }

    async lire(): Promise<Catalogue> {
        let cle: string;
        try {
            const infos = await stat(this.chemin);
            cle = `${infos.mtimeMs}:${infos.size}`;
        } catch (erreur) {
            return this.secours('fichier_absent', erreur);
        }
        if (this.cache && this.cache.cle === cle) return this.cache.catalogue;

        try {
            const faits = analyserCatalogue(await readFile(this.chemin, 'utf8'));
            if (faits.length === 0) throw new CatalogueIllisible('aucun fait valide');
            const catalogue = { faits, parNumero: new Map(faits.map((f) => [f.numero, f])) };
            this.cache = { cle, catalogue };
            journal.info('catalogue_charge', { faits: faits.length });
            return catalogue;
        } catch (erreur) {
            return this.secours('lecture_impossible', erreur);
        }
    }

    private secours(raison: string, erreur: unknown): Catalogue {
        const detail = erreur instanceof Error ? erreur.message : String(erreur);
        if (this.cache) {
            journal.warn('catalogue_version_precedente', { raison, detail });
            return this.cache.catalogue;
        }
        journal.error('catalogue_illisible', { raison, detail });
        throw new CatalogueIllisible(raison);
    }
}

// ---------- adresses du site ----------

/**
 * Base des liens vers le musée (MUSEE_URL_SITE), avec une barre finale. Par défaut, le
 * serveur du musée (serveur/, `npm start`), qui sert le site et les comptes sur le port 5200.
 */
export function urlSite(): URL {
    const brut = process.env.MUSEE_URL_SITE || 'http://127.0.0.1:5200/';
    let url: URL;
    try {
        url = new URL(brut);
    } catch {
        throw new Error(`MUSEE_URL_SITE n'est pas une URL valide : « ${brut} ».`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(`MUSEE_URL_SITE doit commencer par http:// ou https:// (reçu : « ${brut} »).`);
    }
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    url.search = '';
    url.hash = '';
    return url;
}

export function lienFait(base: URL, numero: number): string {
    return new URL(`index.html#fait-${numero}`, base).href;
}

export function urlImage(base: URL, chemin: string): string {
    return new URL(chemin, base).href;
}

// ---------- recherche ----------

export interface Filtres {
    mot_cle?: string;
    theme?: Theme;
    etage?: Etage;
    annee_min?: number;
    annee_max?: number;
    nature?: 'tous' | Nature;
}

const NOMS_FILTRES = ['mot_cle', 'theme', 'etage', 'annee_min', 'annee_max', 'nature'] as const;

function correspond(fait: Fait, filtres: Filtres, mots: string[]): boolean {
    if (filtres.theme && fait.theme !== filtres.theme) return false;
    if (filtres.etage && fait.etage !== filtres.etage) return false;
    if (filtres.annee_min !== undefined && fait.annee < filtres.annee_min) return false;
    if (filtres.annee_max !== undefined && fait.annee > filtres.annee_max) return false;
    if (filtres.nature && filtres.nature !== 'tous' && fait.nature !== filtres.nature) return false;
    return mots.every((mot) => fait.texteRecherche.includes(mot));
}

/** Les mots du mot-clé, normalisés ; tous doivent figurer dans le fait. */
export function motsCles(motCle: string | undefined): string[] {
    if (!motCle) return [];
    return normaliser(motCle)
        .split(/[^\p{L}\p{N}']+/u)
        .filter((mot) => mot.length >= 2);
}

export function filtrer(faits: Fait[], filtres: Filtres): Fait[] {
    const mots = motsCles(filtres.mot_cle);
    return faits.filter((fait) => correspond(fait, filtres, mots));
}

function filtresActifs(filtres: Filtres): (typeof NOMS_FILTRES)[number][] {
    return NOMS_FILTRES.filter((nom) => {
        const valeur = filtres[nom];
        return valeur !== undefined && !(nom === 'nature' && valeur === 'tous');
    });
}

/**
 * Explique une recherche vide d'après les données : quels filtres, retirés un à un,
 * donneraient des résultats. Jamais une règle écrite en dur.
 */
export function expliquerVide(faits: Fait[], filtres: Filtres): string {
    const actifs = filtresActifs(filtres);
    const decrire = actifs.map((nom) => `${nom} = ${String(filtres[nom])}`).join(', ');
    const deblocants = actifs.filter((nom) => {
        const sans: Filtres = { ...filtres, [nom]: undefined };
        return filtrer(faits, sans).length > 0;
    });
    if (deblocants.length > 0) {
        const liste = deblocants.map((nom) => `\`${nom}\``).join(' ou ');
        return `Aucun fait ne correspond à ces filtres (${decrire}). Il y a des résultats si tu retires ${liste}.`;
    }
    if (actifs.length === 0) return 'Le catalogue est vide pour le moment.';
    return `Aucun fait ne correspond à ces filtres (${decrire}). Retire plusieurs filtres ou élargis les années (${ANNEE_MIN}–${ANNEE_MAX}).`;
}

// ---------- curseur de pagination (sans état côté serveur) ----------

export function empreinteFiltres(filtres: Filtres): string {
    const canonique = JSON.stringify(NOMS_FILTRES.map((nom) => (nom === 'mot_cle' ? motsCles(filtres.mot_cle).join(' ') : filtres[nom] ?? null)));
    return createHash('sha256').update(canonique).digest('hex').slice(0, 16);
}

export function encoderCurseur(position: number, empreinte: string): string {
    return Buffer.from(JSON.stringify({ v: 1, p: position, e: empreinte })).toString('base64url');
}

/** Position encodée dans le curseur, ou null s'il est illisible ou vient d'une autre recherche. */
export function decoderCurseur(curseur: string, empreinte: string): number | null {
    try {
        const donnees = JSON.parse(Buffer.from(curseur, 'base64url').toString('utf8')) as { v?: unknown; p?: unknown; e?: unknown };
        if (donnees.v !== 1 || donnees.e !== empreinte) return null;
        if (typeof donnees.p !== 'number' || !Number.isInteger(donnees.p) || donnees.p < 0) return null;
        return donnees.p;
    } catch {
        return null;
    }
}

// ---------- parcours ----------

/**
 * Choisit `nombre` faits répartis sur les années (premier et dernier compris), puis
 * les remet dans l'ordre de la visite. Déterministe : mêmes candidats, même parcours.
 */
export function choisirParcours(candidats: Fait[], nombre: number): Fait[] {
    if (candidats.length <= nombre) return [...candidats].sort((a, b) => a.numero - b.numero);
    const parAnnee = [...candidats].sort((a, b) => a.annee - b.annee || a.numero - b.numero);
    const pas = (parAnnee.length - 1) / (nombre - 1);
    const choisis = Array.from({ length: nombre }, (_, i) => parAnnee[Math.round(i * pas)]);
    return choisis.sort((a, b) => a.numero - b.numero);
}

// ---------- plan du musée (ressource) ----------

export function planDuMusee(faits: Fait[], base: URL): string {
    const compter = (pred: (f: Fait) => boolean) => faits.filter(pred).length;
    const lignesEtages = ETAGES.map((etage) => {
        const ici = faits.filter((f) => f.etage === etage);
        if (ici.length === 0) return `| ${etage} | — | 0 | — |`;
        const numeros = `${Math.min(...ici.map((f) => f.numero))}–${Math.max(...ici.map((f) => f.numero))}`;
        const annees = `${Math.min(...ici.map((f) => f.annee))}–${Math.max(...ici.map((f) => f.annee))}`;
        const imagines = ici.filter((f) => f.nature === 'imaginé').length;
        return `| ${etage} | ${annees} | ${ici.length} (${imagines} imaginés) | ${numeros} |`;
    });
    const lignesThemes = THEMES.map((theme) => `- ${theme} : ${compter((f) => f.theme === theme)} faits`);
    return [
        '# Plan du Musée des Souvenirs du Futur',
        '',
        `${faits.length} faits, de ${ANNEE_MIN} à ${ANNEE_MAX}, exposés dans un palais à trois étages. Les numéros suivent l'ordre de la visite.`,
        '',
        '| Étage | Années | Faits | Numéros |',
        '|---|---|---|---|',
        ...lignesEtages,
        '',
        'Chaque étage a une salle par thème :',
        ...lignesThemes,
        '',
        '## Réel ou imaginé',
        `- **réel** : une réussite qui a eu lieu (${compter((f) => f.nature === 'réel')} faits). Les textes n'ont pas encore de sources vérifiées : dates et chiffres à confirmer avant de les citer comme certains.`,
        `- **imaginé** : un « souvenir du futur » inventé pour le musée (${compter((f) => f.nature === 'imaginé')} faits). Ce n'est pas un événement réel.`,
        '',
        '## Ouvrir un fait',
        `Lien direct : \`${lienFait(base, 1).replace(/1$/, 'N')}\` (N = numéro du fait).`
    ].join('\n');
}
