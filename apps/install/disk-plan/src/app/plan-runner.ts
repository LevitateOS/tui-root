import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
import { passphrasePath } from "./passphrase-file";

export const LIST_DISKS = ["recpart", "list-disks", "--json"] as const;

/** `recpart list-disks`, with `--all` when the user asked for every disk (loops too). */
export function listDisksCommand(all: boolean): string[] {
	return [...LIST_DISKS, ...(all ? ["--all"] : [])];
}

export function inspectCommand(disk: string): string[] {
	return ["recpart", "inspect", "--disk", disk, "--json"];
}

/** `layout` is an explicit layout's file (see `writeLayout`); without one, the mode's template. */
export function planCommand(
	disk: string,
	mode: InstallMode,
	layout: string | null,
	encrypt: boolean,
	rootMb: number | null = null,
	inventory: string | null = null,
): string[] {
	return [
		"recpart",
		"plan",
		"--disk",
		disk,
		"--mode",
		mode,
		...layoutArgs(layout),
		...(inventory ? ["--inventory", inventory] : []),
		...rootArgs(rootMb),
		...encryptArgs(encrypt),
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
	encrypt: boolean,
	rootMb: number | null = null,
	inventory: string | null = null,
): string[] {
	return [
		"recpart",
		"apply",
		"--disk",
		disk,
		"--mode",
		mode,
		...layoutArgs(layout),
		...(dryRun && inventory ? ["--inventory", inventory] : []),
		...rootArgs(rootMb),
		...(expected ? ["--expect", expected] : []),
		...encryptArgs(encrypt),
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

/** Names the passphrase file; `startRecpart` makes it while the command runs. The passphrase
 * itself is never on a command line. */
function encryptArgs(encrypt: boolean): string[] {
	return encrypt ? ["--encrypt", "--passphrase-file", passphrasePath()] : [];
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
export function writeDocument(kind: "layout" | "plan" | "inventory", value: unknown): string {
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
