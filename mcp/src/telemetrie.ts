// Traces OpenTelemetry, désactivées par défaut (critère 40).
//
// La version 2.4.0 du SDK MCP n'émet pas encore de spans elle-même : le serveur crée
// donc un span « tools/call <outil> » par appel, avec les attributs des conventions
// OpenTelemetry pour MCP, rattaché au contexte de trace W3C que le client envoie dans
// params._meta (traceparent, tracestate). Il enregistre aussi la durée dans
// l'histogramme mcp.server.operation.duration (exporté seulement si un MeterProvider
// est configuré).
//
// MUSEE_OTEL=console écrit les spans dans le journal (stderr), jamais sur stdout.
// Les arguments et les résultats des outils ne sont jamais mis dans les spans.
// Les paquets OpenTelemetry sont des dépendances facultatives : sans eux, le serveur
// fonctionne et le signale dans son journal.

import { journal } from './journal.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Api = any;

interface Otel {
    api: Api;
    tracer: Api;
    duree: Api;
}

let otel: Otel | null = null;

export async function activerTelemetrie(): Promise<boolean> {
    const mode = process.env.MUSEE_OTEL;
    if (!mode) return false;
    if (mode !== 'console') {
        journal.warn('telemetrie_mode_inconnu', { mode, attendu: 'console' });
        return false;
    }
    try {
        const api = await import('@opentelemetry/api');
        const { AsyncLocalStorageContextManager } = await import('@opentelemetry/context-async-hooks');
        const { W3CTraceContextPropagator } = await import('@opentelemetry/core');
        const { BasicTracerProvider, SimpleSpanProcessor } = await import('@opentelemetry/sdk-trace-base');

        const exportateur = {
            export(spans: Api[], fini: (resultat: { code: number }) => void) {
                for (const span of spans) {
                    journal.info('span', {
                        nom: span.name,
                        trace: span.spanContext().traceId,
                        parent: span.parentSpanContext?.spanId ?? span.parentSpanId ?? null,
                        attributs: span.attributes,
                        statut: span.status.code
                    });
                }
                fini({ code: 0 });
            },
            async shutdown() {}
        };
        api.context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
        api.propagation.setGlobalPropagator(new W3CTraceContextPropagator());
        api.trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exportateur)] }));
        otel = {
            api,
            tracer: api.trace.getTracer('musee-souvenirs-futur-mcp'),
            duree: api.metrics.getMeter('musee-souvenirs-futur-mcp').createHistogram('mcp.server.operation.duration', {
                unit: 's',
                description: 'Durée des opérations MCP côté serveur.',
                advice: { explicitBucketBoundaries: [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60, 120, 300] }
            })
        };
        journal.info('telemetrie_active', { mode });
        return true;
    } catch (erreur) {
        journal.warn('telemetrie_indisponible', {
            detail: erreur instanceof Error ? erreur.message : String(erreur),
            aide: 'npm install @opentelemetry/api @opentelemetry/context-async-hooks @opentelemetry/core @opentelemetry/sdk-trace-base'
        });
        return false;
    }
}

/**
 * Exécute un appel d'outil dans un span, si la télémétrie est active.
 * `meta` est le params._meta de la requête : il porte le contexte de trace du client.
 */
export async function dansUnSpan<T extends { isError?: boolean }>(
    outil: string,
    meta: Record<string, unknown> | undefined,
    travail: () => Promise<T>
): Promise<T> {
    if (!otel) return travail();
    const { api, tracer, duree } = otel;
    const parent = api.propagation.extract(api.context.active(), meta ?? {});
    const attributs = { 'mcp.method.name': 'tools/call', 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': outil };
    const debut = performance.now();
    return tracer.startActiveSpan(`tools/call ${outil}`, { kind: api.SpanKind.SERVER, attributes: attributs }, parent, async (span: Api) => {
        let erreur: string | undefined;
        try {
            const resultat = await travail();
            if (resultat.isError) {
                erreur = 'tool_error';
                span.setAttribute('error.type', erreur);
                span.setStatus({ code: api.SpanStatusCode.ERROR });
            }
            return resultat;
        } catch (e) {
            erreur = e instanceof Error ? e.name : 'Error';
            span.setAttribute('error.type', erreur);
            span.setStatus({ code: api.SpanStatusCode.ERROR });
            throw e;
        } finally {
            span.end();
            duree.record((performance.now() - debut) / 1000, { ...attributs, ...(erreur ? { 'error.type': erreur } : {}) });
        }
    });
}
