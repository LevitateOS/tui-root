import { mkdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runCommand, runDir, type CommandResult } from "@levitate/tui-kit";
import {
	CONFIRM_TOKEN,
	DISK_LIST_SCHEMA_VERSION,
	readRecpartOutput,
	type DiskInventory,
	type DiskListResult,
	type InstallMode,
	type ManualLayout,
} from "../generated/recpart";
import type { Run } from "../flow";

export const LIST_DISKS = ["recpart", "list-disks", "--json"] as const;

/** `recpart list-disks`, with `--all` when the user asked for every disk (loops too). */
export function listDisksCommand(all: boolean): string[] {
	return [...LIST_DISKS, ...(all ? ["--all"] : [])];
}

export function inspectCommand(disk: string): string[] {
	return ["recpart", "inspect", "--disk", disk, "--json"];
}

/** recpart's encryption arguments: `--encrypt` with the passphrase file
 * holding the typed passphrase. The passphrase never appears on a command
 * line; the file is the only way to pass one without a terminal. */
export type EncryptArgs = {
	encrypt: boolean;
	/** The passphrase, written to the passphrase file before the run. */
	passphrase: string | null;
};

/** Where the typed passphrase waits for recpart (tmpfs on the live system,
 * removed after apply). */
export const PASSPHRASE_FILE = "/run/install/passphrase";

/** The passphrase written for recpart's `--passphrase-file`, so a re-render
 * does not write it again (writing is a render-time side effect here, as the
 * layout and plan documents are). The file stays until `removePassphraseFile`
 * after apply, so every plan and dry run of the session reads it.
 *
 * On the live system this is `/run/install/passphrase` (tmpfs, 0600, made
 * with `O_EXCL`). Where it cannot be made (a story run as a user without a
 * writable /run), it falls back to this run's own temporary directory, with
 * the same mode and removal. */
let writtenPath: string | null = null;
let writtenFor: string | null = null;

/** Make sure the passphrase file holds `passphrase` (0600); null when there
 * is none. */
export function ensurePassphraseFile(passphrase: string | null): string | null {
	if (passphrase === null) return null;
	if (writtenFor === passphrase && writtenPath) return writtenPath;
	removePassphraseFile();
	const dirs = [dirname(PASSPHRASE_FILE), runDir("disk-plan")];
	for (const dir of dirs) {
		try {
			mkdirSync(dir, { recursive: true });
			const path = join(dir, "passphrase");
			writeFileSync(path, passphrase, { mode: 0o600, flag: "wx" });
			writtenPath = path;
			writtenFor = passphrase;
			return path;
		} catch {
			continue;
		}
	}
	throw new Error("the passphrase cannot be kept for recpart: no writable directory");
}

/** Remove the passphrase file after apply, success or failure. */
export function removePassphraseFile(): void {
	writtenFor = null;
	if (writtenPath) {
		try {
			unlinkSync(writtenPath);
		} catch {
			// Already gone.
		}
		writtenPath = null;
	}
}

/** `layout` is an explicit layout's file (see `writeLayout`); without one, the mode's template. */
export function planCommand(
	disk: string,
	mode: InstallMode,
	layout: string | null,
	encrypt: EncryptArgs,
	rootMb: number | null = null,
): string[] {
	const file =
		encrypt.encrypt && encrypt.passphrase !== null
			? ensurePassphraseFile(encrypt.passphrase)
			: null;
	return [
		"recpart",
		"plan",
		"--disk",
		disk,
		"--mode",
		mode,
		...layoutArgs(layout),
		...rootArgs(rootMb),
		...(encrypt.encrypt ? ["--encrypt"] : []),
		...(file ? ["--passphrase-file", file] : []),
		"--json",
	];
}

/** `expected` is the plan the user reviewed (see `writeDocument`): recpart refuses (E023)
 * when the disk no longer gives that exact plan, so apply touches only the disk and
 * partitions that were shown. */
export function applyCommand(
	disk: string,
	mode: InstallMode,
	layout: string | null,
	expected: string | null,
	dryRun: boolean,
	encrypt: EncryptArgs,
	rootMb: number | null = null,
): string[] {
	const file =
		encrypt.encrypt && encrypt.passphrase !== null
			? ensurePassphraseFile(encrypt.passphrase)
			: null;
	return [
		"recpart",
		"apply",
		"--disk",
		disk,
		"--mode",
		mode,
		...layoutArgs(layout),
		...rootArgs(rootMb),
		...(expected ? ["--expect", expected] : []),
		...(encrypt.encrypt ? ["--encrypt"] : []),
		...(file ? ["--passphrase-file", file] : []),
		"--json",
		...(dryRun ? ["--dry-run"] : ["--confirm", CONFIRM_TOKEN]),
	];
}

/** The size of each A/B root, when the person chose one: both slots, as root B is a copy of root A.
 * Without it recpart takes its default for the disk. */
function rootArgs(rootMb: number | null): string[] {
	return rootMb === null
		? []
		: ["--root-a-size-mb", String(rootMb), "--root-b-size-mb", String(rootMb)];
}

function layoutArgs(layout: string | null): string[] {
	return layout ? ["--layout", layout] : [];
}

/** Writes `layout` where recpart can read it (this run's directory, removed when it
 * ends). The name is the content's hash, so a changed
 * layout is a changed command and the plan runs again. */
export function writeLayout(layout: ManualLayout): string {
	return writeDocument("layout", layout);
}

/** Writes `value` as JSON to this run's temporary directory (removed when it ends), named by
 * its content, and returns the path: an explicit layout, or the plan apply must match. */
export function writeDocument(kind: "layout" | "plan", value: unknown): string {
	const text = `${JSON.stringify(value, null, "\t")}\n`;
	const path = join(runDir("disk-plan"), `${kind}-${Bun.hash(text).toString(16)}.json`);
	writeFileSync(path, text);
	return path;
}

/** A finished recpart run as the flow's `Run`: its document, or what went wrong. */
export function toRun<T extends { schema_version: number }>(
	result: CommandResult,
	schemaVersion: number,
): Run<T> {
	const output = readRecpartOutput<T>(result, schemaVersion);
	if (output.kind === "ok") {
		return { kind: "ok", argv: result.argv, value: output.value };
	}
	return {
		kind: "failed",
		argv: result.argv,
		exitCode: result.exitCode,
		output:
			output.kind === "unreadable"
				? `${output.reason}\n${(result.stderr || result.stdout).trim()}`
				: (result.stderr || result.stdout).trim(),
		error: output.kind === "error" ? output.error : null,
	};
}

/** Canonical device path (resolves /dev/disk/by-id/... links); the input if unresolvable. */
export function resolveDiskPath(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

/** The install-target candidates, as `recpart list-disks` reports them (`all`: loops too). */
export async function listDisks(all: boolean): Promise<DiskInventory[]> {
	const run = toRun<DiskListResult>(
		await runCommand(listDisksCommand(all)),
		DISK_LIST_SCHEMA_VERSION,
	);
	if (run.kind !== "ok") {
		throw new Error(
			run.kind === "failed" && run.error
				? `${run.error.observed} (${run.error.remediation})`
				: "recpart list-disks failed",
		);
	}
	return run.value.disks;
}
