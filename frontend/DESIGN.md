# Medzivo: how it looks, and why

One page of rules. The values are in `packages/theme/tokens.css`; the pieces are in
`apps/web/src/components/ui`. If a screen needs something this page does not have, change the shared
piece, not the screen.

## Who it is for

A receptionist with a patient at the desk, a nurse taking vitals, a doctor writing while the patient
talks, a technician entering results. They use it all day, on an ordinary clinic computer, and they are
usually in a hurry. The product should feel like a well-kept paper record: white page, dark ink, fine
rules, and colour only where something needs a person.

## What it never does

- Gradients, glass, blur, glow. (The logo keeps its own.)
- Capitals for emphasis, or spaced-out letters.
- An icon beside a heading, in a circle, or on every button of a row.
- A box inside a box. A box round plain text or round a single field.
- A shadow on anything that does not float.
- A page that slides or fades in.
- A greeting, a slogan, or a sentence that explains what the title already said.
- A big number in a card with an icon, repeated.
- Colour as decoration. If everything is tinted, nothing stands out.
- An em dash or an exclamation mark in the interface's words.

## Type

IBM Plex Sans, three weights: 400 to read, 500 for labels, buttons and the chosen item, 600 for
headings. Nothing heavier. Figures are tabular everywhere, so record numbers, codes and amounts use the
same face as the text; `font-mono` is only for something typed into another computer (a key, a path, a
host name, a file name).

| Class | Size | For |
| --- | --- | --- |
| `text-2xs` | 11 | a count in a tab, a tick on an axis |
| `text-xs` | 12 | table headings, hints, times, detail labels |
| `text-sm` | 13 | the working size: tables, controls, menus, field labels |
| `text-base` | 14 | what somebody reads or writes: notes, fields, dialogs; a card's heading at 600 |
| `text-md` | 16 | the heading of a section or a dialog, 600 |
| `text-lg` | 18 | a figure, the name on a patient's record |
| `text-xl` | 22 | the title of a screen, 600 |
| `text-2xl` to `text-4xl` | 28 to 48 | the public website only |

No `text-[13px]`, no `tracking-*`, no `uppercase`, no `font-bold`. The size carries its own line
height; add `leading-*` only for a reason you can name.

## Colour

- **Ink** (`ink`, `graphite-800`): text. `graphite-600` for secondary text, `graphite-500` for hints
  and labels. `graphite-400` is too pale to read: icons only.
- **Ink blue** (`pen`): the one accent. It means "you may act on this" or "this is chosen": the primary
  button, a link, the current item. Never a background for information.
- **Green** (`mark`) done, **amber** (`flag`) waiting for somebody, **red** (`strike`) wrong, dangerous
  or gone. In a clinic these must be believed, so they are used for nothing else. The normal state of a
  thing (active, booked) has no colour, or a grey dot.
- **Page** white (`paper`), **frame** grey (`frame`: sidebar, tab strip, table heading). `inset` grey
  is only for what cannot be changed.
- **Rules**: `rule` between parts, `rule-subtle` between rows, `rule-strong` round a
  button, `field` round a box one types in.

A meaning is never colour alone: the word is always there.

## Space and size

- 4px steps. Between a label and its field 6, between fields 16, between parts of a page 24 to 32.
- Corners: 3 a tick box, 5 a control, 6 a table or panel, 8 a dialog. Nothing is a pill, except a
  person's initials and a count.
- Controls: `sm` 32px on a page (header actions, filters), `md` 36px in a form or dialog, `lg` 44px on
  the website. On a touch screen everything is at least 40px high and text in fields is 16px.
- Forms and reading: at most `max-w-4xl` wide, aligned with the title. Tables use the whole width.
- A field is as wide as its answer: a date or a number does not stretch across the page.

## The pieces

- **PageHeader**: title, one useful line under it (a count, who and when), actions at the end; `picture` for
  a patient's photo. `parent` gives a record's page its way back to the list. A list page has none; the
  sidebar says where it is. The title is as high as a button, so it stands in one place on every page.
- **Section**: a titled part of a page, no box, separated by a rule. This is the default.
- **Card**: only for one object: a table with its heading, a list worked through, a side panel.
- **FormSection**: what the group is on the left, its fields on the right, a rule between groups.
- **Button**: one `primary` on a screen. Others `secondary`; quiet ones `ghost`; `danger` only for
  something that destroys, `dangerGhost` in a row. The main button of a list has a plus; other buttons are words, except where only an icon fits.
  A dialog's blue button says its title again when it makes something new ("Add a doctor"), and "Save changes"
  when it changes something. Where one goes on writing (a consultation, a template, a letter pad) it is "Save". The way out
  stands left of what goes on, also in "Keep editing" and "Discard".
