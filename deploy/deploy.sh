#!/usr/bin/env bash
# Выкладывает код на сервер. База в /var/lib/pepeguesser не трогается.
set -euo pipefail
cd "$(dirname "$0")/.."
rsync -az --delete package.json server web tools assets-built dist deploy production:/opt/apps/pepeguesser/
ssh production 'install -m 644 /opt/apps/pepeguesser/deploy/pepeguesser.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable -q pepeguesser && systemctl restart pepeguesser && systemctl is-active pepeguesser && curl -fsS --retry 20 --retry-delay 1 --retry-all-errors http://127.0.0.1:8810/api/health'
