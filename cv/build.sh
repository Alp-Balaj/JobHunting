#!/usr/bin/env bash
# Build every application, or one: ./build.sh acme
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out

targets=()
if [ $# -gt 0 ]; then
  targets=("applications/$1.tex")
else
  for f in applications/*.tex; do
    [[ "$(basename "$f")" == _* ]] && continue
    targets+=("$f")
  done
fi

for f in "${targets[@]}"; do
  name=$(basename "$f" .tex)
  latexmk -xelatex -interaction=nonstopmode -halt-on-error \
          -jobname="$name" -outdir=out "$f" >/dev/null
  echo "built  out/$name.pdf"

  # ATS check: the PDF must extract as readable text, in order.
  if command -v pdftotext >/dev/null; then
    txt=$(pdftotext "out/$name.pdf" - 2>/dev/null || true)
    for needle in "Alp Balaj" "Experience" "InterAdria"; do
      grep -qi -- "$needle" <<<"$txt" || echo "  WARN: '$needle' not extractable"
    done
  fi
done

# One page is the target at this level of experience.
for f in out/*.pdf; do
  n=$(pdfinfo "$f" 2>/dev/null | awk '/^Pages/{print $2}')
  [ "${n:-1}" -gt 1 ] && echo "  NOTE: $(basename "$f") is $n pages — cut something."
done
