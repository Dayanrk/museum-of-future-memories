// Tests de bout en bout : un vrai serveur HTTP sur un port libre, une base en mémoire.
// Lancer : npm test (dans serveur/)

import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { LIMITES_PAR_DEFAUT } from '../src/api.ts';
import type { Limites } from '../src/api.ts';
import { creerApplication } from '../src/app.ts';
import { Base } from '../src/base.ts';
import { lireConfig } from '../src/config.ts';
import { Limiteur } from '../src/limiteur.ts';

// un petit site factice, pour les fichiers statiques
const SITE = mkdtempSync(join(tmpdir(), 'musee-site-'));
writeFileSync(join(SITE, 'index.html'), '<!doctype html><title>Musée</title>');
mkdirSync(join(SITE, 'assets'));
writeFileSync(join(SITE, 'assets', 'video.mp4'), Buffer.alloc(1000, 7));
writeFileSync(join(SITE, '.secret'), 'caché');

async function demarrer(limites: Limites = { ...LIMITES_PAR_DEFAUT, inscription: [600, 600], connexion: [600, 600] }) {
    const config = { ...lireConfig({}), dossierSite: SITE, fichierBase: ':memory:' };
    const base = new Base(':memory:');
    const serveur = creerApplication(config, base, limites);
    await new Promise<void>((ok) => serveur.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    return {
        url,
        base,
        serveur,
        fermer: () => new Promise<void>((ok) => { serveur.closeAllConnections(); serveur.close(() => { base.fermer(); ok(); }); })
    };
}

/** Un navigateur minimal : garde le cookie de session entre les requêtes. */
class Visiteur {
    cookie = '';
    readonly url: string;
    constructor(url: string) {
        this.url = url;
    }
    async req(methode: string, chemin: string, corps?: unknown, entetes: Record<string, string> = {}) {
        const r = await fetch(this.url + chemin, {
            method: methode,
            headers: {
                ...(corps !== undefined ? { 'Content-Type': 'application/json' } : {}),
                ...(this.cookie ? { Cookie: this.cookie } : {}),
                ...entetes
            },
            body: corps === undefined ? undefined : JSON.stringify(corps)
        });
        const pose = r.headers.getSetCookie().find((c) => c.startsWith('musee_session='));
        if (pose) this.cookie = /Max-Age=0\b/.test(pose) ? '' : pose.split(';')[0]!;
        const texte = await r.text();
        let json: any = null;
        try {
            json = texte ? JSON.parse(texte) : null;
        } catch {
            json = null;
        }
        return { statut: r.status, json, entetes: r.headers, setCookie: pose };
    }
    inscrire(email = 'ada@exemple.fr', extra: Record<string, unknown> = {}) {
        return this.req('POST', '/api/comptes', { prenom: 'Ada', email, motDePasse: 'un-mot-de-passe', ...extra });
    }
}

describe('comptes et sessions', () => {
    let s: Awaited<ReturnType<typeof demarrer>>;
    before(async () => { s = await demarrer(); });
    after(() => s.fermer());

    test('sans session, /api/moi répond 401 et se signale comme API du musée', async () => {
        const r = await new Visiteur(s.url).req('GET', '/api/moi');
        assert.equal(r.statut, 401);
        assert.equal(r.entetes.get('x-musee-api'), '1');
        assert.equal(r.entetes.get('cache-control'), 'no-store');
        assert.equal(r.json.erreur.code, 'non_connecte');
    });

    test('/api/session : { compte: null } sans session (pas de 401), le compte avec', async () => {
        const v = new Visiteur(s.url);
        const sans = await v.req('GET', '/api/session');
        assert.equal(sans.statut, 200);
        assert.deepEqual(sans.json, { compte: null });
        assert.equal(sans.entetes.get('x-musee-api'), '1');
        await v.inscrire('session@exemple.fr');
        const avec = await v.req('GET', '/api/session');
        assert.equal(avec.json.compte.email, 'session@exemple.fr');
        const perime = await new Visiteur(s.url).req('GET', '/api/session', undefined, { Cookie: 'musee_session=' + 'B'.repeat(43) });
        assert.deepEqual(perime.json, { compte: null });
        assert.match(perime.setCookie!, /Max-Age=0/);   // le cookie périmé est effacé
    });

    test('inscription : compte créé, session ouverte, cookie HttpOnly SameSite=Lax', async () => {
        const v = new Visiteur(s.url);
        const r = await v.inscrire('Grace@Exemple.FR', { reglages: { texte: 'grand', calme: true, inconnu: 'ignoré' } });
        assert.equal(r.statut, 201);
        assert.equal(r.json.email, 'grace@exemple.fr');
        assert.equal(r.json.prenom, 'Ada');
        assert.match(r.json.billet, /^2046-\d{5}$/);
        assert.deepEqual(r.json.reglages, { texte: 'grand', contraste: false, calme: true, lisible: false, focus: false, voix: false, modeTexte: false });
        assert.equal('inconnu' in r.json.reglages, false);
        assert.equal('mot_de_passe' in r.json, false);
        assert.match(r.setCookie!, /HttpOnly/);
        assert.match(r.setCookie!, /SameSite=Lax/);
        assert.doesNotMatch(r.setCookie!, /Secure/);   // pas en HTTP local
        const moi = await v.req('GET', '/api/moi');
        assert.equal(moi.statut, 200);
        assert.equal(moi.json.email, 'grace@exemple.fr');
    });

    test('le mot de passe et le jeton ne sont jamais stockés en clair', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('clair@exemple.fr');
        const ligne = s.base.db.prepare('SELECT mot_de_passe FROM comptes WHERE email = ?').get('clair@exemple.fr') as { mot_de_passe: string };
        assert.match(ligne.mot_de_passe, /^scrypt\$15\$8\$3\$/);
        assert.doesNotMatch(ligne.mot_de_passe, /un-mot-de-passe/);
        const jeton = v.cookie.split('=')[1]!;
        const sessions = s.base.db.prepare('SELECT jeton FROM sessions').all() as { jeton: string }[];
        assert.ok(sessions.length > 0);
        assert.ok(sessions.every((x) => x.jeton !== jeton && /^[0-9a-f]{64}$/.test(x.jeton)));
    });

    test('inscription : adresse déjà prise (409), champs invalides (400 avec le champ fautif)', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('double@exemple.fr');
        const doublon = await new Visiteur(s.url).inscrire('DOUBLE@exemple.fr');
        assert.equal(doublon.statut, 409);
        assert.equal(doublon.json.erreur.champ, 'email');

        const court = await new Visiteur(s.url).req('POST', '/api/comptes', { email: 'x@exemple.fr', motDePasse: 'court' });
        assert.equal(court.statut, 400);
        assert.equal(court.json.erreur.champ, 'motDePasse');

        const mauvaisEmail = await new Visiteur(s.url).req('POST', '/api/comptes', { email: 'pas-une-adresse', motDePasse: 'un-mot-de-passe' });
        assert.equal(mauvaisEmail.statut, 400);
        assert.equal(mauvaisEmail.json.erreur.champ, 'email');

        const mauvaisReglage = await new Visiteur(s.url).inscrire('reglage@exemple.fr', { reglages: { texte: 'immense' } });
        assert.equal(mauvaisReglage.statut, 400);
    });

    test('le prénom est nettoyé et limité à 40 caractères', async () => {
        const r = await new Visiteur(s.url).inscrire('prenom@exemple.fr', { prenom: '  Zoé\u0000 ' + 'x'.repeat(10) + '  ' });
        assert.equal(r.statut, 201);
        assert.equal(r.json.prenom, 'Zoé' + 'x'.repeat(10));
        const long = await new Visiteur(s.url).inscrire('long@exemple.fr', { prenom: 'x'.repeat(41) });
        assert.equal(long.statut, 400);
        assert.equal(long.json.erreur.champ, 'prenom');
    });

    test('connexion : bonne et mauvaise, même message que l’adresse existe ou non', async () => {
        await new Visiteur(s.url).inscrire('connexion@exemple.fr');
        const v = new Visiteur(s.url);
        const bonne = await v.req('POST', '/api/sessions', { email: ' Connexion@exemple.fr ', motDePasse: 'un-mot-de-passe' });
        assert.equal(bonne.statut, 200);
        assert.equal(bonne.json.email, 'connexion@exemple.fr');
        assert.ok(v.cookie);

        const fausse = await new Visiteur(s.url).req('POST', '/api/sessions', { email: 'connexion@exemple.fr', motDePasse: 'pas-le-bon' });
        const inconnue = await new Visiteur(s.url).req('POST', '/api/sessions', { email: 'personne@exemple.fr', motDePasse: 'pas-le-bon' });
        assert.equal(fausse.statut, 401);
        assert.equal(inconnue.statut, 401);
        assert.deepEqual(fausse.json, inconnue.json);
        assert.equal(fausse.json.erreur.champ, 'motDePasse');
    });

    test('une nouvelle connexion remplace le jeton (pas de fixation de session)', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('fixation@exemple.fr');
        const ancien = v.cookie;
        await v.req('POST', '/api/sessions', { email: 'fixation@exemple.fr', motDePasse: 'un-mot-de-passe' });
        assert.notEqual(v.cookie, ancien);
        const avecAncien = await new Visiteur(s.url).req('GET', '/api/moi', undefined, { Cookie: ancien });
        assert.equal(avecAncien.statut, 401);
    });

    test('déconnexion : la session est fermée côté serveur et le cookie effacé', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('deconnexion@exemple.fr');
        const jeton = v.cookie;
        const r = await v.req('DELETE', '/api/sessions/courante');
        assert.equal(r.statut, 204);
        assert.match(r.setCookie!, /Max-Age=0/);
        const apres = await new Visiteur(s.url).req('GET', '/api/moi', undefined, { Cookie: jeton });
        assert.equal(apres.statut, 401);
    });

    test('un cookie inventé ne donne accès à rien', async () => {
        const r = await new Visiteur(s.url).req('GET', '/api/moi', undefined, { Cookie: 'musee_session=' + 'A'.repeat(43) });
        assert.equal(r.statut, 401);
        assert.match(r.setCookie!, /Max-Age=0/);
    });

    test('changer de mot de passe : vérifie l’ancien, ferme les autres sessions, garde la courante', async () => {
        const pc = new Visiteur(s.url);
        await pc.inscrire('mdp@exemple.fr');
        const telephone = new Visiteur(s.url);
        await telephone.req('POST', '/api/sessions', { email: 'mdp@exemple.fr', motDePasse: 'un-mot-de-passe' });

        const faux = await pc.req('PUT', '/api/moi/mot-de-passe', { actuel: 'pas-le-bon', nouveau: 'nouveau-mot-de-passe' });
        assert.equal(faux.statut, 403);
        assert.equal(faux.json.erreur.champ, 'actuel');
        const tropCourt = await pc.req('PUT', '/api/moi/mot-de-passe', { actuel: 'un-mot-de-passe', nouveau: 'court' });
        assert.equal(tropCourt.statut, 400);
        assert.equal(tropCourt.json.erreur.champ, 'nouveau');

        const ok = await pc.req('PUT', '/api/moi/mot-de-passe', { actuel: 'un-mot-de-passe', nouveau: 'nouveau-mot-de-passe' });
        assert.equal(ok.statut, 204);
        assert.equal((await pc.req('GET', '/api/moi')).statut, 200);
        assert.equal((await telephone.req('GET', '/api/moi')).statut, 401);
        const ancien = await new Visiteur(s.url).req('POST', '/api/sessions', { email: 'mdp@exemple.fr', motDePasse: 'un-mot-de-passe' });
        assert.equal(ancien.statut, 401);
        const nouveau = await new Visiteur(s.url).req('POST', '/api/sessions', { email: 'mdp@exemple.fr', motDePasse: 'nouveau-mot-de-passe' });
        assert.equal(nouveau.statut, 200);
    });

    test('changer de prénom', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('renommer@exemple.fr');
        const r = await v.req('PATCH', '/api/moi', { prenom: 'Hypatie' });
        assert.equal(r.statut, 200);
        assert.equal(r.json.prenom, 'Hypatie');
    });

    test('RGPD, rectification : changer d’adresse e-mail demande le mot de passe', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('ancienne@exemple.fr');
        await new Visiteur(s.url).inscrire('prise@exemple.fr');
        const sans = await v.req('PATCH', '/api/moi', { email: 'nouvelle@exemple.fr' });
        assert.equal(sans.statut, 400);
        assert.equal(sans.json.erreur.champ, 'motDePasse');
        const faux = await v.req('PATCH', '/api/moi', { email: 'nouvelle@exemple.fr', motDePasse: 'pas-le-bon' });
        assert.equal(faux.statut, 403);
        const prise = await v.req('PATCH', '/api/moi', { email: 'prise@exemple.fr', motDePasse: 'un-mot-de-passe' });
        assert.equal(prise.statut, 409);
        assert.equal(prise.json.erreur.champ, 'email');
        // même adresse (casse différente) : rien à vérifier, le prénom change seul
        const meme = await v.req('PATCH', '/api/moi', { email: 'Ancienne@Exemple.fr', prenom: 'Émilie' });
        assert.equal(meme.statut, 200);
        assert.equal(meme.json.prenom, 'Émilie');
        const ok = await v.req('PATCH', '/api/moi', { email: 'Nouvelle@Exemple.fr', motDePasse: 'un-mot-de-passe' });
        assert.equal(ok.statut, 200);
        assert.equal(ok.json.email, 'nouvelle@exemple.fr');
        const avant = await new Visiteur(s.url).req('POST', '/api/sessions', { email: 'ancienne@exemple.fr', motDePasse: 'un-mot-de-passe' });
        assert.equal(avant.statut, 401);
        const apres = await new Visiteur(s.url).req('POST', '/api/sessions', { email: 'nouvelle@exemple.fr', motDePasse: 'un-mot-de-passe' });
        assert.equal(apres.statut, 200);
    });
});

