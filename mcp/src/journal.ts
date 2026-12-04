// Journal structuré du serveur MCP, toujours sur stderr.
//
// En stdio, stdout est le canal du protocole : une seule ligne parasite y casse la
// connexion (critère 32). Tout ce qui n'est pas un message MCP passe donc par ici.
// Une ligne = un objet JSON, pour qu'un outil de logs puisse les relire.
//
// On n'y écrit jamais de secret ni le texte libre saisi par l'utilisateur
// (critères 22, 26 et 40) : voir resumerArguments().

type Niveau = 'debug' | 'info' | 'warn' | 'error';

const RANG: Record<Niveau, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function niveauMinimal(): number {
    const demande = (process.env.MUSEE_LOG ?? 'info').toLowerCase();
    return demande in RANG ? RANG[demande as Niveau] : RANG.info;
}

const MINIMUM = niveauMinimal();

function ecrire(niveau: Niveau, evenement: string, donnees: Record<string, unknown> = {}): void {
    if (RANG[niveau] < MINIMUM) return;
    const ligne = { ts: new Date().toISOString(), niveau, evt: evenement, ...donnees };
    process.stderr.write(JSON.stringify(ligne) + '\n');
}

export const journal = {
    debug: (evenement: string, donnees?: Record<string, unknown>) => ecrire('debug', evenement, donnees),
    info: (evenement: string, donnees?: Record<string, unknown>) => ecrire('info', evenement, donnees),
    warn: (evenement: string, donnees?: Record<string, unknown>) => ecrire('warn', evenement, donnees),
    error: (evenement: string, donnees?: Record<string, unknown>) => ecrire('error', evenement, donnees)
};

/**
 * Résume les arguments d'un appel d'outil pour le journal d'audit (critère 24),
 * sans recopier le texte libre : un mot-clé peut contenir n'importe quoi
 * (nom, adresse…), on n'en garde que la longueur (critère 26).
 */
export function resumerArguments(args: Record<string, unknown>): Record<string, unknown> {
    const resume: Record<string, unknown> = {};
    for (const [cle, valeur] of Object.entries(args)) {
        if (valeur === undefined) continue;
        if (cle === 'mot_cle' && typeof valeur === 'string') resume.mot_cle_longueur = valeur.length;
        else if (cle === 'curseur') resume.curseur = true;
        else if (typeof valeur === 'number' || typeof valeur === 'boolean') resume[cle] = valeur;
        else if (typeof valeur === 'string') resume[cle] = valeur.slice(0, 40);
        else if (Array.isArray(valeur)) resume[cle] = valeur.slice(0, 10);
    }
    return resume;
}
