#!/usr/bin/env bash
# Test de charge du vrai transport HTTP (critère 45), avec l'Inspector officiel.
# Échoue (code 10) si une requête échoue, si le p99 dépasse 250 ms, ou si p50/p99
# régressent de plus de 50 % par rapport à la mesure de référence.
# Usage : bash tests/charge.sh            (compare à tests/charge-reference.json)
#         bash tests/charge.sh --reference (enregistre une nouvelle référence)
set -euo pipefail
cd "$(dirname "$0")/.."
INSPECTOR="@modelcontextprotocol/inspector@2.17.0"
PORT="${PORT_CHARGE:-8797}"
JETON="$(openssl rand -hex 32)"

MUSEE_MCP_JETON="$JETON" MUSEE_MCP_PORT="$PORT" MUSEE_APPELS_PAR_MINUTE=1000000 MUSEE_RAFALE=100000 MUSEE_LOG=warn \
  node --permission --allow-fs-read=. --allow-fs-read=../site/contenu/faits.json --allow-net src/http.ts &
SERVEUR=$!
trap 'kill $SERVEUR 2>/dev/null' EXIT
for _ in $(seq 50); do curl -sf "http://127.0.0.1:$PORT/sante" >/dev/null && break; sleep 0.1; done

COMMUNS=(--cli "http://127.0.0.1:$PORT/mcp" --header "Authorization: Bearer $JETON"
  --method tools/call --tool-name musee_chercher_faits --tool-arg theme=Santé
  --load --load-duration 10 --load-concurrency 20 --load-max-p99 250 --load-max-error-rate 0)

if [[ "${1:-}" == "--reference" ]]; then
  npx -y "$INSPECTOR" "${COMMUNS[@]}" --format json > tests/charge-reference.json
  echo "Référence enregistrée dans tests/charge-reference.json"
elif [[ "${CHARGE_SANS_REFERENCE:-}" == "1" ]]; then
  # CI : machines différentes de celle de la référence, on garde les seuils absolus seulement.
  npx -y "$INSPECTOR" "${COMMUNS[@]}"
else
  npx -y "$INSPECTOR" "${COMMUNS[@]}" --load-baseline tests/charge-reference.json --load-max-regression 50
fi
