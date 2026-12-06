#!/bin/sh
# Daily backup on the server: the database (pg_dump) and the image storage volume, into
# $BACKUP_DIR (default /var/backups/voicecanvas), keeping the last $KEEP_DAYS days (7).
# Run from the repo folder (where docker-compose.prod.yml is), e.g. from cron:
#   15 3 * * * cd /home/ubuntu/voicecanvas && sh scripts/backup.sh >> /var/log/voicecanvas-backup.log 2>&1
set -eu
BACKUP_DIR="${BACKUP_DIR:-/var/backups/voicecanvas}"
KEEP_DAYS="${KEEP_DAYS:-7}"
COMPOSE="docker compose --env-file .env.prod -f docker-compose.prod.yml"
STAMP="$(date -u +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
$COMPOSE exec -T db pg_dump -U voicecanvas -d voicecanvas --format=custom > "$BACKUP_DIR/db-$STAMP.dump"
docker run --rm -v voicecanvas-prod_objects:/data:ro -v "$BACKUP_DIR":/backup alpine \
  tar czf "/backup/objects-$STAMP.tar.gz" -C /data .
find "$BACKUP_DIR" -name 'db-*.dump' -mtime +"$KEEP_DAYS" -delete
find "$BACKUP_DIR" -name 'objects-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
echo "backup $STAMP done: $(du -sh "$BACKUP_DIR" | cut -f1) in $BACKUP_DIR"
