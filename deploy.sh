#!/usr/bin/env bash
# Actualiza Prevenzo en el VPS (como root):  bash /home/prevenzoapp/htdocs/app.prevenzo.cl/deploy.sh
# Los datos (base y archivos) viven aparte en /home/prevenzoapp/prevenzo-data: el código se puede reemplazar sin tocarlos.
set -euo pipefail
cd "$(dirname "$0")"
git config --global --add safe.directory "$(pwd)" 2>/dev/null || true
echo "→ Descargando código..."
git pull --ff-only
chown -R prevenzoapp:prevenzoapp .
echo "→ Reiniciando..."
systemctl restart prevenzo-app
sleep 3
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/api/health || true)
if [ "$code" = 200 ]; then echo "✔ Prevenzo actualizado: $(git log --oneline -1)"; else echo "✘ Prevenzo no responde ($code)"; journalctl -u prevenzo-app -n 30 --no-pager; exit 1; fi
