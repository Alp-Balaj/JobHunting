#!/usr/bin/env bash
# Container entrypoint for the desk. Moves every path in deploy/state-paths.txt onto the
# volume at $DATA_DIR and leaves a symlink in its place, so scans, applications, the profile
# and built PDFs survive a redeploy. The first start seeds the volume from the image copy;
# a directory marked `seed-new` also takes, at every start, the image files it does not have.
set -euo pipefail
APP="${APP:-/app}"
DATA_DIR="${DATA_DIR:-/data}"
mkdir -p "$DATA_DIR"

while IFS= read -r line || [ -n "$line" ]; do
  line="${line%%#*}"; line="${line//$'\r'/}"
  read -r p flags <<<"$line" || true
  [ -z "${p:-}" ] && continue
  is_dir=0; [[ "$p" == */ ]] && is_dir=1
  p="${p%/}"
  src="$APP/$p"; dst="$DATA_DIR/$p"

  if [ ! -e "$dst" ]; then
    mkdir -p "$(dirname "$dst")"
    if [ -e "$src" ] && [ ! -L "$src" ]; then
      cp -a "$src" "$dst"
      # A desk's first boot is never live, whatever the image's config says; flip it on the volume copy on purpose.
      if [ "$p" = "autopilot/config.yml" ]; then
        sed -i -E 's/^([[:space:]]*dry_run:)[^#]*/\1 true /' "$dst"
        grep -qE '^[[:space:]]*dry_run:' "$dst" || printf '\ndry_run: true\n' >> "$dst"
      fi
    elif [ "$is_dir" = 1 ]; then
      mkdir -p "$dst"
    fi
  elif [ "$is_dir" = 1 ] && [[ " ${flags:-} " == *" seed-new "* ]] && [ -d "$src" ] && [ ! -L "$src" ]; then
    # New files from the image (a block committed to git); what the volume has wins.
    (cd "$src" && find . -type f) | while IFS= read -r f; do
      if [ ! -e "$dst/$f" ]; then mkdir -p "$(dirname "$dst/$f")"; cp -a "$src/$f" "$dst/$f"; echo "desk: seeded $p/${f#./}"; fi
    done
  fi

  # Replace the image copy (or a stale link from a previous start) with a link into the volume.
  if [ -L "$src" ] || [ -e "$src" ]; then rm -rf "$src"; fi
  mkdir -p "$(dirname "$src")"
  ln -s "$dst" "$src"
done < "$APP/deploy/state-paths.txt"

echo "desk: state on $DATA_DIR"
exec "$@"