- **Status**: `StatusDot` (a dot and the word) in tables and lists, for what is not as usual; `UsualState`, the
  word in plain grey, for what is ("Active", "In use"); `Badge` for the one state beside a title. Several
  badges in a row is a sign that some of them are plain text.
- **DetailItem** in a grid for a record's facts, **DetailRow** in a narrow column.
- **Notice**: something the reader must know before going on. Not for help text: that is a hint.
- **StatusMessage / EmptyState / ErrorState**: words, and the one thing to do next. No picture. What does not
  exist offers no "Try again"; the page's way back stays over it.
- **Icons**: `Icon` only (Lucide, outline, 1.5px line, 16px beside text). Never import from
  `lucide-react` in a screen. One icon has one meaning. The names say what we mean by a drawing; one that
  nothing uses any more is taken out of `ui/Icon.tsx`.
- **Clear filters** (`ClearFilters` in the `GridToolbar`): one button for the toolbar's choices, the columns'
  filters and what is typed over the columns.
- **Menus**: a page's own menu (`ActionMenu`) is words only. In a table's menus every entry has an icon.
- **Dialogs and drawers**: Escape, the X and a click outside ask before typed text is lost; Cancel does not.
  Reversible switches (deactivate, detach, make default) use a neutral confirmation, `destructive={false}`;
  red is for what cannot be undone.
- **Signing and verifying** always ask first, in the same small neutral dialog: it names the patient and says
  what becomes final.
- **FormActions**: the bar with Save at the foot of every page one types into. Its `state` says in words
  whether the work is saved, and Save is off while there is nothing to save; Ctrl+S presses Save, and takes
  with it what is still being typed. The page's head
  keeps what concerns the record as a whole.
- **ConflictNotice**: somebody else saved the same record first. The same words everywhere.
- **Messages** (`useToast`): news that needs no answer. They stand above the buttons at the foot of the window,
  which carry `data-action-bar` (FormActions, Dialog and Drawer do). What somebody has to act on is a Notice.
- **When a dialog closes** the keyboard goes back to what opened it, or stays on the page when that is gone.
  `ui/overlay.ts` does it; a screen need not.
- **FormSkeleton** while a form loads: the lines of FormSection, so nothing moves when it arrives.
- **NativeSelect**: the device's own list, for patients and visitors on a phone. Staff screens use `Select`.
- **Disclosure**: something few people need, folded away under a line that says what it is.
- **Table, Th, Td** (`ui/Table`): a short table on a page or in a dialog. Searched, sorted or paged lists use
  the grid.
- **PhoneLink**: a phone number somebody may want to call. Pressed on a phone, it calls.
- **DateField, TimeField**: never the browser's own date or time box; it follows the browser's language.
- **Tables**: names lead; numbers align to the end under their own heading; an empty cell is empty. The
  columns shown at first fit a 1440px screen without scrolling; the rest are in the column chooser. What
  is as usual stands in a status column in plain grey, so the dots lead to the rest. An entry of the row menu
  that makes no sense on a row is left out there (`hidden`). Under a finger the row's "More" button is always in sight, unless the menu only opens
  the row, as a tap does. An export and a printed list say the words of the
  screen, never a code (`exportText`).

## Words

Short, plain, sentence case. A button says what it does ("Save patient", "Sign note"). An error says what
happened and what to do. A hint is there only when somebody would otherwise get it wrong. Clinic words, not
computer words: "record", "visit", "test", never "entity", "resource", "payload".

One word for one thing: people, doctors, branches and patients are **Active** or **Inactive**, and the actions
are **Deactivate** and **Activate**. A lab result and a document are **verified**. **Type**, not Kind. A follow-up
is **marked as done**. **Close** only ever closes a window.

## Movement

Only things that arrive over the page move: a menu, a dialog, a message, 0.12 to 0.16 seconds. Anything
loading shows flat grey shapes where the content will be.

## Access

Text at least 4.5:1, controls' outlines and icons at least 3:1. The keyboard reaches everything and the
focus ring is always visible. Every icon-only button has a name. Nothing depends on hovering. Every field has its
name over it or in its column's heading; the pale words inside a field are never its only name.

## Printed papers

Prescriptions, letter pads, reports and lab results have their own fonts and layout
(`features/letterPads`, `features/printing`, `packages/data-export`). They belong to the doctor, not to
this page: do not restyle them.
