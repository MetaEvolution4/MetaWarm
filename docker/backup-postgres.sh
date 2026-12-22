#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
mkdir -p "$BACKUP_DIR"

FILE="$BACKUP_DIR/metawarm_${TIMESTAMP}.sql.gz"
echo "[MetaWarm Backup] Exporting PostgreSQL database to $FILE..."
pg_dump "${DATABASE_URL}" | gzip > "$FILE"

echo "[MetaWarm Backup] Cleaning backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -type f -name "metawarm_*.sql.gz" -mtime +"$RETENTION_DAYS" -delete
echo "[MetaWarm Backup] Done."
