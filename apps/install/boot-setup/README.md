# boot-setup

The install's boot step on top of `recsetup` and `recab`: take the boot devices from the
disk step's record, let recsetup check them (on A/B, the root B check: root B must be the
empty partition recpart made, on root A's disk, of root A's size), choose the services
that start at boot, review the exact command, run it, check the result with
`recab verify-installation` (A/B), and record the step in the install state file. You
type `boot-setup` in the live terminal after `system-setup`, as an alternative to the
guide's Boot commands; both distros' live ISOs ship it.

## Layout

- `src/domain/boot.ts`: the devices, the session, the request's flags (with the serial
  console option read from the live system's kernel command line), the command as you
  would type it, and how far each page has got for the rail.
- `src/domain/recsetup.ts`: the parts of recsetup's and recab's JSON documents this app
  reads.
- `src/app/runner.ts`: the command lines, reading the documents, the devices from the
  flags or the disk step, and recording the boot step.
- `src/presentation/use-boot.ts`: runs the tools; `pages.tsx`: one component per page;
  `boot-screen.tsx`: keys, the step rail and the frame.

## Pages

- Devices: the devices and where they come from (the disk step's record or the flags),
  recsetup's check of them per root, and any earlier steps the install state file does
  not record. A refusal is recsetup's own text: for root B it names what the partition
  holds, the partition that would do, and the `--slot-b-erase PARTUUID` override; for an
  unfinished configuration it lists the steps that did not run and names
  `--boot-unfinished`.
- Services: the system's services; space adds one to start at boot.
- Review: the exact command, what it writes, and on A/B that root B is overwritten with a
  copy of root A.
- Run: recsetup's steps as they finish, then recab's check. On a failure it shows the
  step and recsetup's error; Run again sends the same request, which recsetup resumes.
- Done: where the step was recorded, the unmount commands and `reboot`.

recsetup owns the checks and the boot setup; this app owns the flow and shows every
command it ran. `boot-setup --print-command` prints the filled-in command to type
yourself.

Run it with `cargo xtask tui boot-setup`; `--help` lists flags and the install state
file's path. Headless runs use `fixtures/recsetup` and `fixtures/recab`, stand-ins that
print the tools' JSON and touch nothing; their header comments list the failures they can
play (`RECSETUP_FIXTURE`, `RECAB_FIXTURE`).
