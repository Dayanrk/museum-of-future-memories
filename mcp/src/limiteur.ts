// Limitation de débit par seau à jetons (critère 43 : la spécification impose de
// limiter le débit des invocations d'outils).
//
// Chaque clé (le processus en stdio, l'adresse du client en HTTP) a un seau de
// `rafale` jetons qui se remplit de `parMinute` jetons par minute. Un appel coûte
// un jeton ; seau vide = appel refusé, avec le délai avant le prochain jeton.
//
// Limite connue : le compteur vit dans le processus. Derrière plusieurs instances,
// il faut un limiteur partagé à l'entrée (passerelle, reverse proxy) : voir le README.

export interface Decision {
    autorise: boolean;
    /** Secondes à attendre avant le prochain jeton, quand l'appel est refusé. */
    attendre: number;
}

interface Seau {
    jetons: number;
    maj: number;
}

export class Limiteur {
    private readonly seaux = new Map<string, Seau>();
    private readonly parMinute: number;
    private readonly rafale: number;
    private readonly maxCles: number;

    constructor(parMinute: number, rafale: number, maxCles = 10_000) {
        this.parMinute = parMinute;
        this.rafale = rafale;
        this.maxCles = maxCles;
    }

    consommer(cle: string, maintenant = Date.now()): Decision {
        const parMs = this.parMinute / 60_000;
        const seau = this.seaux.get(cle) ?? { jetons: this.rafale, maj: maintenant };
        seau.jetons = Math.min(this.rafale, seau.jetons + (maintenant - seau.maj) * parMs);
        seau.maj = maintenant;

        // Map garde l'ordre d'insertion : on remet la clé à la fin pour que la
        // purge retire d'abord les clés les plus anciennement vues.
        this.seaux.delete(cle);
        this.seaux.set(cle, seau);
        if (this.seaux.size > this.maxCles) {
            const plusAncienne = this.seaux.keys().next().value;
            if (plusAncienne !== undefined) this.seaux.delete(plusAncienne);
        }

        if (seau.jetons >= 1) {
            seau.jetons -= 1;
            return { autorise: true, attendre: 0 };
        }
        return { autorise: false, attendre: Math.ceil((1 - seau.jetons) / parMs / 1000) };
    }
}

/** Entier positif lu dans l'environnement, ou la valeur par défaut. */
export function entierEnv(nom: string, defaut: number): number {
    const brut = process.env[nom];
    if (brut === undefined || brut === '') return defaut;
    const valeur = Number(brut);
    if (!Number.isInteger(valeur) || valeur < 1) {
        throw new Error(`La variable ${nom} doit être un entier positif (reçu : « ${brut} »).`);
    }
    return valeur;
}
