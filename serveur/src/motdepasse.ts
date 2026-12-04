// Mots de passe : hachage scrypt (node:crypto), jamais stockés en clair.
//
// Paramètres : N = 2^15, r = 8, p = 3 (32 Mio par calcul), l'un des réglages
// équivalents recommandés par l'OWASP. Ils sont écrits dans l'empreinte elle-même
// (« scrypt$15$8$3$sel$hash ») : on pourra les durcir plus tard sans casser les
// comptes existants.

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const LOG_N = 15;
const R = 8;
const P = 3;
const LONGUEUR = 32;

function deriver(motDePasse: string, sel: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
    const N = 2 ** logN;
    return new Promise((ok, ko) => {
        // scrypt asynchrone : le calcul tourne hors de la boucle d'événements
        scrypt(motDePasse.normalize('NFKC'), sel, LONGUEUR, { N, r, p, maxmem: 256 * N * r }, (erreur, cle) =>
            erreur ? ko(erreur) : ok(cle)
        );
    });
}

export async function hacher(motDePasse: string): Promise<string> {
    const sel = randomBytes(16);
    const cle = await deriver(motDePasse, sel, LOG_N, R, P);
    return ['scrypt', LOG_N, R, P, sel.toString('base64'), cle.toString('base64')].join('$');
}

export async function verifier(motDePasse: string, empreinte: string): Promise<boolean> {
    const [algo, logN, r, p, sel, attendu] = empreinte.split('$');
    if (algo !== 'scrypt' || !sel || !attendu) return false;
    const cle = await deriver(motDePasse, Buffer.from(sel, 'base64'), Number(logN), Number(r), Number(p));
    const reference = Buffer.from(attendu, 'base64');
    return reference.length === cle.length && timingSafeEqual(reference, cle);
}

// Quand l'adresse e-mail est inconnue, on fait quand même un calcul complet, sur une
// empreinte leurre : la réponse prend le même temps, on ne peut pas deviner qui a un compte.
let leurre: Promise<string> | null = null;
export async function verifierLeurre(motDePasse: string): Promise<false> {
    leurre ??= hacher(randomBytes(12).toString('base64'));
    await verifier(motDePasse, await leurre);
    return false;
}
