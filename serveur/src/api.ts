// API des comptes visiteurs, sous /api. Tout est en JSON.
//
//   GET    /api/sante                   le serveur répond
//   GET    /api/session                 le compte connecté, ou null (jamais 401 : sert au chargement des pages)
//   POST   /api/comptes                 créer un compte (et ouvrir une session)
//   POST   /api/sessions                se connecter
//   DELETE /api/sessions/courante       se déconnecter
//   GET    /api/moi                     le compte connecté (réglages, visite, favoris)
//   PATCH  /api/moi                     rectifier son prénom ou son adresse e-mail (mot de passe demandé pour l'e-mail)
//   DELETE /api/moi                     supprimer son compte et toutes ses données
//   PUT    /api/moi/mot-de-passe        changer de mot de passe (ferme les autres sessions)
//   GET    /api/moi/export              télécharger toutes ses données (RGPD : accès et portabilité)
//   PATCH  /api/moi/reglages            changer des réglages d'accessibilité
//   POST   /api/moi/visite/etapes       noter l'étape de la visite où l'on est
//   POST   /api/moi/visite/pieces       noter des pièces vues
//   POST   /api/moi/visite/faits        visite par faits : noter le fait présenté (le dernier sert à reprendre)
//   PUT    /api/moi/favoris/:piece      ajouter un favori (idempotent)
//   DELETE /api/moi/favoris/:piece      retirer un favori (idempotent)
//
// Sécurité :
//  - session = jeton aléatoire de 256 bits dans un cookie HttpOnly, SameSite=Lax ; la base
//    n'en garde que l'empreinte SHA-256 ;
//  - requêtes qui écrivent : l'en-tête Origin, s'il est présent, doit être celui du site,
//    et le corps doit être du JSON (un formulaire d'un autre site ne peut pas en envoyer) ;
//  - limitation de débit par adresse, et par compte visé pour la connexion ;
//  - corps limité à 16 Kio ; réponses jamais mises en cache.
//
// RGPD :
//  - chaque visite repousse la suppression du compte pour inactivité (Base.marquerActif) ;
//  - purger() efface les sessions expirées, les comptes inactifs depuis 2 ans et les
//    adresses gardées en mémoire par la limitation de débit ; principal.ts l'appelle
//    au démarrage puis toutes les heures.

import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Base } from './base.ts';
import type { Config } from './config.ts';
import { journal } from './journal.ts';
import { Limiteur } from './limiteur.ts';
import { hacher, verifier, verifierLeurre } from './motdepasse.ts';
import * as valider from './validation.ts';
import { ErreurHttp } from './validation.ts';
import type { Objet } from './validation.ts';

const TAILLE_MAX_CORPS = 16 * 1024;
const FORME_JETON = /^[A-Za-z0-9_-]{43}$/;
const UN_JOUR = 24 * 60 * 60 * 1000;

export interface Limites {
    /** toutes les requêtes de l'API, par adresse */
    general: [parMinute: number, rafale: number];
    inscription: [number, number];
    /** essais de connexion, par adresse */
    connexion: [number, number];
    /** essais de connexion visant une même adresse e-mail, d'où qu'ils viennent */
    connexionCompte: [number, number];
}

export const LIMITES_PAR_DEFAUT: Limites = {
    general: [600, 200],
    inscription: [2, 10],
    connexion: [10, 20],
    connexionCompte: [2, 10]
};

interface Reponse {
    statut: number;
    corps?: unknown;
    entetes?: Record<string, string>;
}

interface Contexte {
    req: IncomingMessage;
    ip: string;
    params: string[];
    cookies: string[];
    /** empreinte du jeton de session reçu (valide ou non) */
    jeton: string | null;
    compteId: number | null;
    corps(): Promise<Objet>;
}

type Gestionnaire = (ctx: Contexte) => Promise<Reponse> | Reponse;

interface Route {
    methode: string;
    motif: RegExp;
    connecte: boolean;
    fn: Gestionnaire;
}

