#!/bin/sh
# Nightly backups of Platen's database, run by the platen-db-backup container.
#
# The photo files describe themselves (each original has a sidecar), but the
# database is the only copy of accounts, albums, people's names, share links,
# two-step sign-in and settings. This writes a compressed pg_dump to /backups:
# once at start if none is less than a day old, then every night at
# DB_BACKUP_HOUR, keeping the newest DB_BACKUP_KEEP.
#
# Restore (see README): pg_restore --clean --if-exists -d platen <file>
set -u

DIR=/backups
KEEP="${DB_BACKUP_KEEP:-14}"
HOUR="${DB_BACKUP_HOUR:-3}"
OWNER="${PUID:-99}:${PGID:-100}"
ERROR_FILE="$DIR/.last-error"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

backup() {
  stamp="$(date '+%Y-%m-%d_%H%M%S')"
  partial="$DIR/.platen-$stamp.dump.partial"
  final="$DIR/platen-$stamp.dump"

  # Written under a temporary name and renamed when complete, so a dump cut
  # short by a restart is never mistaken for a good one.
  if pg_dump --format=custom --compress=6 --file="$partial" 2>"$DIR/.pg_dump.log"; then
    mv "$partial" "$final"
    chown "$OWNER" "$final" 2>/dev/null || true
    rm -f "$ERROR_FILE" "$DIR/.pg_dump.log"
    log "Backed up the database to $final ($(du -h "$final" | cut -f1))."
  else
    rm -f "$partial"
    { date '+%Y-%m-%dT%H:%M:%S%z'; cat "$DIR/.pg_dump.log"; } > "$ERROR_FILE"
    chown "$OWNER" "$ERROR_FILE" 2>/dev/null || true
    log "Database backup FAILED: $(cat "$DIR/.pg_dump.log")"
    return 1
  fi

  # Keep the newest $KEEP; ls -t sorts newest first.
  ls -1t "$DIR"/platen-*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do
    rm -f "$old"
    log "Removed old backup $old."
  done
}

seconds_until_next_run() {
  now="$(date +%s)"
  target="$(date -d "today $HOUR:00" +%s)"
  [ "$target" -le "$now" ] && target="$(date -d "tomorrow $HOUR:00" +%s)"
  echo "$((target - now))"
}

mkdir -p "$DIR"
chown "$OWNER" "$DIR" 2>/dev/null || true

until pg_isready -q; do
  log "Waiting for the database..."
  sleep 5
done

if find "$DIR" -maxdepth 1 -name 'platen-*.dump' -mmin -1440 | grep -q .; then
  log "A backup from the last day exists; next one at $HOUR:00."
else
  backup || true
fi

while :; do
  sleep "$(seconds_until_next_run)"
  backup || true
done
