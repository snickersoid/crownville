#!/bin/bash
# Деплой админки с новой вкладкой "🗡️ Продажа Relikt" на сервер админки (VDSina <SERVER_IP>).
# Запускать С ЭТОГО (Hetzner) сервера ПОСЛЕ того как ключ снова авторизован на VDSina.
set -e
VDSINA=<SERVER_IP>
HERE="$(cd "$(dirname "$0")" && pwd)"
rsync -az -e "ssh -o StrictHostKeyChecking=accept-new -i /root/.ssh/id_ed25519" \
  "$HERE/index.html" "root@${VDSINA}:/root/projects/crownville/admin/public/index.html"
ssh -o StrictHostKeyChecking=accept-new -i /root/.ssh/id_ed25519 "root@${VDSINA}" \
  'cd /root/projects/crownville/admin && (docker compose up -d --build crownville-admin || docker-compose up -d --build crownville-admin)'
echo "DONE: админка пересобрана на VDSina"
