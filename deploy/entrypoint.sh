#!/usr/bin/env bash
# Container entrypoint for the desk. Moves every path in deploy/state-paths.txt onto the
# volume at $DATA_DIR and leaves a symlink in its place, so scans, applications and built
# PDFs survive a redeploy. The first start seeds the volume from the image copy.
set -euo pipefail
APP=/app
DATA_DIR="${DATA_DIR:-/data}"
mkdir -p "$DATA_DIR"

while IFS= read -r line || [ -n "$line" ]; do
  p="${line%%#*}"; p="${p//[$'\r\t ']/}"
  [ -z "$p" ] && continue
  is_dir=0; [[ "$p" == */ ]] && is_dir=1
  p="${p%/}"
  src="$APP/$p"; dst="$DATA_DIR/$p"

  if [ ! -e "$dst" ]; then
    mkdir -p "$(dirname "$dst")"
    if [ -e "$src" ] && [ ! -L "$src" ]; then
      cp -a "$src" "$dst"
    elif [ "$is_dir" = 1 ]; then
      mkdir -p "$dst"
    fi
  fi

  # Replace the image copy (or a stale link from a previous start) with a link into the volume.
  if [ -L "$src" ] || [ -e "$src" ]; then rm -rf "$src"; fi
  mkdir -p "$(dirname "$src")"
  ln -s "$dst" "$src"
done < "$APP/deploy/state-paths.txt"

echo "desk: state on $DATA_DIR"
exec "$@"
