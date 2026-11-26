# Applications tab: design brief

Research on Mobbin (web), pipeline/CRM boards, record tables with filters, detail drawers.

## What most examples do
- **Board and list are two views of one dataset**, switched from a "View as Board / List" control next to a sort control ([Square](https://mobbin.com/screens/8d75c04b-1d38-4fd8-8340-de79ce82ef47)). Cards stay terse: name, one line of context, a date, "last activity".
- **Filters live in one popover** with a searchable attribute list (Type, Status, Source, Date...) rather than a row of dropdowns ([incident.io](https://mobbin.com/screens/6ab11640-657e-48b3-9cdb-f5e4badcf6d2), [Expensify](https://mobbin.com/screens/4f214d7c-99aa-406d-b046-8c5a94cd8bcc)). Stripe puts a search box and saved quick tabs above the table ([Stripe](https://mobbin.com/screens/c29c4c01-c175-4e9c-9511-0dcf4cddcf2d)).
- **Pipeline cards show typed attributes as icon + value rows** (role, source tag, value) ([folk](https://mobbin.com/screens/a4f893e5-896d-422a-82c3-ef936aee834d)).
- **Table rows open a right-hand panel** that keeps the list visible behind it; sorted-by is stated in the toolbar ([Attio](https://mobbin.com/screens/626e45fb-f3cf-4b83-933d-31e0f92f0de6)).
- **Terminal states are tucked away**: Replit folds Cancelled under Done behind a disclosure ([Replit](https://mobbin.com/screens/ddb5b083-389a-49e4-88c1-ee7f2cfae621)); incident.io has "Empty columns" parked to the side.

## What the best one does differently
Fresha's record drawer ([Fresha](https://mobbin.com/screens/03898f05-9df2-4b49-afd9-6d9cb2ea6b94)) splits the record into **Summary / Notes / Activity** tabs, with Activity as a dated vertical timeline. A tracker's value is the story of one application, so that is the model to borrow. folk's board shows the filter as a real "Where <attribute>" rule, which is clearer than hidden state.

## Direction for the desk
- One toolbar: search, view toggle (Board | Table), a Filters popover (status, source, date range), Sort. State lives in the URL hash query (`#applications?view=board&q=...`) and falls back to localStorage.
- **Board**: columns = pipeline stages (drafted, sent, interview, offer). Rejected / withdrawn / ghosted and manually archived applications collapse into one trailing "Archived" column, closed by default (Replit-style disclosure). Cards: company, title, source chip, last activity, health flags. Drag to move; every card also has a "Move to" select (keyboard, touch). On mobile the columns become a stage selector (segmented tabs) showing one column.
- **Table**: sortable, dense rows; below 720px each row becomes a card.
- **Drawer**: right-side on desktop, full screen on mobile; tabs Overview (status, dates, CV and PDFs, salary, contacts, committed skills) / Notes (note plus timestamped log) / Activity (status history timeline, Fresha-style).
- Archive replaces delete. Permanent delete only inside the archived section, confirmed.
- Reuse the desk tokens (indigo `--tint`, state colours, `--r-card`, Wix Madefor). No new palette, no emoji, SVG icons from the existing `ICONS`.
- States: loading, error, first-run (points at Jobs to start one), no-results-for-filters (with "clear filters"), empty column.

## Data model (applications.yml, all optional, old entries load unchanged)
`archived` (bool), `archivedAt`, `history[{status, at}]`, `log[{at, text}]` (200 x 1000 chars), `contacts[{name, role, email, link}]` (20), `salary{min, max, currency, text}`, `note` (2000 as before). New status `ghosted`.