const empreinte = (jeton: string) => createHash('sha256').update(jeton).digest('hex');

function lireCookie(req: IncomingMessage, nom: string): string | null {
    for (const morceau of (req.headers.cookie ?? '').split(';')) {
        const i = morceau.indexOf('=');
        if (i > 0 && morceau.slice(0, i).trim() === nom) return morceau.slice(i + 1).trim();
    }
    return null;
}

async function lireJson(req: IncomingMessage): Promise<Objet> {
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
        throw new ErreurHttp(415, 'type_non_supporte', 'Le corps de la requête doit être du JSON (Content-Type: application/json).');
    }
    const trop = () => new ErreurHttp(413, 'trop_gros', 'Requête trop volumineuse.', undefined, { Connection: 'close' });
    if (Number(req.headers['content-length'] ?? 0) > TAILLE_MAX_CORPS) throw trop();
    const morceaux: Buffer[] = [];
    let taille = 0;
    for await (const morceau of req as AsyncIterable<Buffer>) {
        taille += morceau.length;
        if (taille > TAILLE_MAX_CORPS) throw trop();
        morceaux.push(morceau);
    }
    try {
        return valider.objet(JSON.parse(Buffer.concat(morceaux).toString('utf8')));
    } catch (erreur) {
        if (erreur instanceof ErreurHttp) throw erreur;
        throw new ErreurHttp(400, 'json_invalide', 'Le corps de la requête n’est pas du JSON valide.');
    }
}

export class Api {
    private readonly base: Base;
    private readonly config: Config;
    private readonly nomCookie: string;
    private readonly dureeSession: number;
    private readonly inactivite: number;
    private readonly limiteurs: Record<keyof Limites, Limiteur>;
    private readonly routes: Route[];

    constructor(base: Base, config: Config, limites: Limites = LIMITES_PAR_DEFAUT) {
        this.base = base;
        this.config = config;
        // le préfixe __Host- interdit au cookie tout autre domaine ou chemin, mais exige HTTPS
        this.nomCookie = config.cookieSecurise ? '__Host-musee_session' : 'musee_session';
        this.dureeSession = config.dureeSessionJours * UN_JOUR;
        this.inactivite = config.inactiviteJours * UN_JOUR;
        this.limiteurs = {
            general: new Limiteur(...limites.general),
            inscription: new Limiteur(...limites.inscription),
            connexion: new Limiteur(...limites.connexion),
            connexionCompte: new Limiteur(...limites.connexionCompte)
        };

        const r = (methode: string, chemin: string, connecte: boolean, fn: Gestionnaire): Route => ({
            methode,
            motif: new RegExp(`^${chemin.replace(':piece', '([^/]+)')}$`),
            connecte,
            fn
        });
        this.routes = [
            r('GET', '/api/sante', false, () => ({ statut: 200, corps: { ok: true } })),
            r('GET', '/api/session', false, (ctx) => this.session(ctx)),
            r('POST', '/api/comptes', false, (ctx) => this.inscrire(ctx)),
            r('POST', '/api/sessions', false, (ctx) => this.connecter(ctx)),
            r('DELETE', '/api/sessions/courante', false, (ctx) => this.deconnecter(ctx)),
            r('GET', '/api/moi', true, (ctx) => this.moi(ctx)),
            r('PATCH', '/api/moi', true, (ctx) => this.changerInfos(ctx)),
            r('DELETE', '/api/moi', true, (ctx) => this.supprimer(ctx)),
            r('PUT', '/api/moi/mot-de-passe', true, (ctx) => this.changerMotDePasse(ctx)),
            r('GET', '/api/moi/export', true, (ctx) => this.exporter(ctx)),
            r('PATCH', '/api/moi/reglages', true, (ctx) => this.changerReglages(ctx)),
            r('POST', '/api/moi/visite/etapes', true, (ctx) => this.noterEtape(ctx)),
            r('POST', '/api/moi/visite/pieces', true, (ctx) => this.noterPieces(ctx)),
            r('POST', '/api/moi/visite/faits', true, (ctx) => this.noterFait(ctx)),
            r('PUT', '/api/moi/favoris/:piece', true, (ctx) => this.ajouterFavori(ctx)),
            r('DELETE', '/api/moi/favoris/:piece', true, (ctx) => this.retirerFavori(ctx))
        ];
    }

