#!/bin/sh
# Runs on the server, from /opt/ahead (ERP and ERP-console side by side, .env next to them).
# Backs up the databases, builds the four images one at a time (the server is small), then
# restarts what changed. Each API applies its own migrations when it starts.
set -e
cd "$(dirname "$0")/../.."
C="sudo docker compose -f ERP/deploy/docker-compose.prod.yml --env-file .env"

mkdir -p backups
if sudo docker ps --format '{{.Names}}' | grep -q '^ahead-postgres-1$'; then
  echo "=== backup $(date +%T)"
  sudo docker exec ahead-postgres-1 pg_dumpall -U postgres | gzip > "backups/db-$(date +%Y%m%d-%H%M%S).sql.gz"
  ls -1t backups/db-*.sql.gz | tail -n +8 | xargs -r rm -f   # keep the last 7
fi

for s in backend console-api frontend console-web; do echo "=== build $s $(date +%T)"; $C build "$s"; done
echo "=== up $(date +%T)"; $C up -d
sudo docker image prune -f > /dev/null
echo "=== DONE $(date +%T)"
