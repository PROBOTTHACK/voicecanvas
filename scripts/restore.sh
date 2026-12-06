#!/bin/sh
# Restores a backup made by backup.sh (REPLACES the current data):
#   sh scripts/restore.sh /var/backups/voicecanvas/db-<stamp>.dump /var/backups/voicecanvas/objects-<stamp>.tar.gz
# Run from the repo folder. The app is stopped during the restore and started again after.
set -eu
DB_DUMP="$1"
OBJECTS="$2"
COMPOSE="docker compose --env-file .env.prod -f docker-compose.prod.yml"

$COMPOSE stop app
$COMPOSE exec -T db pg_restore -U voicecanvas -d voicecanvas --clean --if-exists < "$DB_DUMP"
docker run --rm -v voicecanvas-prod_objects:/data -v "$(dirname "$OBJECTS")":/backup:ro alpine \
  sh -c "rm -rf /data/* && tar xzf /backup/$(basename "$OBJECTS") -C /data"
$COMPOSE start app
echo "restored $DB_DUMP and $OBJECTS"