    // ---------- aiguillage ----------
    async traiter(req: IncomingMessage, res: ServerResponse, chemin: string): Promise<void> {
        const debut = performance.now();
        const ctx = this.contexte(req);
        let reponse: Reponse;
        try {
            reponse = await this.executer(ctx, chemin);
        } catch (erreur) {
            reponse = this.versReponse(erreur);
        }
        this.envoyer(res, reponse, ctx.cookies, req.method === 'HEAD');
        journal.info('api', {
            methode: req.method,
            chemin,
            statut: reponse.statut,
            ms: Math.round(performance.now() - debut)
        });
    }

    private contexte(req: IncomingMessage): Contexte {
        const transmis = this.config.derriereProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim() : '';
        const brut = lireCookie(req, this.nomCookie);
        let corps: Promise<Objet> | null = null;
        return {
            req,
            ip: transmis || req.socket.remoteAddress || 'inconnue',
            params: [],
            cookies: [],
            jeton: brut && FORME_JETON.test(brut) ? empreinte(brut) : null,
            compteId: null,
            corps: () => (corps ??= lireJson(req))
        };
    }

    private async executer(ctx: Contexte, chemin: string): Promise<Reponse> {
        this.limiter('general', ctx.ip);
        const methode = ctx.req.method === 'HEAD' ? 'GET' : (ctx.req.method ?? 'GET');
        const candidates = this.routes.filter((r) => r.motif.test(chemin));
        if (!candidates.length) throw new ErreurHttp(404, 'introuvable', 'Cette adresse de l’API n’existe pas.');
        const route = candidates.find((r) => r.methode === methode);
        if (!route) {
            const permises = [...new Set(candidates.map((r) => r.methode))].join(', ');
            throw new ErreurHttp(405, 'methode_non_permise', 'Méthode non permise sur cette adresse.', undefined, { Allow: permises });
        }
        if (methode !== 'GET') this.verifierOrigine(ctx.req);
        ctx.params = (route.motif.exec(chemin) ?? []).slice(1);
        if (route.connecte) this.authentifier(ctx);
        return route.fn(ctx);
    }

    /** Protection CSRF : une requête qui écrit doit venir du site lui-même. */
    private verifierOrigine(req: IncomingMessage): void {
        const origine = req.headers.origin;
        if (origine) {
            let memeHote = false;
            try {
                memeHote = new URL(origine).host === req.headers.host;
            } catch {
                memeHote = false;
            }
            if (!memeHote && !this.config.originesAutorisees.includes(origine)) {
                throw new ErreurHttp(403, 'origine_refusee', 'Requête refusée : elle ne vient pas du site du musée.');
            }
        } else if (req.headers['sec-fetch-site'] === 'cross-site') {
            throw new ErreurHttp(403, 'origine_refusee', 'Requête refusée : elle ne vient pas du site du musée.');
        }
    }

    private limiter(nom: keyof Limites, cle: string): void {
        const decision = this.limiteurs[nom].consommer(cle);
        if (!decision.autorise) {
            const minutes = Math.ceil(decision.attendre / 60);
            throw new ErreurHttp(
                429,
                'trop_de_requetes',
                decision.attendre > 90
                    ? `Trop d’essais. Réessayez dans ${minutes} minutes.`
                    : `Trop d’essais. Réessayez dans ${decision.attendre} secondes.`,
                undefined,
                { 'Retry-After': String(decision.attendre) }
            );
        }
    }

