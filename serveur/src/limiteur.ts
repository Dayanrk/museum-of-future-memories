// Limitation de débit par seau à jetons (même principe que mcp/src/limiteur.ts).
//
// Chaque clé (adresse du client, adresse e-mail visée…) a un seau de `rafale` jetons
// qui se remplit de `parMinute` jetons par minute. Une requête coûte un jeton ;
// seau vide = requête refusée, avec le délai avant le prochain jeton.
//
// Les clés oubliables sont retirées toutes les heures (purger, appelé par Api.purger).
//
// Limite connue : les compteurs vivent dans le processus. Derrière plusieurs
// instances, il faut un limiteur partagé (reverse proxy, passerelle).

export interface Decision {
    autorise: boolean;
    /** Secondes à attendre avant le prochain jeton, quand la requête est refusée. */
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

        // Map garde l'ordre d'insertion : la clé revient à la fin, la purge retire
        // d'abord les clés vues il y a le plus longtemps.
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

    /**
     * Oublie les clés dont le seau est de nouveau plein : elles ne servent plus à rien.
     * Les clés sont des adresses IP et des adresses e-mail visées par une connexion ;
     * elles restent en mémoire, jamais écrites, et pas plus longtemps que nécessaire
     * (RGPD, minimisation). Renvoie le nombre de clés oubliées.
     */
    purger(maintenant = Date.now()): number {
        const parMs = this.parMinute / 60_000;
        let n = 0;
        for (const [cle, seau] of this.seaux) {
            if (seau.jetons + (maintenant - seau.maj) * parMs >= this.rafale) {
                this.seaux.delete(cle);
                n++;
            }
        }
        return n;
    }

    get taille(): number {
        return this.seaux.size;
    }
}
