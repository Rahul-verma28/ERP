#!/usr/bin/env bash
# Puts the `prod` branches of ERP and ERP-console live. Only what is pushed to origin/prod goes:
#   merge into prod, push, then run   bash deploy/ship.sh
# It sends both trees to the server (/opt/ahead/ERP, /opt/ahead/ERP-console), keeps the server's
# .env, and starts deploy/build.sh there in the background (log: /opt/ahead/build.log).
set -euo pipefail
SERVER=${SERVER:-ubuntu@130.210.5.24}
KEY=${KEY:-$HOME/.ssh/oracle_key}
ERP=$(cd "$(dirname "$0")/.." && pwd)
CONSOLE=${CONSOLE_REPO:-$ERP/../ERP-console}
SSH=(ssh -i "$KEY" -o ConnectTimeout=20 "$SERVER")

send() { # repo folder-on-server
  git -C "$1" fetch -q origin prod
  echo "→ $2 at $(git -C "$1" log -1 --format='%h %s' origin/prod | cut -c1-70)"
  git -C "$1" -c core.autocrlf=false archive --format=tar.gz origin/prod |
    "${SSH[@]}" "set -e; cd /opt/ahead; rm -rf $2.new; mkdir $2.new; tar -xzf - -C $2.new; rm -rf $2; mv $2.new $2"
}
send "$ERP" ERP
send "$CONSOLE" ERP-console

"${SSH[@]}" "cd /opt/ahead && chmod +x ERP/deploy/build.sh && setsid -f ERP/deploy/build.sh > build.log 2>&1 < /dev/null"
echo "Building on the server. Follow it with:"
echo "  ssh -i $KEY $SERVER tail -f /opt/ahead/build.log"