    // ---------- sessions ----------
    private authentifier(ctx: Contexte): void {
        const session = ctx.jeton ? this.base.session(ctx.jeton) : undefined;
        if (!session) {
            if (ctx.jeton) ctx.cookies.push(this.cookie('', 0));   // cookie périmé : on l'efface
            throw new ErreurHttp(401, 'non_connecte', 'Vous n’êtes pas connecté, ou votre session a expiré.');
        }
        ctx.compteId = session.compteId;
        this.base.marquerActif(session.compteId);
        // session glissante : prolongée quand plus de la moitié de sa durée est passée
        if (session.expire.getTime() - Date.now() < this.dureeSession / 2) {
            const brut = lireCookie(ctx.req, this.nomCookie)!;
            this.base.prolongerSession(ctx.jeton!, new Date(Date.now() + this.dureeSession));
            ctx.cookies.push(this.cookie(brut, this.dureeSession));
        }
    }

    private ouvrirSession(ctx: Contexte, compteId: number): void {
        if (ctx.jeton) this.base.supprimerSession(ctx.jeton);   // jamais deux fois le même jeton (fixation de session)
        const jeton = randomBytes(32).toString('base64url');
        this.base.creerSession(empreinte(jeton), compteId, new Date(Date.now() + this.dureeSession));
        this.base.marquerActif(compteId);
        ctx.jeton = empreinte(jeton);
        ctx.cookies.push(this.cookie(jeton, this.dureeSession));
    }

    private cookie(valeur: string, dureeMs: number): string {
        return [
            `${this.nomCookie}=${valeur}`,
            'Path=/',
            `Max-Age=${Math.floor(dureeMs / 1000)}`,
            'HttpOnly',
            'SameSite=Lax',
            ...(this.config.cookieSecurise ? ['Secure'] : [])
        ].join('; ');
    }

    private compte(ctx: Contexte): Reponse {
        const c = this.compteVisible(ctx.compteId!);
        if (!c) throw new ErreurHttp(401, 'non_connecte', 'Ce compte n’existe plus.');
        return { statut: 200, corps: c };
    }

    /** Le compte tel que le site le reçoit, avec la date de suppression automatique. */
    private compteVisible(id: number) {
        const c = this.base.compteVisible(id);
        return c ? { ...c, suppressionAuto: this.suppressionAuto(c.actif) } : undefined;
    }

    /** Date à laquelle le compte sera supprimé si le visiteur ne revient pas. */
    private suppressionAuto(actif: string): string {
        return new Date(new Date(actif).getTime() + this.inactivite).toISOString();
    }

    // ---------- durées de conservation ----------
    /** Sessions expirées, comptes inactifs, adresses oubliables du limiteur de débit. */
    purger(maintenant = Date.now()): { sessions: number; comptes: number; cles: number } {
        const sessions = this.base.purgerSessions();
        const comptes = this.base.purgerComptesInactifs(new Date(maintenant - this.inactivite));
        let cles = 0;
        for (const limiteur of Object.values(this.limiteurs)) cles += limiteur.purger(maintenant);
        return { sessions, comptes, cles };
    }

    // ---------- inscription, connexion ----------
    private async inscrire(ctx: Contexte): Promise<Reponse> {
        this.limiter('inscription', ctx.ip);
        const b = await ctx.corps();
        const email = valider.email(b.email);
        const motDePasse = valider.nouveauMotDePasse(b.motDePasse);
        const prenom = valider.prenom(b.prenom);
        const reglages = valider.reglages(b.reglages);
        if (this.base.compteParEmail(email)) {
            throw new ErreurHttp(409, 'email_deja_pris', 'Un compte existe déjà avec cette adresse. Connectez-vous plutôt.', 'email');
        }
        const id = this.base.creerCompte({ email, prenom, empreinte: await hacher(motDePasse), reglages });
        this.ouvrirSession(ctx, id);
        journal.info('compte_cree', { compte: id });
        return { ...this.compte({ ...ctx, compteId: id }), statut: 201 };
    }

