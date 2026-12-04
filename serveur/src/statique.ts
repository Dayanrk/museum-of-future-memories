// Fichiers du site (dossier site/) : HTML, CSS, JS, images, vidéos.
//
// Remplace « python3 -m http.server » avec, en plus :
//  - les requêtes partielles (Range), nécessaires à Safari pour lire les vidéos ;
//  - la revalidation (ETag, Last-Modified → 304) ;
//  - aucun fichier hors du dossier, ni fichier caché (.git, .DS_Store…).

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';

const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.vtt': 'text/vtt; charset=utf-8',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff'
};

// RGPD, protection des données dès la conception (art. 25) : la Content-Security-Policy
// interdit au navigateur de contacter tout autre domaine que celui du musée (polices,
// scripts, images, vidéos, requêtes). Aucun tiers ne peut donc recevoir l'adresse IP
// d'un visiteur, même par erreur ; c'est aussi une preuve vérifiable (F12 → Réseau).
// La même politique est écrite dans chaque page (<meta>) pour un hébergement statique.
export const POLITIQUE_CONTENU =
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";

const ENTETES_COMMUNES = {
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': POLITIQUE_CONTENU,
    // aucune adresse de page envoyée à un autre site quand on suit un lien
    'Referrer-Policy': 'same-origin',
    // fonctions du navigateur que le musée n'utilise pas : refusées d'office
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN'
};

export interface OptionsStatiques {
    /** Site en HTTPS : impose HTTPS aux visites suivantes (Strict-Transport-Security). */
    hsts?: boolean;
}

function texte(res: ServerResponse, statut: number, message: string, entetes: Record<string, string> = {}): void {
    res.writeHead(statut, { 'Content-Type': 'text/plain; charset=utf-8', ...ENTETES_COMMUNES, ...entetes });
    res.end(message);
}

/** Chemin du fichier demandé, ou null s'il sort du dossier ou vise un fichier caché. */
function cheminSur(racine: string, cheminUrl: string): string | null {
    let decode: string;
    try {
        decode = decodeURIComponent(cheminUrl);
    } catch {
        return null;
    }
    if (decode.includes('\0') || decode.includes('\\')) return null;
    if (decode.split('/').some((morceau) => morceau.startsWith('.'))) return null;
    const complet = normalize(join(racine, decode));
    return complet === racine || complet.startsWith(racine + sep) ? complet : null;
}

export async function servirStatique(
    req: IncomingMessage,
    res: ServerResponse,
    racine: string,
    cheminUrl: string,
    options: OptionsStatiques = {}
): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        texte(res, 405, 'Méthode non permise.', { Allow: 'GET, HEAD' });
        return;
    }
    let fichier = cheminSur(racine, cheminUrl);
    if (!fichier) {
        texte(res, 404, 'Page introuvable.');
        return;
    }

    let infos = await stat(fichier).catch(() => null);
    if (infos?.isDirectory()) {
        if (!cheminUrl.endsWith('/')) {
            res.writeHead(301, { Location: cheminUrl + '/', ...ENTETES_COMMUNES });
            res.end();
            return;
        }
        fichier = join(fichier, 'index.html');
        infos = await stat(fichier).catch(() => null);
    }
    if (!infos?.isFile()) {
        texte(res, 404, 'Page introuvable.');
        return;
    }

    const taille = infos.size;
    const etag = `W/"${taille.toString(16)}-${Math.floor(infos.mtimeMs).toString(16)}"`;
    const modifie = infos.mtime.toUTCString();
    const entetes: Record<string, string | number> = {
        'Content-Type': TYPES[extname(fichier).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',   // toujours revalider : les fichiers changent souvent pendant la nuit
        ETag: etag,
        'Last-Modified': modifie,
        'Accept-Ranges': 'bytes',
        ...ENTETES_COMMUNES,
        ...(options.hsts ? { 'Strict-Transport-Security': 'max-age=31536000' } : {})
    };

    const siAucun = req.headers['if-none-match'];
    const siModifie = req.headers['if-modified-since'];
    if (siAucun ? siAucun.split(',').some((e) => e.trim() === etag) : siModifie && Date.parse(siModifie) >= Math.floor(infos.mtimeMs / 1000) * 1000) {
        res.writeHead(304, { ETag: etag, 'Last-Modified': modifie, 'Cache-Control': 'no-cache' });
        res.end();
        return;
    }

    let debut = 0;
    let fin = taille - 1;
    let statut = 200;
    const plage = req.headers.range;
    if (plage && taille > 0) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(plage.trim());
        const a = m?.[1] ?? '';
        const b = m?.[2] ?? '';
        if (!m || (a === '' && b === '')) {
            texte(res, 416, 'Plage invalide.', { 'Content-Range': `bytes */${taille}` });
            return;
        }
        if (a === '') {
            debut = Math.max(0, taille - Number(b));   // « bytes=-500 » : les 500 derniers octets
        } else {
            debut = Number(a);
            fin = b === '' ? taille - 1 : Math.min(Number(b), taille - 1);
        }
        if (debut > fin || debut >= taille) {
            texte(res, 416, 'Plage invalide.', { 'Content-Range': `bytes */${taille}` });
            return;
        }
        statut = 206;
        entetes['Content-Range'] = `bytes ${debut}-${fin}/${taille}`;
    }
    entetes['Content-Length'] = taille === 0 ? 0 : fin - debut + 1;

    res.writeHead(statut, entetes);
    if (req.method === 'HEAD' || taille === 0) {
        res.end();
        return;
    }
    await pipeline(createReadStream(fichier, { start: debut, end: fin }), res).catch(() => {
        // le visiteur a fermé la page ou sauté plus loin dans la vidéo : rien à faire
    });
}
