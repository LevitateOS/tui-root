/**
 * recsetup's and recab's JSON documents, as far as this app reads them: `recsetup
 * inspect`, `plan` and `apply` with `--json`, `recab verify-installation --json`, and the
 * error a failed run prints on stderr. Written by hand from the Rust types
 * (tools/recstrap/src/bin/recsetup: target.rs, plan.rs, apply.rs; recpart's slot.rs;
 * recab's installation.rs). Every document carries `schema_version`, and one of another
 * version is not read.
 */

/** The version of recsetup's `inspect`, `apply` and error documents. */
export const SETUP_SCHEMA_VERSION = 1 as const;
/** The version of recsetup's `plan` documents (2: `boot_check` and `progress`). */
export const PLAN_SCHEMA_VERSION = 2 as const;
/** The version of `recab verify-installation --json`. */
export const VERIFY_SCHEMA_VERSION = 2 as const;

export type ErrorPayload = {
	schema_version: number;
	/** `E0NN` (recsetup), or recab's exit status. */
	code: string | number;
	message: string;
	/** What to do about it, when the message alone does not say. */
	remediation?: string;
};

export type ServiceChoice = {
	name: string;
	/** The runlevels (OpenRC) or `.wants` targets (systemd) that already start it. */
	enabled_in: string[];
};

export type Inspect = {
	schema_version: number;
	target: { root: string; os_name: string };
	choices: { services: ServiceChoice[] };
};

/** One root as blkid and sysfs see it (recpart's `PartitionFacts`). */
export type PartitionFacts = {
	device: string;
	partuuid: string | null;
	disk: string | null;
	size_bytes: number | null;
	gpt_type: string | null;
	filesystem: string | null;
	label: string | null;
	/** False when blkid could not read it: type, filesystem and label are unknown. */
	probed: boolean;
};

/** The boot step's devices and the root B check (recsetup's `BootCheck`). */
export type BootCheck = {
	/** Root A then root B (A/B), or the one root (mutable). */
	roots: PartitionFacts[];
	problems: string[];
	candidates: PartitionFacts[];
	passed: boolean;
	/** `--slot-b-erase` overrides a refused root B. */
	erase: boolean;
};

export type PlanStep = {
	index: number;
	section: string;
	description: string;
	/** The shell command this step is. */
	command: string;
};

export type Plan = {
	schema_version: number;
	steps: PlanStep[];
	warnings: string[];
	notes: string[];
	boot_check?: BootCheck;
	/** What apply would refuse about this request against an earlier, unfinished one
	 * (an unfinished configuration, what it left): the refusal and its fix. */
	progress?: ErrorPayload;
};

export type StepRecord = PlanStep & {
	status: "planned" | "done" | "failed" | "not_run";
	exit_status?: number;
	stdout?: string;
	stderr?: string;
};

export type ApplyResult = {
	schema_version: number;
	dry_run: boolean;
	steps: StepRecord[];
	warnings: string[];
	/** The failure that stopped apply; null when every step ran. */
	error: ErrorPayload | null;
};

export type Verified = {
	schema_version: number;
	complete: boolean;
	slots: string[];
};

/** A document printed on stdout; null when it isn't one of `version`. */
export function readDocument<T extends { schema_version: number }>(
	stdout: string,
	version: number,
): T | null {
	try {
		const value = JSON.parse(stdout) as Partial<T> | null;
		return value?.schema_version === version ? (value as T) : null;
	} catch {
		return null;
	}
}

/** A failed run's error: the last JSON object on stderr (a step's own messages can come
 * before it); null when there is none. */
export function readErrorPayload(stderr: string): ErrorPayload | null {
	const trimmed = stderr.trim();
	const start = trimmed.lastIndexOf("\n{");
	const text = start >= 0 ? trimmed.slice(start + 1) : trimmed.startsWith("{") ? trimmed : "";
	try {
		const value = JSON.parse(text) as Partial<ErrorPayload> | null;
		return value && typeof value.message === "string" ? (value as ErrorPayload) : null;
	} catch {
		return null;
	}
}
