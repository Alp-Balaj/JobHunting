# cv

One content library. One file per application. No branches.

## Use

```bash
./new.sh acme-corp     # copies the template, opens it
./build.sh acme-corp   # -> out/acme-corp.pdf
./build.sh             # builds everything
git tag sent/2026-09-acme-corp   # after you send it
```

The tag is the point of using git here. It freezes the exact PDF a company
is holding, so when they call in three months you can rebuild what they read.
Branches can't do that — they keep moving.

## From a posting

The faster start is `../profile`, which knows what each scanned posting asks for:

```bash
cd ../profile && node tailor.mjs 12 --slug acme-corp   # posting #12 from jobscan → applications/acme-corp.tex
```

The file it writes is the template with the blocks ordered by overlap with the
posting, a `matches:` comment on each `\input` so you know what to cut, and a
header comment listing what the posting wants that you have, are learning, or
do not have yet. The summary is still yours to write.

## Rules

- `content/` is shared. Never edit it to suit one application.
- `content/skills.tex` is **generated** by `../profile/render-skills.mjs` from
  `../profile/skills.yml`: only skills with state `have` and evidence appear.
  An application written by `tailor.mjs` carries its own inline Skills section
  instead: the evidenced skills plus everything the posting names, each gap
  marked `committed` in a comment because it is now a brian-brennt tier to
  learn before the interview.
- `applications/*.tex` is where you choose blocks and order. That's the
  whole customisation surface, plus the summary.
- Three project slots. If you want a fourth in, something comes out.
- `build.sh` checks the PDF extracts as readable text and warns above one
  page. Both warnings are worth obeying.

## Requires

Arch:

```bash
sudo pacman -S texlive-basic texlive-latex texlive-latexrecommended \
               texlive-fontsrecommended texlive-binextra poppler
```

`texlive-binextra` gives `latexmk`, `poppler` gives `pdftotext`/`pdfinfo`.
Builds with XeLaTeX so `ë` and the like come out as real characters.

## Placeholders to fill

- `YOURHANDLE` in `content/header.tex` and the project files
- `YOURAPP.example` in the recipe app and expense tracker
- every `TODO:` — the `TODO:` in a bullet means that bullet has no number
  in it yet
