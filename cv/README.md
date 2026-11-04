# cv

One content library. One file per application. No branches.

## Use

```bash
./new.sh acme-corp     # copies the template, opens it
./build.sh acme-corp   # -> out/acme-corp.pdf, then checks it (see below)
./build.sh             # builds everything
cd ../profile && node track.mjs acme-corp --status sent   # freezes out/acme-corp.pdf as sent/acme-corp-<date>.pdf
git add sent && git commit                                # that file is the page they are holding
```

`out/` is scratch and gitignored. `sent/` is the record: the exact PDF a company
received, copied there by `track.mjs` when you mark the application sent, so
when they call in three months you open what they read instead of rebuilding
it with whatever TeX engine is around by then. `track.mjs` refuses to freeze a
PDF that still has a placeholder in it.

## From a posting

The faster start is `../profile`, which knows what each scanned posting asks for:

```bash
cd ../profile && node tailor.mjs 12 --slug acme-corp   # posting #12 from jobscan → applications/acme-corp.tex
```

The file it writes is the template with the blocks ordered by overlap with the
posting, a `\wanted{...}` line naming the posting's skills, a `matches:` and
`trimmed:` comment on each `\input` so you know what to cut, and a header
comment listing what the posting wants that you have, are learning, or do not
have yet. The summary is still yours to write.

## What build.sh checks

After every build the PDF is read the way a recipient's software reads it:

- the text layer extracts, with the sections in page order (what an ATS parses);
- no placeholder survived: `TODO`, `YOURHANDLE`, `YOURREPO`, `YOURAPP`. One of these makes
  the script exit 1 after building everything, so a CV with a TODO on it cannot
  pass as finished;
- one page. When it is not, how many lines spilled onto page 2.

## Getting to one page

Every bullet in `content/` is tagged with the skill ids it is evidence for:

```latex
\tb{kafka,aws,microservices}{Designed and built microservice architectures ...}
```

An application file says what the posting wants and, optionally, trims:

```latex
\wanted{kafka,aws,ai-agents}
\trimbullets          % from here on, a tagged bullet prints only if one of its ids is wanted
\input{content/experience/moveo}
\allbullets           % this block in full again
\input{content/experience/interadria}
```

A block whose bullets all trim away drops its list rather than leaving an
empty bullet. `\maxbullets{4}` is the milder knob: every block prints at most
its first four bullets (bullets in `content/` are ordered most important first),
and `\maxbullets{0}` lifts the cap. The two combine. `tailor.mjs` writes
`\wanted` from the posting and switches `\trimbullets` on when every block
keeps at least one bullet and at least half survive overall; otherwise it
writes `\maxbullets{4}` on and leaves `\trimbullets` commented out with the
numbers. The order to cut in: lower `\maxbullets`, enable `\trimbullets`,
then a project slot, then a block.

Project links are written without the scheme, `github.com/user/repo`: that is
what prints, and it links to `https://`. Entries with no bullets under them
(education) use `\cvline`, which sets the dates inline: a right-aligned date
column next to an entry with nothing below it is read by text extractors as a
separate column, and the dates land on the wrong entry.

## Rules

- `content/` is shared. Never edit it to suit one application. Tag new bullets.
- `content/skills.tex` is **generated** by `../profile/render-skills.mjs` from
  `../profile/skills.yml`: only skills with state `have` and evidence appear.
  An application written by `tailor.mjs` carries its own inline Skills section
  instead: the evidenced skills plus everything the posting names, the
  posting's skills first in each row, each gap marked `committed` in a comment
  because it is now a brian-brennt tier to learn before the interview.
- `applications/*.tex` is where you choose blocks, order and trimming. That's
  the whole customisation surface, plus the summary.
- Three project slots. If you want a fourth in, something comes out.
- Spoken languages are one item in the header line, not a Skills row. Data
  skills sit in the Backend row and testing skills in Practices.

## Requires

Arch:

```bash
sudo pacman -S texlive-basic texlive-latex texlive-latexrecommended \
               texlive-fontsrecommended texlive-binextra poppler
```

`texlive-binextra` gives `latexmk`, `poppler` gives `pdftotext`/`pdfinfo`.
Builds with XeLaTeX. The font is TeX Gyre Heros (in `texlive-fontsrecommended`
and tectonic's bundle), loaded by file name so no system font setup is needed;
Latin Modern is the fallback if it is missing. Windows: MiKTeX has both.

## Placeholders to fill

- `YOURHANDLE` in `content/header.tex` (LinkedIn), `YOURREPO` in the orchestrator block
- `YOURAPP.example` in the expense tracker
- every `TODO:` — the `TODO:` in a bullet means that bullet has no number
  in it yet

`build.sh` lists what is left, per PDF, until none remain.

## Later

- **Shorten the Skills rows.** The Backend row carries twelve items over two
  lines and reads as a wall; a recruiter skims rows of about seven. Cap each row
  (in `profile/lib/common.mjs` `skillRows`, used by both `render-skills.mjs` and
  `tailor.mjs`) and let the overflow drop, with the posting's skills still first.
  Drop near-duplicates from the row: Message queues sits next to Kafka, and
  WebSockets / SignalR and AuthN/AuthZ are already proven in bullets. Shorten the
  Linux label in `profile/skills.yml` to "Linux"; the Arch/Hyprland detail belongs
  in the dotfiles block, not the row. Identified 2026-11-04 from the Kuali build.
