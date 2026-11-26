#!/usr/bin/env bash
# Build every application, or one: ./build.sh acme
#
# After each build the PDF is checked the way a recipient would read it:
#   - the text layer extracts, with the sections in order (what an ATS parses)
#   - no placeholder survived (the tokens in placeholders.txt): a CV with one is not sendable
#   - one page (two for a \roomylayout CV); when it is over, how many lines spilled
# Placeholders make the script exit 1 after building everything, so nothing with
# a TODO on it can pass as finished. Overflow is reported, not fatal.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out

# Placeholder tokens (see placeholders.txt) joined into one grep -E alternation.
phpat=$(tr -d '\r' < placeholders.txt | grep -v -E '^[[:space:]]*(#|$)' | paste -sd'|' -)
[ -n "$phpat" ] || { echo "cv/placeholders.txt has no tokens"; exit 1; }

targets=()
if [ $# -gt 0 ]; then
  targets=("applications/$1.tex")
else
  for f in applications/*.tex; do
    [[ "$(basename "$f")" == _* ]] && continue
    targets+=("$f")
  done
fi

# No TeX Live on this machine? tectonic with the desk's latexmk stand-in builds the same PDFs.
latexmk=(latexmk)
if ! command -v latexmk >/dev/null; then
  if command -v tectonic >/dev/null; then latexmk=(bash ../deploy/latexmk)
  else echo "no latexmk and no tectonic on PATH: install one of them (see README.md, Requires)"; exit 1; fi
fi

have_pdftotext=0; command -v pdftotext >/dev/null && have_pdftotext=1
have_pdfinfo=0;   command -v pdfinfo   >/dev/null && have_pdfinfo=1
blocked=0

for f in "${targets[@]}"; do
  name=$(basename "$f" .tex)
  if ! "${latexmk[@]}" -xelatex -interaction=nonstopmode -halt-on-error \
          -jobname="$name" -outdir=out "$f" >"out/$name.build.log" 2>&1; then
    echo "FAILED $f — last lines of out/$name.build.log:"
    grep -n -A3 "^!" "out/$name.log" 2>/dev/null | head -20 || tail -20 "out/$name.build.log"
    exit 1
  fi
  pdf="out/$name.pdf"
  echo "built  $pdf"

  # A two-page CV (\roomylayout) puts Skills on page 1, above the projects; that order is meant.
  order="Summary Experience Projects Skills Education"; maxpages=1
  if grep -q '^[[:space:]]*\\roomylayout' "$f"; then order="Summary Experience Skills Projects Education"; maxpages=2; fi

  if [ "$have_pdftotext" = 1 ]; then
    txt=$(pdftotext -layout "$pdf" - 2>/dev/null || true)

    # ATS check: readable text, sections in the order they appear on the page.
    grep -q "Alp Balaj" <<<"$txt" || echo "  WARN: name not extractable from the text layer"
    last=0; prev=""
    for sec in $order; do
      pos=$(grep -n -i -m1 "^[[:space:]]*$sec[[:space:]]*$" <<<"$txt" | cut -d: -f1 || true)
      [ -z "$pos" ] && continue
      if [ "$pos" -lt "$last" ]; then echo "  WARN: section '$sec' extracts before '$prev' — layout is confusing the text layer"; fi
      last=$pos; prev=$sec
    done

    # Placeholders: anything that must be filled in before this can be sent.
    # The token list is cv/placeholders.txt, shared with freezePdf in profile/lib/applications.mjs.
    ph=$(grep -o -E "$phpat" <<<"$txt" | sort | uniq -c | sort -rn || true)
    if [ -n "$ph" ]; then
      blocked=1
      echo "  NOT SENDABLE: placeholders in the PDF:"
      while IFS= read -r line; do echo "    $line"; done <<<"$ph"
    fi
  fi

  # One page is the target at this level of experience, two for a \roomylayout CV. Say how far over it is.
  if [ "$have_pdfinfo" = 1 ]; then
    n=$(pdfinfo "$pdf" 2>/dev/null | awk '/^Pages/{print $2}')
    if [ "${n:-1}" -gt "$maxpages" ]; then
      over=""
      if [ "$have_pdftotext" = 1 ]; then
        lines=$(pdftotext -f $(( maxpages + 1 )) "$pdf" - 2>/dev/null | grep -c . || true)
        over=" (${lines} lines spill onto page $(( maxpages + 1 )))"
      fi
      echo "  NOTE: $n pages$over — lower \\maxbullets or enable \\trimbullets, then cut a block."
    fi
  fi
done

if [ "$blocked" = 1 ]; then
  echo "placeholders found: fill them before sending (exit 1)"
  exit 1
fi
