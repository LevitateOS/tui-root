import { accessSync, constants, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { statePath } from "@levitate/install-state";
import {
	atEnd,
	errorMessage,
	runDir,
	startCommand,
	type CommandResult,
	type RunningCommand,
} from "@levitate/tui-kit";

/** The typed passphrase on its way to recpart: `--passphrase-file` is the only way to pass
 * one without a terminal. The file exists only while a command that reads it runs
 * (`startRecpart`); drawing, going back or quitting never makes it. */

let path: string | null = null;

/** Where the file is while it exists, for the commands that name it: beside the install
 * state file (tmpfs on the live system), or in this run's own temporary directory where
 * that can't be written. Makes no file. */
export function passphrasePath(): string {
	if (path) return path;
	let dir = dirname(statePath());
	try {
		mkdirSync(dir, { recursive: true });
		accessSync(dir, constants.W_OK);
	} catch {
		dir = runDir("disk-plan");
	}
	return (path = join(dir, "passphrase"));
}

/** Deletes the file; also at the start, for what a killed run left there. */
export function removePassphraseFile(): void {
	try {
		rmSync(passphrasePath(), { force: true });
	} catch {
		// Not ours to delete; writing it, when it comes to that, says why.
	}
}

/** What the file holds now, and how many running commands read it. */
let held: string | null = null;
let readers = 0;
let removedAtEnd = false;

function hold(passphrase: string): void {
	if (!removedAtEnd) {
		atEnd(() => {
			if (held !== null) removePassphraseFile();
		});
		removedAtEnd = true;
	}
	if (held !== passphrase) {
		removePassphraseFile();
		writeFileSync(passphrasePath(), passphrase, { mode: 0o600, flag: "wx" });
		held = passphrase;
	}
	readers += 1;
}

function release(): void {
	readers -= 1;
	if (readers > 0) return;
	held = null;
	removePassphraseFile();
}

/** Starts a recpart command; with a passphrase (null: none), its file is there until the
 * command has ended, well or badly, and gone before the result is handed on. */
export function startRecpart(argv: readonly string[], passphrase: string | null): RunningCommand {
	if (passphrase === null) return startCommand(argv);
	try {
		hold(passphrase);
	} catch (error) {
		const stderr = `the passphrase can't be handed to recpart: ${errorMessage(error)}`;
		const result: CommandResult = { argv, exitCode: null, stdout: "", stderr, durationMs: 0 };
		return { result: Promise.resolve(result), kill: () => {} };
	}
	const running = startCommand(argv);
	return { ...running, result: running.result.finally(release) };
}