describe('RGPD : durées de conservation et minimisation', () => {
    let s: Awaited<ReturnType<typeof demarrer>>;
    before(async () => { s = await demarrer(); });
    after(() => s.fermer());
    const ilYa = (jours: number) => new Date(Date.now() - jours * 24 * 60 * 60 * 1000).toISOString();

    test('un compte sans visite depuis 2 ans est supprimé avec toutes ses données, pas les autres', async () => {
        const vieux = new Visiteur(s.url);
        await vieux.inscrire('oublie@exemple.fr');
        await vieux.req('PUT', '/api/moi/favoris/2016-x', { annee: '2016', titre: 'x' });
        await vieux.req('POST', '/api/moi/visite/pieces', { ids: ['2016-x'] });
        const recent = new Visiteur(s.url);
        await recent.inscrire('fidele@exemple.fr');
        s.base.db.prepare('UPDATE comptes SET actif_le = ? WHERE email = ?').run(ilYa(731), 'oublie@exemple.fr');
        s.base.db.prepare('UPDATE comptes SET actif_le = ? WHERE email = ?').run(ilYa(700), 'fidele@exemple.fr');

        const purge = s.serveur.purger();
        assert.equal(purge.comptes, 1);
        assert.equal(s.base.compteParEmail('oublie@exemple.fr'), undefined);
        assert.ok(s.base.compteParEmail('fidele@exemple.fr'));
        for (const table of ['sessions', 'favoris', 'pieces_vues', 'etapes_vues']) {
            const { n } = s.base.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE compte_id NOT IN (SELECT id FROM comptes)`).get() as { n: number };
            assert.equal(n, 0, table);
        }
        assert.equal((await vieux.req('GET', '/api/moi')).statut, 401);
    });

    test('chaque visite repousse la suppression automatique, annoncée au visiteur', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('revient@exemple.fr');
        s.base.db.prepare('UPDATE comptes SET actif_le = ? WHERE email = ?').run(ilYa(400), 'revient@exemple.fr');
        const r = await v.req('GET', '/api/moi');
        const { actif_le: actif } = s.base.db.prepare('SELECT actif_le FROM comptes WHERE email = ?').get('revient@exemple.fr') as { actif_le: string };
        assert.ok(Date.now() - Date.parse(actif) < 60_000);
        const dans = (Date.parse(r.json.suppressionAuto) - Date.now()) / (24 * 60 * 60 * 1000);
        assert.ok(dans > 729 && dans <= 730, String(dans));
        const session = await v.req('GET', '/api/session');   // celle que lit chaque page au chargement
        assert.equal(session.json.compte.suppressionAuto, r.json.suppressionAuto);
    });

    test('export complet : sessions et durée de conservation, jamais d’empreinte ni de jeton', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('exporte@exemple.fr');
        const r = await v.req('GET', '/api/moi/export');
        assert.equal(r.json.sessions.length, 1);
        assert.deepEqual(Object.keys(r.json.sessions[0]).sort(), ['expire_le', 'ouverte_le']);
        assert.match(r.json.conservation, /730 jours sans visite/);
        assert.ok(r.json.compte.suppressionAuto);
        const texte = JSON.stringify(r.json);
        const jeton = v.cookie.split('=')[1]!;
        assert.equal(texte.includes(jeton), false);
        const { mot_de_passe: empreinte } = s.base.compteParEmail('exporte@exemple.fr')!;
        assert.equal(texte.includes(empreinte.split('$')[5]!), false);
    });

    test('minimisation : la date de chaque pièce vue n’est plus enregistrée', () => {
        const colonnes = (s.base.db.prepare('PRAGMA table_info(pieces_vues)').all() as { name: string }[]).map((c) => c.name);
        assert.deepEqual(colonnes.sort(), ['compte_id', 'piece']);
    });

    test('la limitation de débit oublie les adresses dès que leur compteur est revenu à zéro', () => {
        const l = new Limiteur(2, 10);   // 10 essais d'affilée, puis 2 par minute
        for (let i = 0; i < 10; i++) {
            l.consommer('192.0.2.1', 0);
            l.consommer('ada@exemple.fr', 0);
        }
        assert.equal(l.purger(60_000), 0);           // 1 minute après : seaux pas encore pleins
        assert.equal(l.purger(5 * 60_000), 2);       // 5 minutes après : plus rien à retenir
        assert.equal(l.taille, 0);
    });
});

describe('réglages, visite et favoris', () => {
    let s: Awaited<ReturnType<typeof demarrer>>;
    let v: Visiteur;
    before(async () => {
        s = await demarrer();
        v = new Visiteur(s.url);
        await v.inscrire();
    });
    after(() => s.fermer());

    test('les réglages se modifient en partie, les inconnus sont ignorés, les mauvais types refusés', async () => {
        const r = await v.req('PATCH', '/api/moi/reglages', { contraste: true, voix: true, pirate: '<script>' });
        assert.equal(r.statut, 200);
        assert.equal(r.json.contraste, true);
        assert.equal(r.json.voix, true);
        assert.equal(r.json.texte, 'normal');
        assert.equal('pirate' in r.json, false);
        const r2 = await v.req('PATCH', '/api/moi/reglages', { texte: 'tres-grand' });
        assert.equal(r2.json.contraste, true);   // le reste n'a pas bougé
        assert.equal(r2.json.texte, 'tres-grand');
        assert.equal((await v.req('PATCH', '/api/moi/reglages', { calme: 'oui' })).statut, 400);
        assert.equal((await v.req('PATCH', '/api/moi/reglages', [true])).statut, 400);
        const moi = await v.req('GET', '/api/moi');
        assert.equal(moi.json.reglages.texte, 'tres-grand');
    });

    test('progression : étape courante et pièces vues, sans doublon', async () => {
        assert.equal((await v.req('POST', '/api/moi/visite/etapes', { index: 3, total: 6, titre: 'Salon Santé' })).statut, 204);
        assert.equal((await v.req('POST', '/api/moi/visite/etapes', { index: 1, total: 6, titre: 'Salon Planète' })).statut, 204);
        assert.equal((await v.req('POST', '/api/moi/visite/etapes', { index: 3, total: 6, titre: 'Salon Santé' })).statut, 204);
        const p1 = await v.req('POST', '/api/moi/visite/pieces', { ids: ['2016-alphago', '2017-crispr', '2016-alphago'] });
        assert.deepEqual(p1.json, { nouvelles: 2 });
        const p2 = await v.req('POST', '/api/moi/visite/pieces', { ids: ['2017-crispr', '2018-x'] });
        assert.deepEqual(p2.json, { nouvelles: 1 });
        const { json } = await v.req('GET', '/api/moi');
        assert.equal(json.visite.derniere, 3);
        assert.equal(json.visite.derniereTitre, 'Salon Santé');
        assert.equal(json.visite.totalVues, 6);
        assert.deepEqual(json.visite.vues, [3, 1]);
        assert.deepEqual(json.visite.pieces, ['2016-alphago', '2017-crispr', '2018-x']);
        assert.ok(json.visite.debut);
    });

    test('visite par faits : le dernier fait est retenu, chaque fait compte une fois parmi les pièces vues', async () => {
        const w = new Visiteur(s.url);
        await w.inscrire('faits@exemple.fr');
        let moi = await w.req('GET', '/api/moi');
        assert.equal(moi.json.visite.dernierFait, null);
        assert.equal((await w.req('POST', '/api/moi/visite/faits', { fait: 1, titre: 'La première éolienne flottante' })).statut, 204);
        assert.equal((await w.req('POST', '/api/moi/visite/faits', { fait: 2, titre: 'La Grande Muraille verte' })).statut, 204);
        assert.equal((await w.req('POST', '/api/moi/visite/faits', { fait: 1, titre: 'La première éolienne flottante' })).statut, 204);
        moi = await w.req('GET', '/api/moi');
        assert.equal(moi.json.visite.dernierFait, 1);
        assert.equal(moi.json.visite.dernierFaitTitre, 'La première éolienne flottante');
        assert.deepEqual(moi.json.visite.pieces, ['fait-1', 'fait-2']);
        assert.ok(moi.json.visite.debut);
        assert.equal((await w.req('POST', '/api/moi/visite/faits', { fait: 0 })).statut, 400);
        assert.equal((await w.req('POST', '/api/moi/visite/faits', { fait: 101 })).statut, 400);
        assert.equal((await w.req('POST', '/api/moi/visite/faits', { fait: '3' })).statut, 400);
    });

    test('progression : entrées refusées', async () => {
        assert.equal((await v.req('POST', '/api/moi/visite/etapes', { index: -1 })).statut, 400);
        assert.equal((await v.req('POST', '/api/moi/visite/etapes', { index: 1.5 })).statut, 400);
        assert.equal((await v.req('POST', '/api/moi/visite/pieces', { ids: 'x' })).statut, 400);
        assert.equal((await v.req('POST', '/api/moi/visite/pieces', { ids: ['../../etc'] })).statut, 400);
        assert.equal((await v.req('POST', '/api/moi/visite/pieces', { ids: Array.from({ length: 201 }, (_, i) => `p${i}`) })).statut, 400);
    });

    test('favoris : ajout idempotent (date d’origine gardée), retrait idempotent, ordre d’ajout', async () => {
        const piece = { annee: '2016', titre: 'AlphaGo bat le champion du monde de go', theme: 'technos', salle: 'Salon IA', etage: '1er étage' };
        const a = await v.req('PUT', '/api/moi/favoris/2016-alphago', piece);
        assert.equal(a.statut, 200);
        assert.equal(a.json.id, '2016-alphago');
        const b = await v.req('PUT', '/api/moi/favoris/2016-alphago', { ...piece, titre: 'autre' });
        assert.equal(b.json.ajoutee, a.json.ajoutee);
        assert.equal(b.json.titre, piece.titre);
        await v.req('PUT', '/api/moi/favoris/2020-vaccin-arn', { annee: 2020, titre: 'Vaccins à ARN', theme: 'sante', salle: '', etage: '' });
        let moi = await v.req('GET', '/api/moi');
        assert.deepEqual(moi.json.favoris.map((f: { id: string }) => f.id), ['2016-alphago', '2020-vaccin-arn']);
        assert.equal(moi.json.favoris[1].annee, '2020');

        assert.equal((await v.req('DELETE', '/api/moi/favoris/2016-alphago')).statut, 204);
        assert.equal((await v.req('DELETE', '/api/moi/favoris/2016-alphago')).statut, 204);
        moi = await v.req('GET', '/api/moi');
        assert.deepEqual(moi.json.favoris.map((f: { id: string }) => f.id), ['2020-vaccin-arn']);
    });

    test('favoris : identifiant et champs vérifiés', async () => {
        assert.equal((await v.req('PUT', '/api/moi/favoris/Pas%20Valide', { annee: '2016', titre: 'x' })).statut, 400);
        assert.equal((await v.req('PUT', '/api/moi/favoris/2016-x', { annee: '2016' })).statut, 400);
        assert.equal((await v.req('PUT', '/api/moi/favoris/2016-x', { annee: '2016', titre: 'x', theme: '<b>' })).statut, 400);
        assert.equal((await v.req('PUT', '/api/moi/favoris/%E0%A4%A', { annee: '2016', titre: 'x' })).statut, 400);
    });

    test('export de ses données (RGPD)', async () => {
        const r = await v.req('GET', '/api/moi/export');
        assert.equal(r.statut, 200);
        assert.match(r.entetes.get('content-disposition')!, /attachment/);
        assert.equal(r.json.compte.email, 'ada@exemple.fr');
        assert.equal(JSON.stringify(r.json).includes('scrypt'), false);
    });

    test('les données d’un visiteur sont invisibles pour un autre', async () => {
        const autre = new Visiteur(s.url);
        await autre.inscrire('autre@exemple.fr');
        const moi = await autre.req('GET', '/api/moi');
        assert.deepEqual(moi.json.favoris, []);
        assert.deepEqual(moi.json.visite.pieces, []);
    });

    test('supprimer son compte efface tout (sessions, progression, favoris)', async () => {
        const w = new Visiteur(s.url);
        await w.inscrire('efface@exemple.fr');
        await w.req('PUT', '/api/moi/favoris/2016-x', { annee: '2016', titre: 'x' });
        await w.req('POST', '/api/moi/visite/pieces', { ids: ['2016-x'] });
        const jeton = w.cookie;
        const r = await w.req('DELETE', '/api/moi');
        assert.equal(r.statut, 204);
        assert.equal((await new Visiteur(s.url).req('GET', '/api/moi', undefined, { Cookie: jeton })).statut, 401);
        for (const table of ['sessions', 'favoris', 'pieces_vues', 'etapes_vues']) {
            const { n } = s.base.db
                .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE compte_id NOT IN (SELECT id FROM comptes)`)
                .get() as { n: number };
            assert.equal(n, 0, table);
        }
        const reconnexion = await new Visiteur(s.url).req('POST', '/api/sessions', { email: 'efface@exemple.fr', motDePasse: 'un-mot-de-passe' });
        assert.equal(reconnexion.statut, 401);
    });
});

