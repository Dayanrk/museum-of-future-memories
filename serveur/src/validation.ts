// Vérification de tout ce que le navigateur envoie. Rien n'entre dans la base sans
// passer par ici : types, longueurs, valeurs permises. Les messages sont ceux que le
// visiteur lit dans le formulaire ; `champ` dit à côté de quel champ les afficher.

export class ErreurHttp extends Error {
    readonly statut: number;
    readonly code: string;
    readonly champ: string | undefined;
    readonly entetes: Record<string, string>;

    constructor(statut: number, code: string, message: string, champ?: string, entetes: Record<string, string> = {}) {
        super(message);
        this.statut = statut;
        this.code = code;
        this.champ = champ;
        this.entetes = entetes;
    }
}

const invalide = (message: string, champ?: string) => new ErreurHttp(400, 'requete_invalide', message, champ);

export type Objet = Record<string, unknown>;

export function objet(valeur: unknown): Objet {
    if (typeof valeur !== 'object' || valeur === null || Array.isArray(valeur)) {
        throw invalide('Le corps de la requête doit être un objet JSON.');
    }
    return valeur as Objet;
}

// caractères de contrôle et séparateurs invisibles retirés des textes libres
const CONTROLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

function texte(valeur: unknown, champ: string, { max, min = 0, nom }: { max: number; min?: number; nom: string }): string {
    if (valeur === undefined || valeur === null) valeur = '';
    if (typeof valeur !== 'string') throw invalide(`${nom} doit être un texte.`, champ);
    const propre = valeur.replace(CONTROLE, '').trim();
    if (propre.length < min) throw invalide(`${nom} est obligatoire.`, champ);
    if (propre.length > max) throw invalide(`${nom} : ${max} caractères au maximum.`, champ);
    return propre;
}

// ---------- compte ----------
const FORME_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function email(valeur: unknown, champ = 'email'): string {
    if (typeof valeur !== 'string' || !valeur.trim()) throw invalide('Indiquez votre adresse e-mail.', champ);
    const propre = valeur.trim().toLowerCase();
    if (propre.length > 254 || !FORME_EMAIL.test(propre)) {
        throw invalide('Cette adresse ne semble pas valide. Exemple : prenom@exemple.fr', champ);
    }
    return propre;
}

export const MOT_DE_PASSE_MIN = 8;
const MOT_DE_PASSE_MAX = 256;

/** Mot de passe saisi pour se connecter : on ne vérifie que sa présence. */
export function motDePasseSaisi(valeur: unknown, champ = 'motDePasse'): string {
    if (typeof valeur !== 'string' || !valeur) throw invalide('Indiquez votre mot de passe.', champ);
    if (valeur.length > MOT_DE_PASSE_MAX) throw invalide('Mot de passe trop long.', champ);
    return valeur;
}

/** Nouveau mot de passe : 8 caractères au moins, comme le dit le formulaire. */
export function nouveauMotDePasse(valeur: unknown, champ = 'motDePasse'): string {
    if (typeof valeur !== 'string' || !valeur) throw invalide('Choisissez un mot de passe de 8 caractères minimum.', champ);
    if (valeur.length < MOT_DE_PASSE_MIN) throw invalide('Il faut 8 caractères au minimum.', champ);
    if (valeur.length > MOT_DE_PASSE_MAX) throw invalide(`${MOT_DE_PASSE_MAX} caractères au maximum.`, champ);
    return valeur;
}

export const prenom = (valeur: unknown) => texte(valeur, 'prenom', { max: 40, nom: 'Le prénom' });

// ---------- réglages d'accessibilité (les mêmes que site/compte.js) ----------
export interface Reglages {
    texte: 'normal' | 'grand' | 'tres-grand';
    contraste: boolean;
    calme: boolean;
    lisible: boolean;
    focus: boolean;
    voix: boolean;
    modeTexte: boolean;
}

export const REGLAGES_PAR_DEFAUT: Reglages = {
    texte: 'normal',
    contraste: false,
    calme: false,
    lisible: false,
    focus: false,
    voix: false,
    modeTexte: false
};

const TAILLES = new Set(['normal', 'grand', 'tres-grand']);
const OPTIONS = ['contraste', 'calme', 'lisible', 'focus', 'voix', 'modeTexte'] as const;

