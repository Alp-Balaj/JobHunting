# cv

One content library. One master CV, optionally one file per application. No branches.

`master/master-cv.pdf` is the CV every application goes out with by default. It
lives on the desk (replace it from the CVs tab, Master CV → Upload / replace, or
`node ../profile/sync.mjs push` after replacing the file here); this checkout's copy
is only the seed for a new desk.

## Use

```bash
./new.sh acme-corp     # copies the template, opens it (only for a CV written for one posting)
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

By default an application needs no file here: `cd ../profile && node tailor.mjs 12 --slug acme-corp --master`
records it to go out with the master CV. Tailoring is optional, only when a CV should be written for one posting.
The faster start for that is `../profile`, which knows what each scanned posting asks for:

```bash
cd ../profile && node tailor.mjs 12 --slug acme-corp --fit   # posting #12 from jobscan → applications/acme-corp.tex
```

The file it writes is sendable as it is: a `\headline{...}` under the name that
mirrors the posting's title (seniority words dropped) and the stack it asks for,
a two-sentence Summary written from `profile.yml` facts in the posting's
vocabulary, a `\wanted{...}` line naming the posting's skills, a
`\keepbullets{...}` before each block naming the bullets that carry the most of
them (with a `matches:` comment saying why), the projects that overlap the
posting most, and a Skills section in the posting's own words ("SQL Server
(MSSQL)" when the posting says SQL Server). With `--fit` (what the desk passes)
it builds the PDF and, while it runs past one page, cuts bullets and project
slots in a fixed order and builds again; the header comment names the fit level
it landed on. Reword the headline and Summary if you like; add nothing you
cannot defend from the blocks below them.

`cd ../profile && node cvdiff.mjs` compares the application files (headline, wanted skills, printed bullets, skills
rows) and flags near-identical pairs; `node cvdiff.mjs a b` shows the differences.

## What build.sh checks

After every build the PDF is read the way a recipient's software reads it:

- the text layer extracts, with the sections in page order (what an ATS parses);
- no placeholder survived: the tokens listed in `placeholders.txt` (`TODO`, `YOURHANDLE`,
  `YOURREPO`, `YOURAPP`). One of these makes the script exit 1 after building
  everything, so a CV with a TODO on it cannot pass as finished. `track.mjs`'s freeze
  check reads the same file; edit the list there, nowhere else;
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
and `\maxbullets{0}` lifts the cap. The two combine. `\keepbullets{1,3}` right
before an `\input` is the precise one and the one `tailor.mjs` writes: that
block prints exactly its 1st and 3rd tagged bullets, whatever the other two
knobs say, and the list clears when the block ends. `\orderbullets{3,1}` is the same set printed in the listed order, best first (`tailor.mjs` writes it when the best
bullet is not the first). `tailor.mjs` picks, per
block, the bullets that score highest for the posting (skill weights, see `profile/lib/relevance.mjs`), keeps at least
one so no role goes bare, and with `--fit` lowers the counts level by level
(`profile/lib/tailoring.mjs FIT_LEVELS`: bullets per current role, per earlier
role, project slots, then the Skills rows the posting does not touch) until the
PDF is one page. By hand, the order to cut in is the same: a bullet from a
`\keepbullets` list, a project slot, a Skills row, then a block.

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
- A Skills row holds at most nine skills, so it stays on one line. On an
  application the posting's skills always print and come first; the rest fill
  the row in `skills.yml` order, and anything left out is named in a comment on
  that `\skillrow` line. A skill marked `cv: wanted` in `skills.yml` (Message
  queues, WebSockets / SignalR, AuthN/AuthZ) gets a place in a row only when
  the posting names it; its bullets carry it otherwise. `label:` gives the short
  CV text (Elasticsearch, MongoDB).

## Requires

Arch:

```bash
sudo pacman -S texlive-basic texlive-latex texlive-latexrecommended \
               texlive-fontsrecommended texlive-binextra poppler
```

`texlive-binextra` gives `latexmk`, `poppler` gives `pdftotext`/`pdfinfo`.
Without TeX Live, `sudo pacman -S tectonic poppler` is enough: when `latexmk` is
not on the PATH, `build.sh` builds with tectonic through `../deploy/latexmk`,
which is what the desk does.
Builds with XeLaTeX. The font is TeX Gyre Heros (in `texlive-fontsrecommended`
and tectonic's bundle), loaded by file name so no system font setup is needed;
Latin Modern is the fallback if it is missing. Windows: MiKTeX has both.

## Placeholders to fill

- `YOURREPO` in the orchestrator block
- `YOURAPP.example` in the expense tracker
- every `TODO:` — the `TODO:` in a bullet means that bullet has no number
  in it yet

`build.sh` lists what is left, per PDF, until none remain.
