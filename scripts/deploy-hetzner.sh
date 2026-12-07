#!/usr/bin/env bash
#
# Rollt meteokit/src nach /apps/meteokit/src aus. Von dort laden die
# Single-File-Tools unter cockpit.wetterheidi.de/meteokit/ die Module zur
# Laufzeit (z. B. /meteokit/src/context.js). Vite-Apps (dronecast,
# trajectories) bündeln meteokit dagegen beim eigenen Build.
#
# Aufruf: npm run deploy

set -euo pipefail

SERVER="root@178.104.206.136"
REMOTE_DIR="/apps/meteokit/src"
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Synchronisiere src/ nach $SERVER:$REMOTE_DIR ..."
ssh "$SERVER" "mkdir -p '$REMOTE_DIR'"   # macOS-rsync kennt --mkpath nicht
rsync -avz --delete --exclude=.DS_Store "$PROJECT_DIR/src/" "$SERVER:$REMOTE_DIR/"
ssh "$SERVER" "chmod -R a+rX /apps/meteokit && test -f '$REMOTE_DIR/context.js'"

echo "==> Fertig: https://cockpit.wetterheidi.de/meteokit/src/"
