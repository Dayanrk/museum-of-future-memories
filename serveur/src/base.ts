// Base de données des comptes : un seul fichier SQLite (node:sqlite, intégré à Node).
//
// Ce qui est gardé, et rien d'autre (minimisation, RGPD) :
//  - le compte : adresse e-mail, prénom facultatif, empreinte du mot de passe ;
//  - les réglages d'accessibilité (jamais les réponses au questionnaire de besoins) ;
//  - la progression : étapes et pièces vues, dernière étape ;
//  - les favoris ;
//  - la date de la dernière visite (actif_le), qui sert seulement à supprimer les
//    comptes abandonnés ;
//  - les sessions, sous forme d'empreinte SHA-256 du jeton (le jeton lui-même n'est
//    que dans le cookie du visiteur).
// Supprimer un compte efface tout le reste (ON DELETE CASCADE).
//
// Durées de conservation, appliquées par le code (principal.ts, toutes les heures) :
//  - session : 30 jours après la dernière visite (purgerSessions) ;
//  - compte : supprimé avec toutes ses données après 2 ans sans visite
//    (purgerComptesInactifs, MUSEE_INACTIVITE_JOURS), ou dès que le visiteur le demande.

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ErreurHttp, REGLAGES_PAR_DEFAUT, reglagesStockes } from './validation.ts';
import type { Etape, Fait, Piece, Reglages } from './validation.ts';

const MIGRATIONS = [
    // version 1
    `
    CREATE TABLE comptes (
        id                    INTEGER PRIMARY KEY,
        email                 TEXT NOT NULL UNIQUE,
        prenom                TEXT NOT NULL DEFAULT '',
        mot_de_passe          TEXT NOT NULL,
        reglages              TEXT NOT NULL DEFAULT '{}',
        visite_debut          TEXT,
        visite_derniere       INTEGER,
        visite_derniere_titre TEXT,
        visite_total          INTEGER,
        cree                  TEXT NOT NULL,
        maj                   TEXT NOT NULL
    ) STRICT;

    CREATE TABLE sessions (
        jeton     TEXT PRIMARY KEY,
        compte_id INTEGER NOT NULL REFERENCES comptes(id) ON DELETE CASCADE,
        cree      TEXT NOT NULL,
        expire    TEXT NOT NULL
    ) STRICT;
    CREATE INDEX sessions_compte ON sessions(compte_id);
    CREATE INDEX sessions_expire ON sessions(expire);

    CREATE TABLE etapes_vues (
        compte_id INTEGER NOT NULL REFERENCES comptes(id) ON DELETE CASCADE,
        etape     INTEGER NOT NULL,
        PRIMARY KEY (compte_id, etape)
    ) STRICT;

    CREATE TABLE pieces_vues (
        compte_id INTEGER NOT NULL REFERENCES comptes(id) ON DELETE CASCADE,
        piece     TEXT NOT NULL,
        vue_le    TEXT NOT NULL,
        PRIMARY KEY (compte_id, piece)
    ) STRICT;

    CREATE TABLE favoris (
        compte_id INTEGER NOT NULL REFERENCES comptes(id) ON DELETE CASCADE,
        piece     TEXT NOT NULL,
        annee     TEXT NOT NULL,
        titre     TEXT NOT NULL,
        theme     TEXT NOT NULL DEFAULT '',
        salle     TEXT NOT NULL DEFAULT '',
        etage     TEXT NOT NULL DEFAULT '',
        ajoutee   TEXT NOT NULL,
        PRIMARY KEY (compte_id, piece)
    ) STRICT;
    `,
    // version 2 : la visite par faits (accueil, #fait-N) retient le dernier fait vu
    `
    ALTER TABLE comptes ADD COLUMN visite_dernier_fait INTEGER;
    ALTER TABLE comptes ADD COLUMN visite_dernier_fait_titre TEXT;
    `,
    // version 3 (RGPD) :
    //  - actif_le : date de la dernière visite, pour supprimer les comptes inactifs depuis 2 ans ;
    //  - pieces_vues.vue_le retiré : la date de chaque pièce vue n'était lue nulle part
    //    (minimisation : on ne garde pas une donnée qui ne sert à rien).
    `
    ALTER TABLE comptes ADD COLUMN actif_le TEXT;
    UPDATE comptes SET actif_le = maj;
    CREATE INDEX comptes_actif ON comptes(actif_le);
    ALTER TABLE pieces_vues DROP COLUMN vue_le;
    `
];

// garde-fous contre un compte qui grossirait sans fin
export const MAX_FAVORIS = 500;
export const MAX_PIECES_VUES = 2000;

