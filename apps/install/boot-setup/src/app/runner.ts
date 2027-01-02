/** The commands the boot step runs, and the install state file it reads and writes. */
import { readFileSync } from "node:fs";
import {
	applyLogText,
	readState,
	recordStep,
	saveLog,
	statePath,
	type BootResult,
} from "@levitate/install-state";
import { errorMessage, type CommandResult } from "@levitate/tui-kit";
import {
	PLAN_SCHEMA_VERSION,
	readDocument,
	readErrorPayload,
	SETUP_SCHEMA_VERSION,
	VERIFY_SCHEMA_VERSION,
	type ApplyResult,
	type ErrorPayload,
	type Inspect,
	type Plan,
	type Verified,
} from "../domain/recsetup";
import type { Apply, Devices, Failure, Run, Saved, Target } from "../domain/boot";

export function inspectCommand(target: string): string[] {
	return ["recsetup", "inspect", "--root", target, "--json"];
}

export function planCommand(target: string, args: readonly string[]): string[] {
	return ["recsetup", "plan", "--root", target, ...args, "--json"];
}

export function applyCommand(target: string, args: readonly string[]): string[] {
	return ["recsetup", "apply", "--root", target, ...args, "--json"];
}

export function verifyCommand(target: string): string[] {
	return ["recab", "verify-installation", "--root", target, "--json"];
}

/** The live system's kernel command line; empty when it can't be read. */
export function liveCmdline(): string {
	try {
		return readFileSync(process.env.BOOT_SETUP_CMDLINE || "/proc/cmdline", "utf8");
	} catch {
		return "";
	}
}

/** What a failed run left: its error document, or what it printed. */
export function failure(
	result: CommandResult,
	note?: string,
	error: ErrorPayload | null = readErrorPayload(result.stderr),
): Failure {
	return {
		argv: result.argv,
		exitCode: result.exitCode,
		error,
		output: [note, (result.stderr || result.stdout).trim()].filter(Boolean).join("\n"),
	};
}

function toRun<T extends { schema_version: number }>(
	result: CommandResult,
	version: number,
	tool: string,
): Run<T> {
	if (result.exitCode !== 0) return { kind: "failed", failure: failure(result) };
	const value = readDocument<T>(result.stdout, version);
	return value
		? { kind: "ok", argv: result.argv, value }
		: {
				kind: "failed",
				failure: failure(
					result,
					`${tool} printed no document this app reads (another schema version?)`,
				),
			};
}

export const toInspect = (result: CommandResult): Run<Inspect> =>
	toRun<Inspect>(result, SETUP_SCHEMA_VERSION, "recsetup");
/** `recsetup plan --json`. A plan whose `progress` says apply would refuse it (an
 * unfinished configuration under this boot request) is shown as that refusal. */
export function toPlan(result: CommandResult): Run<Plan> {
	const run = toRun<Plan>(result, PLAN_SCHEMA_VERSION, "recsetup");
	if (run.kind === "ok" && run.value.progress)
		return {
			kind: "failed",
			failure: failure(
				result,
				"recsetup plan: apply would refuse this request",
				run.value.progress,
			),
		};
	return run;
}

/** `recab verify-installation --json`: a document that says the installation is incomplete
 * is a failure too. */
export function toVerify(result: CommandResult): Run<Verified> {
	const run = toRun<Verified>(result, VERIFY_SCHEMA_VERSION, "recab");
	if (run.kind === "ok" && !run.value.complete)
		return {
			kind: "failed",
			failure: failure(result, "recab verify-installation says the installation is incomplete"),
		};
	return run;
}

/** A finished `recsetup apply --json`. */
export function toApply(result: CommandResult): Apply {
	const value = readDocument<ApplyResult>(result.stdout, SETUP_SCHEMA_VERSION);
	if (result.exitCode === 0 && value && !value.error)
		return { kind: "ok", argv: result.argv, value, ms: result.durationMs };
	return {
		kind: "failed",
		result: value,
		ms: result.durationMs,
		failure: failure(
			result,
			result.exitCode === 0 ? "recsetup apply printed no result" : undefined,
			readErrorPayload(result.stderr) ?? value?.error ?? null,
		),
	};
}

