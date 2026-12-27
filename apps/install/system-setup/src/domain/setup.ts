/**
 * The configuration step's model: the system being configured, what recsetup says can
 * be chosen, the answers so far, the plan and its run, and what each page and the rail
 * read from them. recsetup owns every rule (what a valid hostname is, what a step
 * runs); this file owns the order of the questions.
 */
import type { DiskResult, LogSaved, StepProgress } from "@levitate/install-state";
import { bootArgs, commands, DEVICE_PLACEHOLDERS } from "@levitate/docs-content/install";
import { formatsFor } from "./locale";
import type { ZonePlaces } from "./zones";
import type { ApplyResult, Choices, ErrorPayload, Inspect, Plan } from "./recsetup";

/** Where the system is, and where that came from. */
export type Target = {
	path: string;
	/** The disk step's result, when the install state file has one. */
	disk: DiskResult | null;
};

/** A run that failed: what ran, and recsetup's error when it printed one. */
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

/** `recsetup apply`: a failed one still lists every step, with the one that failed. */
export type Apply =
	| { kind: "idle" }
	| { kind: "running"; argv: readonly string[]; step: StepProgress | null }
	| { kind: "ok"; argv: readonly string[]; value: ApplyResult }
	| { kind: "failed"; failure: Failure; result: ApplyResult | null };

/** Saving the step to the install state file. */
export type Saved =
	| { kind: "ok"; path: string }
	| { kind: "failed"; path: string; message: string };

/** The questions, in the order they are asked. The keyboard comes first: it is loaded
 * on the live console at once, so the passwords are typed with it. */
export const FIELDS = [
	"keymap",
	"timezone",
	"locale",
	"formats",
	"hostname",
	"root",
	"user",
] as const;
export type FieldId = (typeof FIELDS)[number];

/** The questions answered by choosing from a list. */
export const PICK_FIELDS = ["keymap", "timezone", "locale", "formats"] as const;
export type PickField = (typeof PICK_FIELDS)[number];

export type Answers = {
	keymap: string | null;
	timezone: string | null;
	/** The language of menus and messages (`LANG`). */
	locale: string | null;
	/** The locale that dates, numbers and currency are written in. */
	formats: string | null;
	hostname: string | null;
	/** Null: root gets no password. */
	rootPassword: string | null;
	/** Null: no user is created. */
	user: string | null;
	userPassword: string | null;
	/** On a desktop system: the user is logged in at every boot without asking. */
	autologin: boolean;
	/** On a desktop system: the login screen offers a guest session without a password. */
	guest: boolean;
};

export const NO_ANSWERS: Answers = {
	keymap: null,
	timezone: null,
	locale: null,
	formats: null,
	hostname: null,
	rootPassword: null,
	user: null,
	userPassword: null,
	autologin: false,
	guest: false,
};

export type Session = {
	target: Target | null;
	inspect: Run<Inspect>;
	answers: Answers;
	/** The questions that have an answer ("no user" is one). */
	answered: Record<FieldId, boolean>;
	/** `loadkeys` for the chosen keymap on the live console; the value is the keymap. */
	liveKeymap: Run<string>;
	plan: Run<Plan>;
	apply: Apply;
	saved: Saved | null;
};

export const PAGE_IDS = ["overview", ...FIELDS, "review", "done"] as const;
export type PageId = (typeof PAGE_IDS)[number];

export type PageState = "done" | "running" | "failed" | "ready" | "waiting";

/** Each page's title, and the short name the rail gives it. */
export const PAGES: Record<PageId, { title: string; short: string }> = {
	overview: { title: "Overview", short: "Overview" },
	keymap: { title: "Keyboard layout", short: "Keyboard" },
	timezone: { title: "Time zone", short: "Time zone" },
	locale: { title: "Language", short: "Language" },
	formats: { title: "Dates, numbers and currency", short: "Formats" },
	hostname: { title: "Hostname", short: "Hostname" },
	root: { title: "Root password", short: "Root password" },
	user: { title: "User", short: "User" },
	review: { title: "Review and apply", short: "Apply" },
	done: { title: "Done", short: "Done" },
};

/** The pages that are steps, in order; the rail numbers them. */
export const STEP_PAGES = [...FIELDS, "review"] as const satisfies readonly PageId[];

export function isPickField(field: FieldId): field is PickField {
	return (PICK_FIELDS as readonly string[]).includes(field);
}

export function isField(page: PageId): page is FieldId {
	return (FIELDS as readonly string[]).includes(page);
}

export function allAnswered(session: Session): boolean {
	return FIELDS.every((field) => session.answered[field]);
}

/** The first question without an answer. */
export function firstUnanswered(session: Session): FieldId | null {
	return FIELDS.find((field) => !session.answered[field]) ?? null;
}

/** A password with fewer characters is weak: the screen says so and asks once more
 * before it keeps it (recsetup warns below the same length). */
export const SHORT_PASSWORD = 8;

/** Whether anyone could log in to the configured system: root with a password, or a
 * user (who always gets one, and is an administrator). */
