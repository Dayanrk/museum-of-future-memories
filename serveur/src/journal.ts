// Journal du serveur : une ligne JSON par événement, sur stderr.
//
// On n'y écrit jamais d'adresse e-mail, de mot de passe, de jeton ni de texte saisi
// par le visiteur : seulement la méthode, le chemin, le statut et la durée.

type Niveau = 'debug' | 'info' | 'warn' | 'error';

const RANG: Record<Niveau, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function niveauMinimal(): number {
    const demande = (process.env.MUSEE_LOG ?? 'info').toLowerCase();
    return demande in RANG ? RANG[demande as Niveau] : RANG.info;
}

const MINIMUM = niveauMinimal();

function ecrire(niveau: Niveau, evenement: string, donnees: Record<string, unknown> = {}): void {
    if (RANG[niveau] < MINIMUM) return;
    process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), niveau, evt: evenement, ...donnees }) + '\n');
}

export const journal = {
    debug: (evenement: string, donnees?: Record<string, unknown>) => ecrire('debug', evenement, donnees),
    info: (evenement: string, donnees?: Record<string, unknown>) => ecrire('info', evenement, donnees),
    warn: (evenement: string, donnees?: Record<string, unknown>) => ecrire('warn', evenement, donnees),
    error: (evenement: string, donnees?: Record<string, unknown>) => ecrire('error', evenement, donnees)
};
