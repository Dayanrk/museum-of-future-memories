// Comportement des trois outils, de la ressource et du prompt (critères 4 à 8, 11, 14).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MENTION_IMAGINE } from '../src/catalogue.ts';
import { connecter, texte } from './aide.ts';

type Connexion = Awaited<ReturnType<typeof connecter>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Libre = any;

describe('musee_chercher_faits', () => {
    let c: Connexion;
    before(async () => (c = await connecter()));
    after(async () => c.fermer());

    const chercher = (args: Record<string, unknown>) => c.client.callTool({ name: 'musee_chercher_faits', arguments: args }) as Promise<Libre>;

    it('filtre par thème et années, dans l’ordre de la visite', async () => {
        const r = await chercher({ theme: 'Santé', annee_min: 2010, annee_max: 2030 });
        assert.equal(r.isError ?? false, false);
        assert.deepEqual(r.structuredContent.faits.map((f: Libre) => f.numero), [3, 40]);
        assert.equal(r.structuredContent.total, 2);
        assert.equal(r.structuredContent.has_more, false);
        assert.equal(r.structuredContent.next_cursor, null);
    });

    it('cherche sans tenir compte des accents ni des majuscules, et exige tous les mots', async () => {
        const r = await chercher({ mot_cle: 'HEPATITE c' });
        assert.deepEqual(r.structuredContent.faits.map((f: Libre) => f.numero), [3]);
        const aucun = await chercher({ mot_cle: 'hépatite Higgs' });
        assert.equal(aucun.structuredContent.total, 0);
    });

    it('signale la nature imaginée et donne le lien direct', async () => {
        const r = await chercher({ nature: 'imaginé' });
        assert.deepEqual(r.structuredContent.faits.map((f: Libre) => [f.numero, f.nature]), [
            [65, 'imaginé'],
            [100, 'imaginé']
        ]);
        assert.equal(r.structuredContent.faits[0].lien, 'https://musee.test/index.html#fait-65');
        assert.match(texte(r), /imaginé \(souvenir du futur\)/);
    });

    it('pagine avec un curseur sans état, lié aux filtres', async () => {
        const p1 = await chercher({ limite: 2 });
        assert.equal(p1.structuredContent.total, 7);
        assert.equal(p1.structuredContent.has_more, true);
        const p2 = await chercher({ limite: 2, curseur: p1.structuredContent.next_cursor });
        assert.deepEqual(p2.structuredContent.faits.map((f: Libre) => f.numero), [3, 4]);
        assert.match(texte(p1), /curseur = "/);

        const autre = await chercher({ limite: 2, theme: 'Planète', curseur: p1.structuredContent.next_cursor });
        assert.equal(autre.isError, true);
        assert.match(texte(autre), /Relance la recherche sans `curseur`/);
    });

    it('format détaillé : ajoute lieu et résumé ; concis : non', async () => {
        const concis = await chercher({ mot_cle: 'Higgs' });
        assert.equal(concis.structuredContent.faits[0].resume, undefined);
        const detaille = await chercher({ mot_cle: 'Higgs', format: 'détaillé' });
        assert.equal(detaille.structuredContent.faits[0].lieu, 'CERN, Genève');
        assert.match(detaille.structuredContent.faits[0].resume, /boson/);
    });

    it('explique une recherche vide d’après les données (critère 8)', async () => {
        const r = await chercher({ etage: 'Rez-de-chaussée', nature: 'imaginé' });
        assert.equal(r.isError ?? false, false);
        assert.equal(r.structuredContent.total, 0);
        assert.match(r.structuredContent.conseil, /retires `etage` ou `nature`/);
    });

    it('refuse des années inversées avec un message correctif', async () => {
        const r = await chercher({ annee_min: 2030, annee_max: 2010 });
        assert.equal(r.isError, true);
        assert.match(texte(r), /annee_min: 2010, annee_max: 2030/);
    });

    it('rejette un paramètre inconnu ou hors bornes avant d’exécuter (critère 5)', async () => {
        const inconnu = await chercher({ periode: '2006–2016' });
        assert.equal(inconnu.isError, true);
        const tropGrand = await chercher({ limite: 500 });
        assert.equal(tropGrand.isError, true);
        assert.match(texte(tropGrand), /limite/);
    });
});

describe('musee_lire_faits', () => {
    let c: Connexion;
    before(async () => (c = await connecter()));
    after(async () => c.fermer());

    const lire = (numeros: number[]) => c.client.callTool({ name: 'musee_lire_faits', arguments: { numeros } }) as Promise<Libre>;

    it('renvoie les faits triés, dédoublonnés, avec voisins, mention et lien', async () => {
        const r = await lire([65, 2, 65]);
        const [deux, soixanteCinq] = r.structuredContent.faits;
        assert.deepEqual(r.structuredContent.faits.map((f: Libre) => f.numero), [2, 65]);
        assert.equal(deux.mention, null);
        assert.deepEqual(deux.precedent, { numero: 1, titre: 'La première éolienne flottante' });
        assert.equal(soixanteCinq.nature, 'imaginé');
        assert.equal(soixanteCinq.mention, MENTION_IMAGINE);
        assert.equal(soixanteCinq.lien, 'https://musee.test/index.html#fait-65');
        assert.ok(texte(r).includes(MENTION_IMAGINE));
    });

    it('donne l’image en URL, jamais un chemin hors du site (critère 14)', async () => {
        const r = await lire([1, 4]);
        assert.deepEqual(r.structuredContent.faits[0].image, {
            url: 'https://musee.test/assets/trophees/objets/fait-001.webp',
            description: "Maquette d'éolienne."
        });
        assert.equal(r.structuredContent.faits[1].image, null);
    });

    it('nettoie les caractères de contrôle du contenu (critère 14)', async () => {
        const r = await lire([65]);
        assert.equal(r.structuredContent.faits[0].resume, 'Chaque personne reçoit les alertes.');
    });

    it('liste les numéros absents sans échouer, et échoue si aucun n’existe', async () => {
        const partiel = await lire([1, 50]);
        assert.equal(partiel.isError ?? false, false);
        assert.deepEqual(partiel.structuredContent.introuvables, [50]);
        const aucun = await lire([50, 51]);
        assert.equal(aucun.isError, true);
        assert.match(texte(aucun), /Utilise musee_chercher_faits/);
    });

    it('les extrémités de la visite n’ont pas de voisin', async () => {
        const r = await lire([1, 100]);
        assert.equal(r.structuredContent.faits[0].precedent, null);
        assert.equal(r.structuredContent.faits[1].suivant, null);
    });

    it('refuse plus de dix numéros', async () => {
        const r = await lire([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        assert.equal(r.isError, true);
    });
});

describe('musee_proposer_parcours', () => {
    let c: Connexion;
    before(async () => (c = await connecter()));
    after(async () => c.fermer());

    const parcours = (args: Record<string, unknown>) => c.client.callTool({ name: 'musee_proposer_parcours', arguments: args }) as Promise<Libre>;

    it('répartit sur les années, range dans l’ordre de la visite, et reste déterministe', async () => {
        const a = await parcours({ nombre_faits: 3 });
        const b = await parcours({ nombre_faits: 3 });
        assert.deepEqual(a.structuredContent, b.structuredContent);
        const numeros = a.structuredContent.etapes.map((e: Libre) => e.numero);
        assert.deepEqual(numeros, [...numeros].sort((x: number, y: number) => x - y));
        assert.ok(numeros.includes(2), 'le fait le plus ancien (2007) est retenu');
        assert.ok(numeros.includes(100), 'le fait le plus récent (2046) est retenu');
        assert.deepEqual(a.structuredContent.etapes.map((e: Libre) => e.ordre), [1, 2, 3]);
    });

    it('prend tout et le dit quand il y a moins de candidats que demandé', async () => {
        const r = await parcours({ theme: 'Santé', nombre_faits: 5 });
        assert.equal(r.structuredContent.etapes.length, 2);
        assert.match(r.structuredContent.remarque, /Seulement 2 faits/);
    });

    it('marque chaque fait imaginé', async () => {
        const r = await parcours({ theme: 'Planète', nombre_faits: 4 });
        for (const e of r.structuredContent.etapes) {
            assert.equal(e.mention, e.nature === 'imaginé' ? MENTION_IMAGINE : null);
        }
    });

    it('explique des filtres impossibles', async () => {
        const r = await parcours({ etage: 'Rez-de-chaussée', nature: 'imaginé' });
        assert.equal(r.isError, true);
        assert.match(texte(r), /retires `etage` ou `nature`/);
    });
});

describe('ressource et prompt (critère 11)', () => {
    let c: Connexion;
    before(async () => (c = await connecter()));
    after(async () => c.fermer());

    it('musee://plan décrit le musée à partir des données', async () => {
        const r = await c.client.readResource({ uri: 'musee://plan' });
        const plan = (r.contents[0] as { text: string }).text;
        assert.match(plan, /7 faits/);
        assert.match(plan, /\*\*imaginé\*\*.*\(2 faits\)/);
        assert.match(plan, /index\.html#fait-N/);
    });

    it('preparer_visite produit une consigne adaptée au public', async () => {
        const r = await c.client.getPrompt({ name: 'preparer_visite', arguments: { public: 'une classe de CM2', nombre_faits: '6' } });
        const consigne = (r.messages[0].content as { text: string }).text;
        assert.match(consigne, /une classe de CM2/);
        assert.match(consigne, /nombre_faits = 6/);
        assert.match(consigne, /souvenir du futur/);
    });

    it('preparer_visite refuse un nombre hors bornes', async () => {
        await assert.rejects(c.client.getPrompt({ name: 'preparer_visite', arguments: { public: 'adultes', nombre_faits: '50' } }));
    });
});
