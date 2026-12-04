#!/usr/bin/env bash
# Lance le Musée des Souvenirs du Futur en une commande (macOS ou Linux).
#
#   ./lancer.sh          le site et les comptes visiteurs sur http://127.0.0.1:5200
#   ./lancer.sh mcp      la même chose, plus le serveur MCP en HTTP sur http://127.0.0.1:8787/mcp
#   ./lancer.sh tests    tous les tests automatiques (serveur du site et serveur MCP)
#
# Prérequis : Node.js 25 ou plus récent (24 suffit pour le site seul). Rien d'autre :
# le serveur du site n'a aucune dépendance, et celles du serveur MCP s'installent toutes
# seules la première fois (npm ci). Ctrl+C arrête tout.

set -uo pipefail
cd "$(dirname "$0")"

PORT_SITE="${MUSEE_PORT:-5200}"
PORT_MCP="${MUSEE_MCP_PORT:-8787}"
MODE="${1:-site}"

rouge() { printf '\033[31m%s\033[0m\n' "$*"; }
vert() { printf '\033[32m%s\033[0m\n' "$*"; }

# ---------- Node ----------
if ! command -v node >/dev/null 2>&1; then
  rouge "Node.js est introuvable. Installe Node 25 ou plus récent : https://nodejs.org"
  exit 1
fi
MAJEURE="$(node -p 'process.versions.node.split(".")[0]')"
if (( MAJEURE < 24 )); then
  rouge "Node $(node -v) est trop ancien : il faut Node 24 pour le site, 25 pour le serveur MCP."
  exit 1
fi
if [[ "$MODE" != "site" ]] && (( MAJEURE < 25 )); then
  rouge "Le serveur MCP demande Node 25 ou plus récent (installé : $(node -v))."
  exit 1
fi

dependances_mcp() {
  if [[ ! -d mcp/node_modules ]]; then
    echo "Installation des dépendances du serveur MCP (une seule fois)…"
    (cd mcp && npm ci --ignore-scripts --no-audit --no-fund) || { rouge "npm ci a échoué dans mcp/."; exit 1; }
  fi
}

# ---------- tests ----------
if [[ "$MODE" == "tests" ]]; then
  dependances_mcp
  echo "== Serveur du site (serveur/)"
  (cd serveur && npm test) || { rouge "Échec des tests du serveur du site."; exit 1; }
  echo "== Serveur MCP (mcp/)"
  (cd mcp && npm test) || { rouge "Échec des tests du serveur MCP."; exit 1; }
  vert "Tous les tests sont passés."
  exit 0
fi

if [[ "$MODE" != "site" && "$MODE" != "mcp" ]]; then
  echo "Usage : ./lancer.sh [site|mcp|tests]"
  exit 1
fi

# ---------- serveurs ----------
ENFANTS=()
arreter() {
  for pid in "${ENFANTS[@]}"; do kill "$pid" 2>/dev/null; done
  wait 2>/dev/null
  echo
  echo "Arrêté."
}
trap arreter EXIT INT TERM

MUSEE_PORT="$PORT_SITE" node serveur/src/principal.ts &
ENFANTS+=($!)

for _ in $(seq 50); do
  curl -sf "http://127.0.0.1:$PORT_SITE/api/sante" >/dev/null 2>&1 && break
  sleep 0.1
done
if ! curl -sf "http://127.0.0.1:$PORT_SITE/api/sante" >/dev/null 2>&1; then
  rouge "Le serveur du site n'a pas démarré (le port $PORT_SITE est peut-être déjà pris : MUSEE_PORT=5300 ./lancer.sh)."
  exit 1
fi

if [[ "$MODE" == "mcp" ]]; then
  dependances_mcp
  JETON="${MUSEE_MCP_JETON:-$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')}"
  (cd mcp && MUSEE_MCP_JETON="$JETON" MUSEE_MCP_PORT="$PORT_MCP" MUSEE_URL_SITE="http://127.0.0.1:$PORT_SITE/" MUSEE_LOG=warn \
    exec node --permission --allow-fs-read=. --allow-fs-read=../site/contenu/faits.json --allow-net src/http.ts) 2>/dev/null &
  ENFANTS+=($!)
  for _ in $(seq 50); do curl -sf "http://127.0.0.1:$PORT_MCP/sante" >/dev/null 2>&1 && break; sleep 0.1; done
fi

# Le serveur du site affiche déjà son adresse ; on ajoute celle du MCP.
if [[ "$MODE" == "mcp" ]]; then
  vert "  Serveur MCP (HTTP)           → http://127.0.0.1:$PORT_MCP/mcp"
  echo
  echo "  Jeton à envoyer dans « Authorization: Bearer » :"
  echo "  $JETON"
  echo
  echo "  Pour l'essayer dans Claude Code (dans un autre terminal) :"
  echo "  claude mcp add --transport http musee http://127.0.0.1:$PORT_MCP/mcp --header \"Authorization: Bearer $JETON\""
  echo
  echo "  Ou avec l'Inspector officiel :"
  echo "  npx @modelcontextprotocol/inspector --cli http://127.0.0.1:$PORT_MCP/mcp --header \"Authorization: Bearer $JETON\" --method tools/list"
fi
echo
echo "  Ctrl+C pour arrêter."
wait
