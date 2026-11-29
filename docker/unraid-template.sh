#!/bin/bash
# One-time switch: run Platen's app container from an Unraid template, so the
# Docker tab's "Check for Updates" and "apply update" work for it.
#
#   bash /mnt/user/appdata/platen/docker/unraid-template.sh
#
# What it does:
#   1. Writes /boot/config/plugins/dockerMan/templates-user/my-platen.xml from
#      docker/platen.unraid.xml, with the values from your docker/.env filled
#      in (paths, port, secrets, settings), so nothing needs retyping.
#   2. Moves platen-db and platen-redis onto the Docker network "platen",
#      which the template joins so the app can reach them by name.
#   3. Removes the app container that docker compose started, to make way for
#      the one you add from the template.
#
# Your photos, database, thumbnails and settings live in mapped folders and
# are not touched. Platen is offline between step 3 and adding the container
# from the template, which takes a minute.
#
# Testing: PLATEN_TEMPLATE_OUT=/some/file.xml PLATEN_SKIP_DOCKER=1 writes the
# template there and skips the Docker steps.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATES=/boot/config/plugins/dockerMan/templates-user
OUT="${PLATEN_TEMPLATE_OUT:-$TEMPLATES/my-platen.xml}"
NETWORK=platen

fail() { echo "Error: $*" >&2; exit 1; }

[ -n "${PLATEN_TEMPLATE_OUT:-}" ] || [ -d "$TEMPLATES" ] ||
  fail "$TEMPLATES does not exist. Run this on the Unraid server."
[ -f "$DIR/.env" ] || fail "$DIR/.env not found. It holds your secrets and paths."
[ -f "$DIR/platen.unraid.xml" ] || fail "$DIR/platen.unraid.xml not found. Run 'git pull' first."
command -v gawk >/dev/null || fail "gawk not found."