    private async connecter(ctx: Contexte): Promise<Reponse> {
        this.limiter('connexion', ctx.ip);
        const b = await ctx.corps();
        const email = valider.email(b.email);
        const motDePasse = valider.motDePasseSaisi(b.motDePasse);
        this.limiter('connexionCompte', email);
        const c = this.base.compteParEmail(email);
        const bon = c ? await verifier(motDePasse, c.mot_de_passe) : await verifierLeurre(motDePasse);
        if (!c || !bon) {
            throw new ErreurHttp(401, 'identifiants_incorrects', 'Adresse e-mail ou mot de passe incorrect.', 'motDePasse');
        }
        this.ouvrirSession(ctx, c.id);
        return this.compte({ ...ctx, compteId: c.id });
    }

    private deconnecter(ctx: Contexte): Reponse {
        if (ctx.jeton) this.base.supprimerSession(ctx.jeton);
        ctx.cookies.push(this.cookie('', 0));
        return { statut: 204 };
    }

    // ---------- le compte ----------
    /** Comme /api/moi, mais un visiteur sans compte reçoit { compte: null } au lieu d'une erreur 401. */
    private session(ctx: Contexte): Reponse {
        try {
            this.authentifier(ctx);
        } catch (erreur) {
            if (erreur instanceof ErreurHttp && erreur.statut === 401) return { statut: 200, corps: { compte: null } };
            throw erreur;
        }
        return { statut: 200, corps: { compte: this.compteVisible(ctx.compteId!) ?? null } };
    }

    private moi(ctx: Contexte): Reponse {
        return this.compte(ctx);
    }

    /** Rectification : prénom et/ou adresse e-mail. Changer d'adresse demande le mot de passe. */
    private async changerInfos(ctx: Contexte): Promise<Reponse> {
        const b = await ctx.corps();
        const id = ctx.compteId!;
        if (b.email !== undefined) {
            const email = valider.email(b.email);
            const c = this.base.compteParId(id);
            if (c && email !== c.email) {
                this.limiter('connexionCompte', `compte:${id}`);
                const motDePasse = valider.motDePasseSaisi(b.motDePasse);
                if (!(await verifier(motDePasse, c.mot_de_passe))) {
                    throw new ErreurHttp(403, 'mot_de_passe_incorrect', 'Mot de passe incorrect.', 'motDePasse');
                }
                this.base.changerEmail(id, email);
            }
        }
        if (b.prenom !== undefined) this.base.changerPrenom(id, valider.prenom(b.prenom));
        return this.compte(ctx);
    }

    private supprimer(ctx: Contexte): Reponse {
        this.base.supprimerCompte(ctx.compteId!);
        ctx.cookies.push(this.cookie('', 0));
        journal.info('compte_supprime', { compte: ctx.compteId });
        return { statut: 204 };
    }

    private async changerMotDePasse(ctx: Contexte): Promise<Reponse> {
        this.limiter('connexionCompte', `compte:${ctx.compteId}`);
        const b = await ctx.corps();
        const actuel = valider.motDePasseSaisi(b.actuel, 'actuel');
        const nouveau = valider.nouveauMotDePasse(b.nouveau, 'nouveau');
        const c = this.base.compteParId(ctx.compteId!);
        if (!c || !(await verifier(actuel, c.mot_de_passe))) {
            throw new ErreurHttp(403, 'mot_de_passe_incorrect', 'Mot de passe actuel incorrect.', 'actuel');
        }
        this.base.changerMotDePasse(c.id, await hacher(nouveau));
        this.base.supprimerAutresSessions(c.id, ctx.jeton);   // les autres appareils devront se reconnecter
        return { statut: 204 };
    }

