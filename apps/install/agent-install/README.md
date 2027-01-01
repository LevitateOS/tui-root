# agent-install

Your own AI agent, on another computer, installs this one. You type `agent-install` in the
live terminal: it is then both an MCP server on the network and the screen that shows what
the agent reads and runs. We call no AI model ourselves.

## Screen

- Before an agent has connected: the sentence to give your agent, the address, and the
  lines for Claude Code and Codex. Without a network it says how to get one.
- Then: how far the computer is from its reboot, what runs now, a sentence to say next,
  and the guide pages read and commands run, newest first. `j`/`k` selects, `Enter` opens
  one with its reason and output, `u` shows the address again.
- Passwords (the account's, root's, the disk passphrase) are typed here, never by the
  agent; the disk's recovery key is shown here only.
- `q` leaves and closes the server. While a command runs it asks twice, and stops it;
  while the disk is partitioned, the system configured or the boot loader installed, it
  refuses.

## The server

Streamable HTTP on port 7700 (`--port`), MCP 2026-07-28, 2025-11-25 and 2025-06-18.
Whoever has the address has root here, so the path holds a random token, browsers
(requests with an `Origin`) are refused, and wrong paths are slowed after twenty a minute.
The traffic is not encrypted: use it on a network you trust.

Tools: `status`, `read_guide`, `choices`, `partition`, `copy_system`, `configure`,
`install_boot`, `run_command`, `run_status`, `reboot`. A change answers when it is done or
after 45 seconds with a run number to follow. One change runs at a time, and a lost
connection stops nothing.

## Layout

- `src/app/http.ts`, `mcp.ts`: the server and the protocol.
- `src/app/tools.ts`: the tools, their schemas and refusals.
- `src/app/steps.ts`: each change, with the commands and records of `disk-plan`,
  `base-system`, `system-setup` and `boot-setup`, whose code it imports.
- `src/app/installer.ts`: the one run, the question for the person, the history.
- `src/presentation/`: the pages, keys and frame. `src/domain/progress.ts`: the
  percentage.

It shares the install state file with the other install apps (`INSTALL_STATE`), so you can
do a step by hand and hand over, or the other way round. Its address and history are in
`/run/install/agent-install.json` (`AGENT_INSTALL_STATE`).

Run it with `cargo xtask tui agent-install`. Headless runs use the sibling apps' stand-ins
and `fixtures/` (`recsetup`, `reboot`, `umount`); `AGENT_INSTALL_ADDRESS`,
`AGENT_INSTALL_NOW` and `AGENT_INSTALL_REPLAY` (calls made as an agent would) fix what the
stories show.
