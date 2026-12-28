#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${RUNNER_TEMP:?}" "${DIRECT_URL:?}" "${BACKUP_PUBLIC_KEY:?}"
export GNUPGHOME
GNUPGHOME=$(mktemp -d "$RUNNER_TEMP/gnupg.XXXXXXXX")
printf '%s\n' "$BACKUP_PUBLIC_KEY" | gpg --batch --import
recipient=$(gpg --batch --with-colons --list-keys | awk -F: '$1 == "fpr" && !key {key=$10} END {print key}')
: "${recipient:?Missing backup recipient}"
# Match the server major so pg_restore will work on a server of the same version.
major=$(docker run --rm -e DIRECT_URL postgres:18-alpine sh -ec \
  'psql -XAt --dbname="$DIRECT_URL" -c "SHOW server_version_num"')
[[ "$major" =~ ^(14|15|16|17|18)[0-9]{4}$ ]] || { echo "Unsupported PostgreSQL version" >&2; exit 1; }
major=${major:0:2}
printf 'PostgreSQL %s\n' "$major"
# Stream a custom archive directly to GPG. Never upload an unencrypted dump.
docker run --rm -e DIRECT_URL "postgres:$major-alpine" sh -ec \
  'pg_dump --no-owner --no-acl --format=custom --dbname="$DIRECT_URL"' |
  gpg --batch --trust-model always --encrypt --recipient "$recipient" \
      --output "$RUNNER_TEMP/recording.dump.gpg"