    /** Toutes les données gardées sur le visiteur (droit d'accès, art. 15, et portabilité, art. 20). */
    private exporter(ctx: Contexte): Reponse {
        const { corps } = this.compte(ctx);
        return {
            statut: 200,
            corps: {
                musee: 'Musée des Souvenirs du Futur',
                exporte_le: new Date().toISOString(),
                note:
                    'Toutes les données que le musée garde sur vous. Le mot de passe n’est jamais stocké en clair : seule une empreinte irréversible est gardée, et elle n’apparaît pas ici. ' +
                    'Les sessions sont gardées sous forme d’empreinte du jeton, qui n’apparaît pas non plus. Les réponses au questionnaire de besoins ne sont jamais enregistrées.',
                conservation: `Votre compte et toutes ses données sont supprimés quand vous le demandez, ou automatiquement après ${Math.round(this.inactivite / UN_JOUR)} jours sans visite.`,
                politique: '/confidentialite.html',
                compte: corps,
                sessions: this.base.sessionsDuCompte(ctx.compteId!)
            },
            entetes: { 'Content-Disposition': 'attachment; filename="mes-donnees-musee-des-souvenirs-du-futur.json"' }
        };
    }

    // ---------- réglages, visite, favoris ----------
    private async changerReglages(ctx: Contexte): Promise<Reponse> {
        const id = ctx.compteId!;
        const r = valider.reglages(await ctx.corps(), this.base.reglages(id));
        this.base.changerReglages(id, r);
        return { statut: 200, corps: r };
    }

    private async noterEtape(ctx: Contexte): Promise<Reponse> {
        this.base.noterEtape(ctx.compteId!, valider.etape(await ctx.corps()));
        return { statut: 204 };
    }

    private async noterFait(ctx: Contexte): Promise<Reponse> {
        this.base.noterFait(ctx.compteId!, valider.fait(await ctx.corps()));
        return { statut: 204 };
    }

    private async noterPieces(ctx: Contexte): Promise<Reponse> {
        const b = await ctx.corps();
        const nouvelles = this.base.noterPieces(ctx.compteId!, valider.idsPieces(b.ids));
        return { statut: 200, corps: { nouvelles } };
    }

    private pieceDuChemin(ctx: Contexte): string {
        try {
            return valider.idPiece(decodeURIComponent(ctx.params[0] ?? ''));
        } catch {
            throw new ErreurHttp(400, 'requete_invalide', 'Identifiant de pièce invalide.', 'id');
        }
    }

    private async ajouterFavori(ctx: Contexte): Promise<Reponse> {
        const piece = this.pieceDuChemin(ctx);
        const favori = this.base.ajouterFavori(ctx.compteId!, piece, valider.piece(await ctx.corps()));
        return { statut: 200, corps: favori };
    }

    private retirerFavori(ctx: Contexte): Reponse {
        this.base.retirerFavori(ctx.compteId!, this.pieceDuChemin(ctx));
        return { statut: 204 };
    }

    // ---------- réponses ----------
    private versReponse(erreur: unknown): Reponse {
        if (erreur instanceof ErreurHttp) {
            return {
                statut: erreur.statut,
                corps: { erreur: { code: erreur.code, message: erreur.message, ...(erreur.champ ? { champ: erreur.champ } : {}) } },
                entetes: erreur.entetes
            };
        }
        journal.error('erreur_interne', { message: erreur instanceof Error ? erreur.message : String(erreur) });
        return {
            statut: 500,
            corps: { erreur: { code: 'erreur_interne', message: 'Le musée a rencontré un problème. Réessayez dans un instant.' } }
        };
    }

    private envoyer(res: ServerResponse, r: Reponse, cookies: string[], tete: boolean): void {
        const corps = r.corps === undefined ? '' : JSON.stringify(r.corps);
        res.writeHead(r.statut, {
            ...(corps ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(corps) } : {}),
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
            'Referrer-Policy': 'no-referrer',
            // permet à site/compte.js de reconnaître l'API (un serveur statique répondrait 404 sans cet en-tête)
            'X-Musee-Api': '1',
            ...(this.config.cookieSecurise ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
            ...(cookies.length ? { 'Set-Cookie': cookies } : {}),
            ...r.entetes
        });
        res.end(tete ? undefined : corps);
    }
}