# --- read docker/.env the way docker compose does --------------------------------
# Parsed rather than sourced, so nothing in it is ever executed.
declare -A ENV=()
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
  [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
  key="${BASH_REMATCH[2]}"
  value="${BASH_REMATCH[3]}"
  if [[ "$value" =~ ^\"(.*)\"[[:space:]]*$ ]] || [[ "$value" =~ ^\'(.*)\'[[:space:]]*$ ]]; then
    value="${BASH_REMATCH[1]}"
  else
    # Unquoted: " # ..." starts a comment, and surrounding spaces are dropped.
    value="$(printf '%s' "$value" | sed -e 's/[[:space:]]\+#.*$//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  fi
  ENV[$key]="$value"
done < "$DIR/.env"

# ${KEY:-default}: the default also covers a key that is set but empty.
get() { local v="${ENV[$1]-}"; if [ -n "$v" ]; then printf '%s' "$v"; else printf '%s' "$2"; fi; }
# Compose resolves relative paths against the folder the compose file is in.
path() {
  local p
  p="$(get "$1" "$2")"
  case "$p" in /*) ;; *) p="$DIR/${p#./}" ;; esac
  printf '%s' "$p"
}

JWT_SECRET="$(get JWT_SECRET '')"
POSTGRES_PASSWORD="$(get POSTGRES_PASSWORD '')"
[ -n "$JWT_SECRET" ] || fail "JWT_SECRET is empty in docker/.env."
[ -n "$POSTGRES_PASSWORD" ] || fail "POSTGRES_PASSWORD is empty in docker/.env."

# The compose file uses ${REDIS_URL-...}: set-but-empty means "no Redis".
if [ "${ENV[REDIS_URL]+set}" = set ]; then REDIS_URL="${ENV[REDIS_URL]}"; else REDIS_URL=redis://platen-redis:6379; fi

# Template target -> value, matching what docker-compose.yml passes the app.
PAIRS="$(mktemp)"
trap 'rm -f "$PAIRS"' EXIT
pair() { printf '%s\037%s\n' "$1" "$2" >> "$PAIRS"; }
pair 3000 "$(get WEBUI_PORT 2283)"
pair /data/library "$(path LIBRARY_PATH ./data/library)"
pair /data/thumbs "$(path THUMBS_PATH ./data/thumbs)"
pair /data/tmp "$(path UPLOAD_TMP_PATH ./data/tmp)"
pair /data/ml-cache "$(path ML_CACHE_PATH ./data/ml-cache)"
pair /data/external "$(path EXTERNAL_PATH ./data/external)"
pair DATABASE_URL "postgres://platen:${POSTGRES_PASSWORD}@platen-db:5432/platen"
pair JWT_SECRET "$JWT_SECRET"
pair PUBLIC_URL "$(get PUBLIC_URL http://localhost:2283)"
pair ALLOW_REGISTRATION "$(get ALLOW_REGISTRATION false)"
pair ENABLE_ML "$(get ENABLE_ML true)"
pair ENABLE_FACES "$(get ENABLE_FACES false)"
pair REDIS_URL "$REDIS_URL"
pair JOB_CONCURRENCY "$(get JOB_CONCURRENCY 3)"
pair TRASH_RETENTION_DAYS "$(get TRASH_RETENTION_DAYS 30)"
pair FACE_MATCH_THRESHOLD "$(get FACE_MATCH_THRESHOLD 0.38)"
pair FACE_MIN_CLUSTER_SIZE "$(get FACE_MIN_CLUSTER_SIZE 2)"
pair EXTERNAL_SCAN_INTERVAL_MINUTES "$(get EXTERNAL_SCAN_INTERVAL_MINUTES 360)"
pair ML_MODEL "$(get ML_MODEL Xenova/clip-vit-base-patch32)"
pair PUID "$(get PUID 99)"
pair PGID "$(get PGID 100)"
pair TRUST_PROXY "$(get TRUST_PROXY loopback,linklocal,uniquelocal)"
pair TZ "$(get TZ UTC)"

# --- 1. the template ---------------------------------------------------------------
# Sets the text of each <Config Target="..."> element. The end of an element's
# start tag is found by skipping quoted attribute values, so nothing in a
# description can be mistaken for it.
mkdir -p "$(dirname "$OUT")"
gawk -v pairs="$PAIRS" -v network="$NETWORK" '
  function esc(s) { gsub(/&/, "\\&amp;", s); gsub(/</, "\\&lt;", s); gsub(/>/, "\\&gt;", s); return s }
  function tag_end(doc, from,    i, c, quoted) {
    quoted = 0
    for (i = from; i <= length(doc); i++) {
      c = substr(doc, i, 1)
      if (c == "\"") quoted = !quoted
      else if (c == ">" && !quoted) return i
    }
    return 0
  }
  BEGIN {
    while ((getline line < pairs) > 0) {
      split(line, f, "\037")
      n++; target[n] = f[1]; value[n] = f[2]
    }
    RS = "^$"
  }
  {
    doc = $0
    for (i = 1; i <= n; i++) {
      at = index(doc, "Target=\"" target[i] "\"")
      if (!at) { print "template has no setting for " target[i] > "/dev/stderr"; exit 2 }
      gt = tag_end(doc, at + length(target[i]) + 9)
      if (!gt) { print "unterminated setting " target[i] > "/dev/stderr"; exit 2 }
      if (substr(doc, gt - 1, 1) == "/") {
        doc = substr(doc, 1, gt - 2) ">" esc(value[i]) "</Config>" substr(doc, gt + 1)
      } else {
        close_at = index(substr(doc, gt + 1), "</Config>")
        if (!close_at) { print "unclosed setting " target[i] > "/dev/stderr"; exit 2 }
        doc = substr(doc, 1, gt) esc(value[i]) substr(doc, gt + close_at)
      }
    }
    sub(/<Network>[^<]*<\/Network>/, "<Network>" network "</Network>", doc)
    printf "%s", doc
  }
' "$DIR/platen.unraid.xml" > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
echo "Wrote $OUT with the values from docker/.env."

if [ "${PLATEN_SKIP_DOCKER:-}" = 1 ]; then exit 0; fi

# --- 2. database and cache onto the shared network ----------------------------------
label() { docker inspect "$1" --format "{{index .Config.Labels \"com.docker.compose.project\"}}" 2>/dev/null || true; }
PROJECT="$(label platen-db)"
compose() { docker compose -f "$DIR/docker-compose.yml" ${PROJECT:+-p "$PROJECT"} "$@"; }

echo "Moving platen-db and platen-redis onto the \"$NETWORK\" network..."
compose up -d platen-db platen-redis

# --- 3. make way for the template's container ---------------------------------------
if [ -n "$(label platen)" ]; then
  docker rm -f platen >/dev/null
  echo "Removed the app container docker compose had started."
elif docker inspect platen >/dev/null 2>&1; then
  echo "A container named platen exists that docker compose did not start; left it alone."
fi
# The network compose used before it had a fixed name, now empty.
if [ -n "$PROJECT" ] && [ "${PROJECT}_default" != "$NETWORK" ]; then
  docker network rm "${PROJECT}_default" >/dev/null 2>&1 || true
fi

cat <<EOF

Done. Now, in the Unraid web UI:
  1. Docker tab -> Add Container.
  2. Template: choose "platen" under User templates.
  3. Check the values (filled in from docker/.env) and click Apply.

From then on, update Platen from the Docker tab: Check for Updates, then
apply update. Start the database and cache from compose with:
  docker compose -f $DIR/docker-compose.yml up -d platen-db platen-redis
EOF

if ! grep -qsE '^DOCKER_USER_NETWORKS="?preserve' /boot/config/docker.cfg; then
  cat <<'EOF'

IMPORTANT: turn on Settings -> Docker -> "Preserve user defined networks"
(switch to Advanced View; Docker must be stopped to change it). Otherwise
Unraid deletes the "platen" network whenever Docker restarts, and Platen
cannot reach its database after a reboot.
EOF
fi
