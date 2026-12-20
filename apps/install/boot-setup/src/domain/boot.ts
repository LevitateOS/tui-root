/**
 * The boot step's model: which system and devices, the services, the request recsetup
 * is sent, the runs (inspect, plan, apply, verify), and what each page and the rail read
 * from them. recsetup owns every rule (the root B check, the rules for an unfinished
 * request); this file owns the order of the pages.
 */
import type { DiskResult, LogSaved, StepProgress } from "@levitate/install-state";
import { commands, shellQuote, type InstallMode } from "@levitate/docs-content/install";
import type { ApplyResult, ErrorPayload, Inspect, Plan, Verified } from "./recsetup";

/** The boot devices: from the disk step's record, or typed as flags. */
export type Devices =
	| { mode: "ab"; slotA: string; slotB: string }
	| { mode: "mutable"; rootDevice: string };

/** Where the system is, its devices, and where they came from. */
export type Target = {
	path: string;
	devices: Devices;
	/** The disk step's result, when the devices came from it. */
	disk: DiskResult | null;
	/** Earlier steps the install state file does not record (done by hand, perhaps). */
	missing: string[];
	/** The services of a boot request sent earlier for these devices (the install state
	 * file's boot step), so a relaunched app sends the same request, which recsetup
	 * resumes; null when none was sent. */
	earlierServices: string[] | null;
};

/** The overrides passed through to recsetup. */
export type Overrides = {
	/** `--slot-b-erase PARTUUID`: erase a root B the check refuses. */
	slotBErase: string | null;
	/** `--boot-unfinished`: install the boot loader over an unfinished configuration. */
	bootUnfinished: boolean;
};

/** A run that failed: what ran, and the tool's error when it printed one. */
export type Failure = {
	argv: readonly string[];
	exitCode: number | null;
	error: ErrorPayload | null;
	/** What it printed, when there is no error document. */
	output: string;
	/** Where its whole output was kept, once a failed apply has saved it. */
	log?: LogSaved;
};

export type Run<T> =
	| { kind: "idle" }
	| { kind: "running"; argv: readonly string[] }
	| { kind: "ok"; argv: readonly string[]; value: T }
	| { kind: "failed"; failure: Failure };

/** `recsetup apply`: its result lists the steps even when one failed. */
export type Apply =
	| { kind: "idle" }
	| { kind: "running"; argv: readonly string[]; startedAt: number; step: StepProgress | null }
	| { kind: "ok"; argv: readonly string[]; value: ApplyResult; ms: number }
	| { kind: "failed"; result: ApplyResult | null; failure: Failure; ms: number };

/** Saving the step to the install state file. */
export type Saved =
	| { kind: "ok"; path: string }
	| { kind: "failed"; path: string; message: string };

export type Session = {
	target: Target | null;
	overrides: Overrides;
	/** `recsetup inspect`: the services the system has. */
	inspect: Run<Inspect>;
	/** The services the user adds to the ones already enabled. */
	services: readonly string[];
	/** `recsetup plan` of the request as it stands; `planned` is the services it was made for. */
	plan: Run<Plan>;
	planned: readonly string[];
	apply: Apply;
	/** `recab verify-installation` (A/B only). */
	verify: Run<Verified>;
	saved: Saved | null;
};

export const PAGE_IDS = ["devices", "services", "review", "run", "done"] as const;
export type PageId = (typeof PAGE_IDS)[number];
export type PageState = "done" | "running" | "failed" | "ready" | "waiting";

export const PAGES: Record<PageId, { title: string; short: string }> = {
	devices: { title: "The boot devices", short: "Devices" },
	services: { title: "Services", short: "Services" },
	review: { title: "Review", short: "Review" },
	run: { title: "Install the boot loader", short: "Run" },
	done: { title: "Done", short: "Done" },
};

/** The kernel options the boot entries get when the live system has a serial console: the
 * same two consoles as the install medium. Every install medium names ttyS0, so almost
 * every install gets them. The screen comes last, which makes it /dev/console: with the
 * serial console alone the installed system's boot messages and its emergency shell would
 * not show on the screen. */
