#!/usr/bin/env bash
# Build hometutor/dist from public/, filling in the Supabase URL and publishable (public) key.
# Usage: SUPABASE_URL=… SUPABASE_PUBLISHABLE_KEY=… bash hometutor/build.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
: "${SUPABASE_URL:?missing SUPABASE_URL}" "${SUPABASE_PUBLISHABLE_KEY:?missing SUPABASE_PUBLISHABLE_KEY}"
[[ "$SUPABASE_PUBLISHABLE_KEY" == sb_publishable_* ]] || { echo "SUPABASE_PUBLISHABLE_KEY must be the publishable key"; exit 1; }
URL="${SUPABASE_URL%/}"
rm -rf "${DIR:?}/dist"
cp -r "$DIR/public" "$DIR/dist"
find "$DIR/dist" -type f \( -name '*.html' -o -name '_headers' \) -print0 |
  xargs -0 sed -i "s|__SUPABASE_URL__|$URL|g; s|__SUPABASE_PUBLISHABLE_KEY__|$SUPABASE_PUBLISHABLE_KEY|g"
if grep -rq "__SUPABASE_" "$DIR/dist"; then echo "placeholder left in dist"; exit 1; fi
echo "built $DIR/dist"
