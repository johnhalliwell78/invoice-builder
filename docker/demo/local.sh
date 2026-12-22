#!/bin/sh
# Run the disposable recipient view separately from the full local application.
set -eu
cd "$(dirname "$0")/../.."
umask 077
secrets=docker/.env.demo.local
if [ ! -f "$secrets" ]; then
  db=$(openssl rand -hex 32)
  jwt=$(openssl rand -hex 48)
  (set -C; printf 'DEMO_DB_PASSWORD=%s\nDEMO_JWT_SECRET=%s\n' "$db" "$jwt" > "$secrets")
fi

# Ignore any deployment defaults from the calling shell.
unset DEMO_DB_PASSWORD DEMO_JWT_SECRET
export DEMO_BACKEND_IMAGE=invoice-demo-api:local DEMO_FRONTEND_IMAGE=invoice-demo-web:local
export DEMO_HOST=localhost DEMO_BIND_IP=127.0.0.1 DEMO_HTTP_PORT=18081 DEMO_TLS_PORT=18443
export COMPOSE_PROJECT_NAME=invoice-demo-local
export DEMO_LOCAL_ENV="$secrets"

demo_compose() {
  docker compose --env-file "$secrets" -f docker/compose.demo.yml -f docker/compose.demo.local.yml "$@"
}
demo_probe() {
  python3 docker/demo/probe.py
  curl -fsS http://127.0.0.1:18082/i/example-eur-100 >/dev/null
  printf '%s\n' 'Local browser URL http://127.0.0.1:18082/i/example-eur-100'
}

case "${1:-start}" in
  start)
    docker build -f docker/Dockerfile.backend -t "$DEMO_BACKEND_IMAGE" backend
    docker build -f docker/Dockerfile.frontend -t "$DEMO_FRONTEND_IMAGE" frontend
    demo_compose config --quiet
    demo_compose up -d --wait
    demo_probe ;;
  check) demo_probe ;;
  reset)
    demo_compose exec -T reset psql -X -v ON_ERROR_STOP=1 -f /demo/seed.sql
    demo_probe ;;
  stop) demo_compose down ;;
  *) echo "Usage: $0 [start|check|reset|stop]" >&2; exit 2 ;;
esac