export function serialOptions(cmdline: string): string | null {
	return /(^|\s)console=ttyS0/.test(cmdline) ? "console=ttyS0,115200n8 console=tty0" : null;
}

/** recsetup's arguments for the boot request, after `--root T` (without `--json`). */
export function requestArgs(
	devices: Devices,
	services: readonly string[],
	options: string | null,
	overrides: Overrides,
	/** The disk key recpart made (`--disk-key`), for an encrypted A/B install. */
	diskKey: string | null = null,
): string[] {
	return [
		...(devices.mode === "ab"
			? ["--boot", "ab", "--slot-a", devices.slotA, "--slot-b", devices.slotB]
			: ["--boot", "mutable", "--root-device", devices.rootDevice]),
		"--machine-id",
		...services.flatMap((name) => ["--service", name]),
		...(options ? ["--options", options] : []),
		...(overrides.slotBErase ? ["--slot-b-erase", overrides.slotBErase] : []),
		...(overrides.bootUnfinished ? ["--boot-unfinished"] : []),
		...(devices.mode === "ab" && diskKey ? ["--disk-key", diskKey] : []),
	];
}

/** The command a user types for the same request: the guide's boot command (recsetup apply,
 * then recab verify-installation on A/B). */
export function typedCommand(
	target: Target,
	services: readonly string[],
	options: string | null,
	overrides: Overrides,
	/** The disk key recpart made, as the helper path passes it (`--disk-key`). */
	diskKey: string | null = null,
): string {
	const args = requestArgs(target.devices, services, options, overrides, diskKey)
		.filter((word) => word !== "--machine-id")
		.map(shellQuote)
		.join(" ");
	return commands.boot(target.path, args);
}

/** The mode the devices are for. */
export function modeOf(target: Target): InstallMode {
	return target.devices.mode;
}

/** The services already enabled in the system. */
export function enabledServices(inspect: Run<Inspect>): string[] {
	return inspect.kind === "ok"
		? inspect.value.choices.services.filter((s) => s.enabled_in.length > 0).map((s) => s.name)
		: [];
}

/** How far each page has got, for the rail. */
export function pageState(session: Session, page: PageId): PageState {
	const { target, plan, apply, verify, saved } = session;
	switch (page) {
		case "devices":
			return !target
				? "failed"
				: plan.kind === "ok"
					? "done"
					: plan.kind === "failed"
						? "failed"
						: plan.kind === "running"
							? "running"
							: "waiting";
		case "services":
			return session.inspect.kind === "failed"
				? "failed"
				: apply.kind !== "idle"
					? "done"
					: plan.kind === "ok"
						? "ready"
						: "waiting";
		case "review":
			return apply.kind !== "idle" ? "done" : plan.kind === "ok" ? "ready" : "waiting";
		case "run":
			if (apply.kind === "running" || verify.kind === "running") return "running";
			if (apply.kind === "failed" || verify.kind === "failed") return "failed";
			if (saved) return "done";
			return plan.kind === "ok" ? "ready" : "waiting";
		case "done":
			return saved?.kind === "ok" ? "done" : saved?.kind === "failed" ? "failed" : "waiting";
	}
}

/** Whether recsetup's plan is of the services as they are ticked now. */
export function planIsCurrent({ planned, services }: Session): boolean {
	return planned.length === services.length && planned.every((name) => services.includes(name));
}

/** What the page waits for, when it can't go on yet. */
export function waitsFor(session: Session, page: PageId): string | null {
	if (!session.target) return "the boot devices: run disk-plan, or give them as flags";
	if (page === "devices") return null;
	if (session.plan.kind === "running") return "recsetup's plan";
	if (session.plan.kind !== "ok") return "recsetup to accept the boot request (see Devices)";
	// A service ticked since is in no plan yet: the pages that send the request wait for one.
	if ((page === "review" || page === "run") && session.apply.kind === "idle")
		if (!planIsCurrent(session)) return "recsetup's plan";
	if (page === "done" && !session.saved) return "the boot loader to be installed";
	return null;
}

/** `m:ss`, or `h:mm:ss` past an hour. */
export function formatDuration(ms: number): string {
	const total = Math.max(0, Math.round(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, "0");
	return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