export function canLogIn(answers: Answers): boolean {
	return answers.rootPassword !== null || (answers.user !== null && answers.userPassword !== null);
}

/** How far each page has got, for the rail. */
export function pageState(session: Session, page: PageId): PageState {
	if (page === "overview") {
		if (!session.target) return "failed";
		return session.inspect.kind === "ok"
			? "done"
			: session.inspect.kind === "failed"
				? "failed"
				: "running";
	}
	if (page === "done") {
		return session.saved?.kind === "ok"
			? "done"
			: session.saved?.kind === "failed"
				? "failed"
				: "waiting";
	}
	if (page === "review") {
		if (session.apply.kind === "ok") return "done";
		if (session.apply.kind === "running") return "running";
		if (session.apply.kind === "failed" || session.plan.kind === "failed") return "failed";
		return allAnswered(session) ? "ready" : "waiting";
	}
	if (session.answered[page]) return "done";
	return session.inspect.kind === "ok" && firstUnanswered(session) === page ? "ready" : "waiting";
}

/** The page the step is at: the first one not done. */
export function currentPage(session: Session): PageId {
	return PAGE_IDS.find((page) => pageState(session, page) !== "done") ?? "done";
}

/** What the page waits for, when it can't be answered or run yet. */
export function waitsFor(session: Session, page: PageId): string | null {
	if (!session.target)
		return "a target: finish the disk and base steps first, or start with --target";
	if (session.inspect.kind !== "ok") return "the system at the target to be read";
	if (page === "review" || page === "done") {
		const missing = firstUnanswered(session);
		if (missing) return `an answer: ${PAGES[missing].title.toLowerCase()}`;
	}
	if (page === "done" && session.apply.kind !== "ok") return "the configuration to be applied";
	return null;
}

/** What a list question offers, in recsetup's order. */
export function options(field: PickField, choices: Choices): string[] {
	switch (field) {
		case "keymap":
			return choices.keymaps;
		case "timezone":
			return choices.timezones.map((zone) => zone.name);
		case "locale":
		case "formats":
			return choices.locales.map((locale) => locale.name);
	}
}

/** Where a list starts before anything is chosen. The formats follow the country of the
 * time zone, not the language: English in Amsterdam still suggests the Dutch ones. */
export function startAt(
	field: PickField,
	answers: Answers,
	choices: Choices,
	places: ZonePlaces,
): string {
	switch (field) {
		case "keymap":
			return "us";
		case "timezone":
			return "UTC";
		case "locale":
			return "en_US.UTF-8";
		case "formats": {
			const code = answers.timezone ? (places.get(answers.timezone)?.code ?? null) : null;
			return formatsFor(answers.locale ?? "en_US.UTF-8", code, options("locale", choices));
		}
	}
}

/**
 * The options that contain `filter` (any case), those where it starts the name or a part
 * of it first: "ams" finds Europe/Amsterdam before anything with "ams" inside a word.
 */
export function matching(all: readonly string[], filter: string): string[] {
	const wanted = filter.trim().toLowerCase();
	if (!wanted) return [...all];
	const starts = (name: string) =>
		name
			.toLowerCase()
			.split(/[/_-]/)
			.some((part) => part.startsWith(wanted)) || name.toLowerCase().startsWith(wanted);
	const hits = all.filter((name) => name.toLowerCase().includes(wanted));
	return [...hits.filter(starts), ...hits.filter((name) => !starts(name))];
}

/** The rows of a list shown at once: `rows` of them around `index`. */
export function listWindow(
	count: number,
	index: number,
	rows: number,
): { start: number; end: number } {
	const size = Math.max(1, rows);
	const start = Math.max(0, Math.min(index - Math.floor(size / 2), count - size));
	return { start, end: Math.min(count, start + size) };
}

/** The plan's section names as the commands' pages title them. */
const SECTION_TITLES: Record<string, string> = {
	timezone: "Time zone",
	locale: "Language",
	formats: "Formats",
	keymap: "Keyboard",
	hostname: "Hostname",
	users: "User",
	passwords: "Passwords",
};

export function sectionName(section: string): string {
	const title = SECTION_TITLES[section];
	if (title) return title;
	const plain = section.replace(/_/g, " ");
	return plain.charAt(0).toUpperCase() + plain.slice(1);
}

/**
 * The boot step's command for this target, filled in from the disk step's record
 * (`bootArgs`), or with `DEVICE_PLACEHOLDERS` (a copied line fails at "not a block device") when there is none: then `filled` is false and the
 * user puts in the devices `recpart apply` reported.
 */
export function bootCommandOf(target: Target): { line: string; filled: boolean } {
	const args = target.disk ? bootArgs(target.disk) : null;
	if (typeof args === "string") return { line: commands.boot(target.path, args), filled: true };
	const placeholder =
		target.disk?.mode === "mutable"
			? `--boot mutable --root-device ${DEVICE_PLACEHOLDERS.root}`
			: `--boot ab --slot-a ${DEVICE_PLACEHOLDERS.slotA} --slot-b ${DEVICE_PLACEHOLDERS.slotB}`;
	return { line: commands.boot(target.path, placeholder), filled: false };
}