/**
 * Fusionne les réglages reçus avec `base`. Seules les clés connues sont gardées
 * (un réglage inconnu est ignoré, pas enregistré) ; une valeur du mauvais type est refusée.
 */
export function reglages(valeur: unknown, base: Reglages = REGLAGES_PAR_DEFAUT): Reglages {
    if (valeur === undefined || valeur === null) return { ...base };
    const r = objet(valeur);
    const resultat: Reglages = { ...base };
    if (r.texte !== undefined) {
        if (typeof r.texte !== 'string' || !TAILLES.has(r.texte)) throw invalide('Taille de texte inconnue.', 'texte');
        resultat.texte = r.texte as Reglages['texte'];
    }
    for (const cle of OPTIONS) {
        if (r[cle] === undefined) continue;
        if (typeof r[cle] !== 'boolean') throw invalide(`Le réglage « ${cle} » doit valoir true ou false.`, cle);
        resultat[cle] = r[cle];
    }
    return resultat;
}

/** Réglages relus depuis la base (JSON) : toujours complets, même si un ancien format traîne. */
export function reglagesStockes(json: string): Reglages {
    try {
        return reglages(JSON.parse(json));
    } catch {
        return { ...REGLAGES_PAR_DEFAUT };
    }
}

// ---------- visite et favoris ----------
// identifiant d'une pièce, fabriqué par Musee.idPiece() côté site : « 2016-alphago-bat-le-champion… »
const FORME_PIECE = /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/;
export const MAX_PIECES_PAR_ENVOI = 200;

export function idPiece(valeur: unknown, champ = 'id'): string {
    if (typeof valeur !== 'string' || !FORME_PIECE.test(valeur)) throw invalide('Identifiant de pièce invalide.', champ);
    return valeur;
}

export function idsPieces(valeur: unknown): string[] {
    if (!Array.isArray(valeur)) throw invalide('« ids » doit être une liste.', 'ids');
    if (valeur.length > MAX_PIECES_PAR_ENVOI) throw invalide(`${MAX_PIECES_PAR_ENVOI} pièces au maximum par envoi.`, 'ids');
    return [...new Set(valeur.map((v) => idPiece(v, 'ids')))];
}

function entier(valeur: unknown, champ: string, min: number, max: number): number {
    if (typeof valeur !== 'number' || !Number.isInteger(valeur) || valeur < min || valeur > max) {
        throw invalide(`« ${champ} » doit être un entier entre ${min} et ${max}.`, champ);
    }
    return valeur;
}

export interface Etape {
    index: number;
    total: number | null;
    titre: string;
}

export function etape(valeur: unknown): Etape {
    const e = objet(valeur);
    return {
        index: entier(e.index, 'index', 0, 999),
        total: e.total === undefined || e.total === null ? null : entier(e.total, 'total', 1, 1000),
        titre: texte(e.titre, 'titre', { max: 200, nom: 'Le titre' })
    };
}

export const NOMBRE_FAITS = 100;

export interface Fait {
    fait: number;
    titre: string;
}

/** Un fait de la visite par faits (accueil, #fait-N). */
export function fait(valeur: unknown): Fait {
    const f = objet(valeur);
    return {
        fait: entier(f.fait, 'fait', 1, NOMBRE_FAITS),
        titre: texte(f.titre, 'titre', { max: 200, nom: 'Le titre' })
    };
}

export interface Piece {
    annee: string;
    titre: string;
    theme: string;
    salle: string;
    etage: string;
}

const FORME_THEME = /^[a-z-]{0,30}$/;

export function piece(valeur: unknown): Piece {
    const p = objet(valeur);
    const annee = typeof p.annee === 'number' ? String(p.annee) : p.annee;
    const theme = texte(p.theme, 'theme', { max: 30, nom: 'Le thème' });
    if (!FORME_THEME.test(theme)) throw invalide('Thème inconnu.', 'theme');
    return {
        annee: texte(annee, 'annee', { min: 1, max: 12, nom: "L'année" }),
        titre: texte(p.titre, 'titre', { min: 1, max: 200, nom: 'Le titre' }),
        theme,
        salle: texte(p.salle, 'salle', { max: 80, nom: 'La salle' }),
        etage: texte(p.etage, 'etage', { max: 40, nom: "L'étage" })
    };
}
