#!/bin/sh
set -eu

DATA="${DATA_DIR:-/data}"
mkdir -p "$DATA"

# Контейнер стартует root-ом только чтобы поправить права на bind-mount,
# затем процесс работает от непривилегированного пользователя node.
if [ "$(id -u)" = "0" ]; then
  chown -R node:node "$DATA" || true
  exec setpriv --reuid=node --regid=node --clear-groups "$@"
fi

exec "$@"
