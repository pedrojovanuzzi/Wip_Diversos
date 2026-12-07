#!/usr/bin/env bash
# Compila e reinicia no pm2.
#
#   ./deploy.sh          -> backend e frontend
#   ./deploy.sh back     -> só o backend  (npx tsc + migrações + pm2 restart server)
#   ./deploy.sh front    -> só o frontend (npm run build + pm2 restart nextjs)
#
# Se a compilação falhar, o pm2 NÃO é reiniciado: o que está no ar continua.

set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ALVO="${1:-tudo}"

backend() {
  echo "==> Backend: npx tsc"
  cd "$RAIZ/backend"
  npx tsc
  # Aplica só as pendentes; sem nenhuma, o TypeORM avisa e segue.
  echo "==> Backend: npm run migration:run"
  npm run migration:run
  echo "==> Backend: pm2 restart server"
  pm2 restart server
}

frontend() {
  echo "==> Next: npm run build"
  cd "$RAIZ/frontend/app_nextjs"
  npm run build
  echo "==> Next: pm2 restart nextjs"
  pm2 restart nextjs
}

case "$ALVO" in
  back | backend) backend ;;
  front | frontend | next) frontend ;;
  tudo | all) backend; frontend ;;
  *)
    echo "Uso: $0 [back|front|tudo]" >&2
    exit 1
    ;;
esac

echo "==> Pronto."
