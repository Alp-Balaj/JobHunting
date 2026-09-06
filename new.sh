#!/usr/bin/env bash
# ./new.sh acme-corp  ->  applications/acme-corp.tex, opened in $EDITOR
set -euo pipefail
cd "$(dirname "$0")"
[ $# -eq 1 ] || { echo "usage: ./new.sh <company-slug>"; exit 1; }
dst="applications/$1.tex"
[ -e "$dst" ] && { echo "$dst exists"; exit 1; }
cp applications/_template.tex "$dst"
echo "created $dst"
"${EDITOR:-vi}" "$dst"