/** A failed apply with its whole output kept in the app's log, which its page names. */
export function keepApplyLog(result: CommandResult, apply: Apply): Apply {
	if (apply.kind !== "failed") return apply;
	const log = saveLog(
		"boot-setup",
		applyLogText({ ...result, steps: apply.result?.steps ?? null }),
	);
	return { ...apply, failure: { ...apply.failure, log } };
}

/** The devices and target: the flags when given, else the disk step's record. `error` is
 * why there are none, or why the state file can't be read. */
export function findTarget(flags: {
	target: string;
	slotA: string;
	slotB: string;
	rootDevice: string;
}): { target: Target | null; error: string | null } {
	let state = null;
	let stateError = null;
	try {
		state = readState();
	} catch (e) {
		stateError = errorMessage(e);
	}
	const disk = state?.steps.disk?.result ?? null;
	const missing = [
		state?.steps.base ? null : "base (copy the system: base-system)",
		state?.steps.setup ? null : "setup (configure it: system-setup)",
	].filter((s): s is string => s !== null);
	let devices: Devices | null = null;
	let fromDisk = false;
	if (flags.slotA || flags.slotB || flags.rootDevice) {
		if (flags.rootDevice && (flags.slotA || flags.slotB))
			return {
				target: null,
				error: "give --slot-a and --slot-b (A/B) or --root-device (mutable), not both",
			};
		if (flags.rootDevice) devices = { mode: "mutable", rootDevice: flags.rootDevice };
		else if (flags.slotA && flags.slotB)
			devices = { mode: "ab", slotA: flags.slotA, slotB: flags.slotB };
		else return { target: null, error: "an A/B system needs both --slot-a and --slot-b" };
	} else if (disk) {
		fromDisk = true;
		if (disk.mode === "ab" && disk.slot_a && disk.slot_b)
			devices = { mode: "ab", slotA: disk.slot_a, slotB: disk.slot_b };
		else if (disk.mode === "mutable" && disk.root_device)
			devices = { mode: "mutable", rootDevice: disk.root_device };
		else
			return {
				target: null,
				error: `the disk step in ${statePath()} recorded no ${disk.mode === "ab" ? "A/B slot devices" : "root device"}`,
			};
	}
	if (!devices) {
		return {
			target: null,
			error:
				stateError ??
				`No disk step is recorded in ${statePath()}. Run disk-plan, or give the devices recpart apply reported: boot-setup --slot-a DEV --slot-b DEV (A/B) or --root-device DEV (mutable).`,
		};
	}
	const path = flags.target.trim() || disk?.target || "/mnt";
	if (state?.steps.setup && !missing.includes("setup (configure it: system-setup)")) {
		try {
			const passwd = readFileSync(`${path}/etc/passwd`, "utf8");
			const hasUser = passwd.split("\n").some((line) => {
				const parts = line.split(":");
				const uid = Number(parts[2]);
				return Number.isInteger(uid) && uid >= 1000 && uid < 65534;
			});
			if (!hasUser) {
				missing.push("setup (no regular user found in target /etc/passwd — re-run system-setup)");
			}
		} catch {
			// Target may not be mounted yet; boot-setup verifies it when run.
		}
	}
	const boot = state?.steps.boot?.result ?? null;
	const sameDevices =
		boot !== null &&
		boot.mode === devices.mode &&
		(devices.mode === "ab"
			? boot.slot_a === devices.slotA && boot.slot_b === devices.slotB
			: boot.root_device === devices.rootDevice);
	return {
		target: {
			path,
			devices,
			disk: fromDisk || (disk && disk.target === path) ? disk : null,
			missing,
			earlierServices: sameDevices ? boot.services : null,
		},
		error: stateError,
	};
}

/** Records the boot step. */
export function saveBootStep(result: BootResult): Saved {
	const path = statePath();
	try {
		recordStep("boot", result, path);
		return { kind: "ok", path };
	} catch (error) {
		return { kind: "failed", path, message: errorMessage(error) };
	}
}