export interface LigneCompte {
    id: number;
    email: string;
    prenom: string;
    mot_de_passe: string;
}

export interface Favori extends Piece {
    id: string;
    ajoutee: string;
}

/** Le compte tel que le site le reçoit (même forme que l'ancien compte local de compte.js). */
export interface CompteVisible {
    email: string;
    prenom: string;
    cree: string;
    maj: string;
    billet: string;
    reglages: Reglages;
    visite: {
        debut: string | null;
        derniere: number | null;
        derniereTitre: string | null;
        totalVues: number | null;
        /** visite par faits : dernier fait présenté (1 à 100) */
        dernierFait: number | null;
        dernierFaitTitre: string | null;
        vues: number[];
        pieces: string[];
    };
    favoris: Favori[];
    /** dernière visite : le compte est supprimé après une longue inactivité */
    actif: string;
}

/** Une session ouverte, telle qu'elle figure dans l'export des données (sans le jeton). */
export interface SessionExportee {
    ouverte_le: string;
    expire_le: string;
}

type Ligne = Record<string, unknown>;
const maintenant = () => new Date().toISOString();

export class Base {
    readonly db: DatabaseSync;

    constructor(fichier: string) {
        if (fichier !== ':memory:') mkdirSync(dirname(fichier), { recursive: true });
        this.db = new DatabaseSync(fichier, { enableForeignKeyConstraints: true });
        if (fichier !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
        this.db.exec('PRAGMA busy_timeout = 5000;');
        this.migrer();
    }

    private migrer(): void {
        const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
        for (let v = version; v < MIGRATIONS.length; v++) {
            this.transaction(() => {
                this.db.exec(MIGRATIONS[v]!);
                this.db.exec(`PRAGMA user_version = ${v + 1}`);
            });
        }
    }

    transaction<T>(fn: () => T): T {
        this.db.exec('BEGIN IMMEDIATE');
        try {
            const resultat = fn();
            this.db.exec('COMMIT');
            return resultat;
        } catch (erreur) {
            this.db.exec('ROLLBACK');
            throw erreur;
        }
    }

    fermer(): void {
        if (this.db.isOpen) this.db.close();
    }

    // ---------- comptes ----------
    creerCompte(c: { email: string; prenom: string; empreinte: string; reglages: Reglages }): number {
        const date = maintenant();
        try {
            const r = this.db
                .prepare('INSERT INTO comptes (email, prenom, mot_de_passe, reglages, cree, maj, actif_le) VALUES (?, ?, ?, ?, ?, ?, ?)')
                .run(c.email, c.prenom, c.empreinte, JSON.stringify(c.reglages), date, date, date);
            return Number(r.lastInsertRowid);
        } catch (erreur) {
            if (/UNIQUE/.test(String((erreur as Error).message))) {
                throw new ErreurHttp(409, 'email_deja_pris', 'Un compte existe déjà avec cette adresse. Connectez-vous plutôt.', 'email');
            }
            throw erreur;
        }
    }

    compteParEmail(email: string): LigneCompte | undefined {
        return this.db.prepare('SELECT id, email, prenom, mot_de_passe FROM comptes WHERE email = ?').get(email) as
            | LigneCompte
            | undefined;
    }

    compteParId(id: number): LigneCompte | undefined {
        return this.db.prepare('SELECT id, email, prenom, mot_de_passe FROM comptes WHERE id = ?').get(id) as
            | LigneCompte
            | undefined;
    }

    private toucher(id: number): void {
        this.db.prepare('UPDATE comptes SET maj = ? WHERE id = ?').run(maintenant(), id);
    }

    changerPrenom(id: number, prenom: string): void {
        this.db.prepare('UPDATE comptes SET prenom = ?, maj = ? WHERE id = ?').run(prenom, maintenant(), id);
    }

    /** Rectification de l'adresse e-mail (RGPD, droit de rectification). */
    changerEmail(id: number, email: string): void {
        try {
            this.db.prepare('UPDATE comptes SET email = ?, maj = ? WHERE id = ?').run(email, maintenant(), id);
        } catch (erreur) {
            if (/UNIQUE/.test(String((erreur as Error).message))) {
                throw new ErreurHttp(409, 'email_deja_pris', 'Un autre compte utilise déjà cette adresse.', 'email');
            }
            throw erreur;
        }
    }

    /** Le visiteur est revenu : repousse la suppression pour inactivité (au plus une écriture par jour). */
    marquerActif(id: number): void {
        const date = new Date();
        const hier = new Date(date.getTime() - 24 * 60 * 60 * 1000).toISOString();
        this.db
            .prepare('UPDATE comptes SET actif_le = ? WHERE id = ? AND (actif_le IS NULL OR actif_le < ?)')
            .run(date.toISOString(), id, hier);
    }

    /** Supprime les comptes sans visite depuis `avant`, avec toutes leurs données. Renvoie leur nombre. */
    purgerComptesInactifs(avant: Date): number {
        return Number(this.db.prepare('DELETE FROM comptes WHERE actif_le < ?').run(avant.toISOString()).changes);
    }

    changerMotDePasse(id: number, empreinte: string): void {
        this.db.prepare('UPDATE comptes SET mot_de_passe = ?, maj = ? WHERE id = ?').run(empreinte, maintenant(), id);
    }

    supprimerCompte(id: number): void {
        this.db.prepare('DELETE FROM comptes WHERE id = ?').run(id);
    }

    // ---------- réglages ----------
    reglages(id: number): Reglages {
        const l = this.db.prepare('SELECT reglages FROM comptes WHERE id = ?').get(id) as { reglages: string } | undefined;
        return l ? reglagesStockes(l.reglages) : { ...REGLAGES_PAR_DEFAUT };
    }

    changerReglages(id: number, r: Reglages): void {
        this.db.prepare('UPDATE comptes SET reglages = ?, maj = ? WHERE id = ?').run(JSON.stringify(r), maintenant(), id);
    }

    // ---------- visite ----------
    noterEtape(id: number, e: Etape): void {
        this.transaction(() => {
            const date = maintenant();
            this.db
                .prepare(
                    `UPDATE comptes SET visite_debut = COALESCE(visite_debut, ?), visite_derniere = ?,
                     visite_derniere_titre = ?, visite_total = COALESCE(?, visite_total), maj = ? WHERE id = ?`
                )
                .run(date, e.index, e.titre || null, e.total, date, id);
            this.db.prepare('INSERT OR IGNORE INTO etapes_vues (compte_id, etape) VALUES (?, ?)').run(id, e.index);
        });
    }

    /** Visite par faits : retient le dernier fait présenté et le compte parmi les pièces vues (« fait-12 »). */
    noterFait(id: number, f: Fait): void {
        this.transaction(() => {
            const date = maintenant();
            this.db
                .prepare(
                    `UPDATE comptes SET visite_debut = COALESCE(visite_debut, ?), visite_dernier_fait = ?,
                     visite_dernier_fait_titre = ?, maj = ? WHERE id = ?`
                )
                .run(date, f.fait, f.titre || null, date, id);
            this.db.prepare('INSERT OR IGNORE INTO pieces_vues (compte_id, piece) VALUES (?, ?)').run(id, `fait-${f.fait}`);
        });
    }

    /** Ajoute les pièces vues (celles déjà notées sont ignorées). Renvoie le nombre de nouvelles. */
    noterPieces(id: number, ids: string[]): number {
        if (!ids.length) return 0;
        return this.transaction(() => {
            const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM pieces_vues WHERE compte_id = ?').get(id) as { n: number };
            const place = Math.max(0, MAX_PIECES_VUES - n);
            const inserer = this.db.prepare('INSERT OR IGNORE INTO pieces_vues (compte_id, piece) VALUES (?, ?)');
            const date = maintenant();
            let nouvelles = 0;
            for (const piece of ids) {
                if (nouvelles >= place) break;
                nouvelles += Number(inserer.run(id, piece).changes);
            }
            if (nouvelles) {
                this.db.prepare('UPDATE comptes SET visite_debut = COALESCE(visite_debut, ?), maj = ? WHERE id = ?').run(date, date, id);
            }
            return nouvelles;
        });
    }

    // ---------- favoris ----------
    /** Ajoute un favori (sans effet s'il y est déjà : on garde sa date d'ajout). */
    ajouterFavori(id: number, piece: string, p: Piece): Favori {
        return this.transaction(() => {
            const existant = this.favori(id, piece);
            if (existant) return existant;
            const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM favoris WHERE compte_id = ?').get(id) as { n: number };
            if (n >= MAX_FAVORIS) throw new ErreurHttp(409, 'trop_de_favoris', `${MAX_FAVORIS} favoris au maximum.`);
            this.db
                .prepare('INSERT INTO favoris (compte_id, piece, annee, titre, theme, salle, etage, ajoutee) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
                .run(id, piece, p.annee, p.titre, p.theme, p.salle, p.etage, maintenant());
            this.toucher(id);
            return this.favori(id, piece)!;
        });
    }

    retirerFavori(id: number, piece: string): boolean {
        const r = this.db.prepare('DELETE FROM favoris WHERE compte_id = ? AND piece = ?').run(id, piece);
        if (r.changes) this.toucher(id);
        return Number(r.changes) > 0;
    }

    private favori(id: number, piece: string): Favori | undefined {
        const l = this.db
            .prepare('SELECT piece, annee, titre, theme, salle, etage, ajoutee FROM favoris WHERE compte_id = ? AND piece = ?')
            .get(id, piece);
        return l ? versFavori(l) : undefined;
    }

    // ---------- le compte complet, pour le site ----------
    compteVisible(id: number): CompteVisible | undefined {
        const c = this.db.prepare('SELECT * FROM comptes WHERE id = ?').get(id) as Ligne | undefined;
        if (!c) return undefined;
        const vues = this.db.prepare('SELECT etape FROM etapes_vues WHERE compte_id = ? ORDER BY rowid').all(id) as { etape: number }[];
        const pieces = this.db.prepare('SELECT piece FROM pieces_vues WHERE compte_id = ? ORDER BY rowid').all(id) as { piece: string }[];
        const favoris = this.db
            .prepare('SELECT piece, annee, titre, theme, salle, etage, ajoutee FROM favoris WHERE compte_id = ? ORDER BY rowid')
            .all(id);
        return {
            email: c.email as string,
            prenom: c.prenom as string,
            cree: c.cree as string,
            maj: c.maj as string,
            billet: `2046-${String(id).padStart(5, '0')}`,
            reglages: reglagesStockes(c.reglages as string),
            visite: {
                debut: (c.visite_debut as string | null) ?? null,
                derniere: (c.visite_derniere as number | null) ?? null,
                derniereTitre: (c.visite_derniere_titre as string | null) ?? null,
                totalVues: (c.visite_total as number | null) ?? null,
                dernierFait: (c.visite_dernier_fait as number | null) ?? null,
                dernierFaitTitre: (c.visite_dernier_fait_titre as string | null) ?? null,
                vues: vues.map((v) => v.etape),
                pieces: pieces.map((p) => p.piece)
            },
            favoris: favoris.map(versFavori),
            actif: (c.actif_le as string | null) ?? (c.maj as string)
        };
    }

    // ---------- sessions ----------
    creerSession(empreinteJeton: string, compteId: number, expire: Date): void {
        this.db
            .prepare('INSERT INTO sessions (jeton, compte_id, cree, expire) VALUES (?, ?, ?, ?)')
            .run(empreinteJeton, compteId, maintenant(), expire.toISOString());
    }

    session(empreinteJeton: string): { compteId: number; expire: Date } | undefined {
        const l = this.db
            .prepare('SELECT compte_id, expire FROM sessions WHERE jeton = ? AND expire > ?')
            .get(empreinteJeton, maintenant()) as { compte_id: number; expire: string } | undefined;
        return l ? { compteId: l.compte_id, expire: new Date(l.expire) } : undefined;
    }

    prolongerSession(empreinteJeton: string, expire: Date): void {
        this.db.prepare('UPDATE sessions SET expire = ? WHERE jeton = ?').run(expire.toISOString(), empreinteJeton);
    }

    supprimerSession(empreinteJeton: string): void {
        this.db.prepare('DELETE FROM sessions WHERE jeton = ?').run(empreinteJeton);
    }

    /** Ferme toutes les sessions d'un compte, sauf éventuellement celle en cours. */
    supprimerAutresSessions(compteId: number, sauf: string | null): void {
        this.db.prepare('DELETE FROM sessions WHERE compte_id = ? AND jeton IS NOT ?').run(compteId, sauf);
    }

    /** Les sessions ouvertes d'un compte, pour l'export (jamais l'empreinte du jeton). */
    sessionsDuCompte(compteId: number): SessionExportee[] {
        return this.db
            .prepare('SELECT cree AS ouverte_le, expire AS expire_le FROM sessions WHERE compte_id = ? ORDER BY cree')
            .all(compteId) as unknown as SessionExportee[];
    }

    purgerSessions(): number {
        return Number(this.db.prepare('DELETE FROM sessions WHERE expire <= ?').run(maintenant()).changes);
    }
}

function versFavori(l: Ligne): Favori {
    return {
        id: l.piece as string,
        annee: l.annee as string,
        titre: l.titre as string,
        theme: l.theme as string,
        salle: l.salle as string,
        etage: l.etage as string,
        ajoutee: l.ajoutee as string
    };
}