describe('protections', () => {
    let s: Awaited<ReturnType<typeof demarrer>>;
    before(async () => { s = await demarrer(); });
    after(() => s.fermer());

    test('CSRF : une requête qui écrit depuis un autre site est refusée', async () => {
        const v = new Visiteur(s.url);
        await v.inscrire('csrf@exemple.fr');
        const pirate = await v.req('PATCH', '/api/moi/reglages', { contraste: true }, { Origin: 'https://pirate.example' });
        assert.equal(pirate.statut, 403);
        const nulle = await v.req('DELETE', '/api/moi', undefined, { Origin: 'null' });
        assert.equal(nulle.statut, 403);
        const crossSite = await v.req('DELETE', '/api/moi', undefined, { 'Sec-Fetch-Site': 'cross-site' });
        assert.equal(crossSite.statut, 403);
        const site = await v.req('PATCH', '/api/moi/reglages', { contraste: true }, { Origin: s.url });
        assert.equal(site.statut, 200);
    });

    test('un formulaire HTML (pas de JSON) ne peut rien écrire', async () => {
        const r = await fetch(s.url + '/api/comptes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'email=a%40b.fr&motDePasse=12345678'
        });
        assert.equal(r.status, 415);
    });

    test('corps trop gros (413), JSON invalide (400), méthode inconnue (405), adresse inconnue (404)', async () => {
        const v = new Visiteur(s.url);
        const gros = await fetch(s.url + '/api/comptes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prenom: 'x'.repeat(20_000) })
        });
        assert.equal(gros.status, 413);
        const r = await fetch(s.url + '/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{pas du json' });
        assert.equal(r.status, 400);
        const m = await v.req('PUT', '/api/sante', {});
        assert.equal(m.statut, 405);
        assert.equal(m.entetes.get('allow'), 'GET');
        assert.equal((await v.req('GET', '/api/nimporte')).statut, 404);
    });

    test('trop d’essais de connexion : 429 avec Retry-After', async (t) => {
        const b = await demarrer({ ...LIMITES_PAR_DEFAUT, connexion: [1, 3] });
        t.after(() => b.fermer());
        const statuts: number[] = [];
        let derniere: Awaited<ReturnType<Visiteur['req']>> | null = null;
        for (let i = 0; i < 5; i++) {
            derniere = await new Visiteur(b.url).req('POST', '/api/sessions', { email: 'brute@exemple.fr', motDePasse: 'essai-' + i });
            statuts.push(derniere.statut);
        }
        assert.deepEqual(statuts.slice(0, 3), [401, 401, 401]);
        assert.equal(statuts[4], 429);
        assert.ok(Number(derniere!.entetes.get('retry-after')) >= 1);
    });
});

