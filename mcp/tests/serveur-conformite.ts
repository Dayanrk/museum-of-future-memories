// Lanceur réservé à la suite de conformité officielle, qui ne sait pas envoyer de jeton.
// Il monte la même fabrique creerServeur derrière le même createMcpHandler et les mêmes
// contrôles Host/Origin locaux, sans la couche jeton de src/http.ts (testée à part dans
// tests/securite.test.ts). Il n'écoute que sur 127.0.0.1. Ne jamais l'utiliser en production.

import { createServer } from 'node:http';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { SourceCatalogue, urlSite } from '../src/catalogue.ts';
import { creerServeur } from '../src/serveur.ts';

const source = new SourceCatalogue();
const base = urlSite();
const versNode = toNodeHandler(createMcpHandler(() => creerServeur({ source, base })));
const verifierHote = localhostHostValidation();
const verifierOrigine = localhostOriginValidation();
const port = Number(process.env.PORT_CONFORMITE ?? 8790);

createServer((req, res) => {
    if ((req.url ?? '').split('?')[0] !== '/mcp') {
        res.writeHead(404).end();
        return;
    }
    if (!verifierHote(req, res) || !verifierOrigine(req, res)) return;
    void versNode(req, res);
}).listen(port, '127.0.0.1', () => process.stderr.write(`conformité : http://127.0.0.1:${port}/mcp\n`));
