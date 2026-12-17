# disk-plan

Interactive disk planning on top of `recpart`: choose a disk and mode, review the plan
and the exact commands, pass the preflight, type the confirmation token, apply, and get
the handoff. You type `disk-plan` in the live terminal; it is an alternative to the manual commands, and the installation is not finished after it: the last page says the system is not installed yet and names the next step, `base-system`. The chosen item on a page is bold bright text; the others are dimmer.

## Layout

- `src/flow.ts`: the pages (title, phase, gate), where Next and Back lead, including the
  branch after the apply, and how the rail marks each step.
- `src/app/plan-runner.ts`: the recpart command lines and reading recpart's documents
  (with the generated `readRecpartOutput`).
- `src/app/passphrase-file.ts`: the typed passphrase's file, there only while a recpart
  command that reads it runs, and what starts such a command.
- `src/presentation/use-recpart.ts`: runs recpart for a page; `pages.tsx`: one component
  per page, each opening with the kit's `Heading` (the step's number, or a tick or warning
  where the page says how it ended); `pictures.tsx`: the parts the kit does not carry (the
  overview's line, the disks to choose from, the slot cards, the layout's needs, the labels
  under a bar) and the functions that turn recpart's documents into `DiskBar` parts;
  `partition-editor.tsx`: the Partitions page; `disk-plan-screen.tsx`: state, keys, the
  step path, the step line, the action row and the frame. A page taller than its pane
  scrolls with space/b.
- `src/generated/recpart.ts`: written by `cargo xtask gen` from recpart's Rust types.

recpart owns partitioning, its safety checks and its JSON; this app owns the flow and
shows every command it ran.

Run it with `cargo xtask tui disk-plan`; `bun src/main.tsx --help` lists flags and keys. Headless runs (`cargo xtask inspect`,
`cargo xtask check tui`) use `fixtures/recpart`, a stand-in that answers from recorded
documents for a fake disk and never touches a device.

## Pages

Each page is laid out as its mock-up in `docs/tui-design` (`check.py app:disk-plan`):

- Overview: the line where writing starts (choose and review are safe, apply writes).
- Disk: each disk as a bar as long as its share of the largest disk, its name and size,
  one line about it; the chosen one has the accent edge. Loop devices are not listed
  (`recpart list-disks` leaves them out). The disk that holds the installer medium is
  listed dimmed with "installer medium (in use, cannot be the target)" and the page does
  not move on while it is chosen. `disk-plan --all` lists every disk (`list-disks --all`)
  and lets the medium be chosen; `recpart apply` still refuses a disk in use.
- System: A/B and Mutable as the roots each leaves, one sentence each (two roots, or one root with no A/B; recab is in the base of both but runs its A/B parts only on A/B).
- Disk use: the disk now, then each answer as the disk it leaves (erasing: the template's
  plan; keeping: what is there, with the free space).
  Erasing in A/B mode has one field, the size of each root (both slots, in GiB): it shows
  recpart's default (`SIZE_POLICY`, shrunk to fit a small disk) and what is left for `/var`
  as it is typed, and says what fits when it does not; Enter goes on with the default. The
  typed size reaches recpart as `--root-a-size-mb`/`--root-b-size-mb`.
- Partitions: the bar with the selected stretch marked, the table with the selected row as
  a bar, what the layout still needs beside it; the row's actions are the footer's keys.
- Plan and Confirm: the disk now over the disk after; Plan then lists only what changes.
- Commands, Apply: the run sheet; while recpart writes, the progress bar is empty, because
  recpart reports the commands only when it ends.
- Checks: recpart's one verdict and what its dry run says (commands listed, disk checks).
- Confirm: one sentence of what it costs and the word typed a cell a letter.
- Done: the bar of the disk it made with where each part is mounted. After an encrypted
  install it also shows the recovery key, once: it is kept in memory only (never written to
  disk or a log), is not shown again and cannot be recovered later. While it is unconfirmed,
  every way out asks first: `q`, Esc and Ctrl-C, and the step keys (`j`/`k`, Enter) that leave
  the page. The question replaces the key; `y` says it was written down and goes on (or
  quits, if quitting was asked), `n` (Esc, Ctrl-C) shows the key again. Quitting from any
  other page after the apply asks the same, then shows the key. A plain install is unchanged.