describe('fichiers du site', () => {
    let s: Awaited<ReturnType<typeof demarrer>>;
    before(async () => { s = await demarrer(); });
    after(() => s.fermer());

    test('la page d’accueil est servie, avec revalidation (304)', async () => {
        const r = await fetch(s.url + '/');
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type')!, /text\/html/);
        assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
        const etag = r.headers.get('etag')!;
        const r2 = await fetch(s.url + '/index.html', { headers: { 'If-None-Match': etag } });
        assert.equal(r2.status, 304);
    });

    test('RGPD : chaque fichier interdit au navigateur de contacter un autre domaine (CSP)', async () => {
        const r = await fetch(s.url + '/');
        await r.text();
        assert.match(r.headers.get('content-security-policy')!, /default-src 'self'/);
        assert.equal(r.headers.get('referrer-policy'), 'same-origin');
        assert.match(r.headers.get('permissions-policy')!, /geolocation=\(\)/);
        assert.equal(r.headers.get('strict-transport-security'), null);   // pas en HTTP local
    });

    test('lecture partielle des vidéos (Range)', async () => {
        const r = await fetch(s.url + '/assets/video.mp4', { headers: { Range: 'bytes=100-199' } });
        assert.equal(r.status, 206);
        assert.equal(r.headers.get('content-range'), 'bytes 100-199/1000');
        assert.equal((await r.arrayBuffer()).byteLength, 100);
        const fin = await fetch(s.url + '/assets/video.mp4', { headers: { Range: 'bytes=-10' } });
        assert.equal(fin.headers.get('content-range'), 'bytes 990-999/1000');
        await fin.arrayBuffer();
        const hors = await fetch(s.url + '/assets/video.mp4', { headers: { Range: 'bytes=5000-' } });
        assert.equal(hors.status, 416);
        await hors.arrayBuffer();
    });

    test('rien hors du dossier du site, aucun fichier caché', async () => {
        for (const chemin of ['/%2e%2e/package.json', '/assets/%2e%2e/%2e%2e/etc/passwd', '/.secret', '/assets/..%2f..%2fpackage.json', '/%00']) {
            const r = await fetch(s.url + chemin);
            assert.equal(r.status, 404, chemin);
            await r.arrayBuffer();
        }
        const dossier = await fetch(s.url + '/assets', { redirect: 'manual' });
        assert.equal(dossier.status, 301);
        const post = await fetch(s.url + '/index.html', { method: 'POST' });
        assert.equal(post.status, 405);
    });
});

