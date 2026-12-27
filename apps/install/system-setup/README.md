# system-setup

The install's configuration step on top of `recsetup`: read the new system, ask for the
keyboard layout, time zone, language, formats (dates, numbers and currency), hostname, root
password and a user, show the exact commands recsetup would run, apply them after a yes, and record the step in the install
state file. You type `system-setup` in the live terminal after the base step, as an alternative to the manual commands; both distros' live ISOs
ship it.

The keyboard comes first and is loaded on the live console (`loadkeys`) as soon as it is
chosen (or tried), so the passwords typed after it come out the same on the installed system.
Passwords are typed twice, shown as dots, and go to `recsetup apply --passwords-stdin`
on its standard input: never into a command line, a file or the install state.

## Layout

- `src/domain/setup.ts`: the session (the system, the answers, the plan, the apply), the
  questions in order, how far each has got for the rail, and narrowing a list.
- `src/domain/recsetup.ts`: recsetup's JSON documents as far as the app reads them,
  written by hand from its Rust types (`tools/recstrap/src/bin/recsetup`) until
  `cargo xtask gen` writes them.
- `src/app/runner.ts`: the command lines, reading the documents, the target from
  `--target` or the disk step, and recording the setup step.
- `src/domain/keyboard.ts`: the families of layouts and their letter rows;
  `src/domain/locale.ts`: a locale's formats, and
  the ones to suggest for a country.
- `src/domain/zones.ts`: a zone's clock now, the letters a search matched, and the world
  map; `src/app/zones.ts` reads where each zone is from the tz database's own tables
  (the target's, else the live system's).
- `src/domain/land.ts`: where there is land, a bitmap written by `scripts/land-mask.ts`
  from Natural Earth's 1:110m land polygons (public domain).
- `src/presentation/use-setup.ts`: the question being asked and the runs;
  `pages.tsx`: one component per kind of page; `cards.tsx`: the machine card, the cards
  beside the questions and the command sheet; `setup-screen.tsx`: keys, the step path
  and the frame.

## Pages

Every page opens with a heading (a step's number beside it on the questions) and ends
with one bar to press or one quiet line, on the same row (`AppShell`'s action).

- **Overview, Review and Done** are one card: the machine, seven lines (keyboard, time
  zone, language, formats, hostname, root password, user), empty at the start, filled as each is
  answered, and with its bar in the accent once all seven are. On the review page a number
  before each line is the key that jumps to that question (`1` to `7`), and `space` turns
  the page to the commands recsetup would run, each inside the new system, and back. A
  yes-or-no goes above the card; a stopped apply shows the commands with the failed one
  raised, what it printed and recsetup's fix.
- **Every question is two columns of one height**: the list or the field at the left, a
  card at the right (`src/presentation/cards.tsx`, drawn cell by cell). With too little
  width the card goes under a field or, beside a list, is left out.
  - Keyboard: the family of the selected layout, its letter rows with the keys that
    differ from QWERTY marked (a layout that differs in more than five shows none), and a
    line to try the layout on: `Tab` loads the layout on this console and moves typing to
    that line, and back. The family comes from where the map's file lies under the target's
    keymaps (`usr/share/kbd/keymaps/.../qwertz/de.map.gz`), else the live system's
    (`src/app/keymaps.ts`); a family not known here shows no keys.
  - Time zone: the zone's clock beside each name, and a card with the city, its distance
    from UTC, the zone on a dotted map and its clock now. The map needs braille
    characters, which a terminal emulator has and the bare Linux console's font may not.
  - Language: its name in its own words. English is the default.
  - Formats: how the locale writes today's date, a time (in the chosen zone) and a number,
    from `Intl` (`src/domain/locale.ts`). The list starts at the country of the time zone
    (`formatsFor`): Amsterdam suggests `nl_NL.UTF-8`, also with an English system.
  - Hostname: the login line, a prompt and the network name with the typed name in them.
    A refusal marks the offending character in the field and shows recsetup's message and
    fix under it. recsetup says which character: the app asks it whether the name would do
    with each character replaced by a letter, and marks the one whose replacement does.
  - Root password and the user's: both entries, a line that fills with the length, and
    what each choice means. A password under 8 characters is weak: after the second entry
    the page says so and asks once more. `Enter` keeps it, `Backspace` types another.
  - User: the account as it will exist. On a system with a desktop, two yes-or-no
    questions follow on the same page, each with no as the default: whether the user is
    logged in at every boot without asking (only when a user is created; recsetup's
    `--autologin`), then "Offer a guest session?" (also when no user is created;
    recsetup's `--guest`, which writes `guest = on` into `/etc/reclogin.conf`). The guest
    card says what a guest may not do. A system without a desktop asks neither.

The last page says the installation is not finished and names the next step, `boot-setup`,
which installs the boot loader and entries. Under it is the same boot command to type by
hand, filled in from the disk step's record (`bootArgs`); without a disk record its devices
are placeholders (`ROOT_A_PARTITION`, `ROOT_B_PARTITION`, `ROOT_PARTITION`), so a copied
line fails instead of writing to an example disk.

Running the app again after an interrupted apply sends the new answers: recsetup replaces
the unfinished request (identical steps are skipped, changed ones run, passwords are
always set again), and refuses with an undo command for each thing the earlier attempt did
that the new answers leave behind (autologin, the guest session, a root password, a user).

recsetup owns every rule: a typed hostname or user name is checked by planning it, and
the app shows recsetup's message and fix. This app owns the order of the questions and
shows every command before it runs.

On the release medium recsetup's first step fetches the release's package parts (a download of
some GiB, `recupdate fetch-parts`). A failed fetch shows recsetup's output: the parts still
missing with their sizes and the way forward. Without a network, start the app with
`--parts-from DIR` (a folder holding `release.json`, `release.json.sig` and the
`parts-*.tar.zst` files) and the step reads them from there.

After an interrupted apply, recsetup weighs the new answers against the earlier attempt
kept in the target. Its `plan` reports a refusal as the plan's `progress` (the review page
shows it as "recsetup will refuse to apply this"); `--keep-earlier` and `--restart` are
passed on to recsetup.

Run it with `cargo xtask tui system-setup`; `--help` lists flags and keys. Headless runs
use `fixtures/recsetup` and `fixtures/loadkeys`, stand-ins that print the tool's JSON and
touch nothing; their header comments list the failures they can play.