// ---------- le vrai site (dossier site/) : ce que le jury vérifiera avec F12 ----------
describe('RGPD : le site lui-même', () => {
    const RACINE_SITE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'site');
    const fichiers = (dossier: string): string[] =>
        readdirSync(dossier).flatMap((nom) => {
            const chemin = join(dossier, nom);
            return statSync(chemin).isDirectory() ? fichiers(chemin) : [chemin];
        });
    const textes = fichiers(RACINE_SITE).filter((f) => ['.html', '.css', '.js'].includes(extname(f)));
    const pages = textes.filter((f) => extname(f) === '.html');
    // espaces de noms XML (SVG) : ce sont des identifiants, jamais chargés
    const ADRESSE_EXTERNE = /\b(?:https?:)?\/\/(?!www\.w3\.org\/)[a-z0-9.-]+\.[a-z]{2,}/gi;

    test('aucun fichier du site ne charge quoi que ce soit depuis un autre domaine', () => {
        // un lien <a href> vers un autre site n'est pas un chargement : rien ne part avant le clic
        const LIEN = /<a\s[^>]*href="https?:\/\/[^"]*"/g;
        const trouvees = textes.flatMap((f) =>
            [...readFileSync(f, 'utf8').replace(LIEN, '').matchAll(ADRESSE_EXTERNE)].map((m) => `${relative(RACINE_SITE, f)} : ${m[0]}`)
        );
        assert.deepEqual(trouvees, []);
    });

    test('chaque page porte la CSP, sans script ni style en ligne qu’elle bloquerait', () => {
        for (const f of pages) {
            const html = readFileSync(f, 'utf8');
            const nom = relative(RACINE_SITE, f);
            assert.match(html, /http-equiv="Content-Security-Policy" content="default-src 'self';/, nom);
            assert.doesNotMatch(html, /<script>|<script(?![^>]*\bsrc=)[^>]*>/, nom);
            assert.doesNotMatch(html, /\sstyle="|<style/, nom);
            assert.doesNotMatch(html, /\son[a-z]+="/, nom);
        }
    });

    test('mentions légales, confidentialité et cookies accessibles depuis toutes les pages', () => {
        for (const f of pages) {
            const html = readFileSync(f, 'utf8');
            const nom = relative(RACINE_SITE, f);
            assert.match(html, /href="(?:\.\.\/)?mentions-legales\.html"/, nom);
            assert.match(html, /href="(?:\.\.\/)?confidentialite\.html"/, nom);
            assert.match(html, /href="(?:\.\.\/)?confidentialite\.html#cookies"/, nom);
        }
    });
});
