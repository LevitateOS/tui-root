/**
 * disk-plan's state machine: the page, the choices, what is typed on Confirm, the one
 * apply, and which round of recpart reads is current. Every change goes through
 * `step`; the screen dispatches events and draws what it returns. The recpart reads
 * (disk list, inspect, plan, dry run) run outside it, keyed by their arguments and
 * `reads`, so `refresh` runs all of them again and a stale result is never shown.
 */
import { CONFIRM_TOKEN, type ApplyResult, type InstallMode } from "./generated/recpart";
import type { Saved } from "./app/install-state";
import { lastFailure, page, type Method, type PageId, type Run, type Session } from "./flow";

/** recpart's code for an apply refused because the disk no longer gives the confirmed
 * plan; it is checked before anything is written. */
export const DISK_CHANGED = "E023";

/** Whether the recovery key of an encrypted install has been shown and written down. It is
 * kept in memory only, never written anywhere. */
export type RecoveryKey = "none" | "unconfirmed" | "confirmed";

/** What the open "did you write the recovery key down?" question stands in the way of. */
export type Leaving = { kind: "quit" } | { kind: "event"; event: Event };

export type Machine = {
	page: PageId;
	/** The failure view is over the page. */
	failureShown: boolean;
	notice: string | null;
	mode: InstallMode;
	/** LUKS2 encryption of the installed partitions (pre-selected). */
	encrypt: boolean;
	/** The typed passphrase, twice; `at` is the field typing fills. */
	pass: { first: string; second: string; at: 1 | 2 };
	method: Method;
	/** The size of each A/B root as typed on the Disk use page, in GiB; null while untouched
	 * (recpart's default applies). */
	rootSize: string | null;
	/** What is typed on Confirm, and the plan document it confirms: it counts only for
	 * that plan, so a changed plan has to be confirmed again. */
	token: { text: string; plan: string | null };
	apply: Run<ApplyResult>;
	saved: Saved | null;
	/** The recovery key is shown once, on the Done page: until the person says they wrote it
	 * down, no way out of the app or the page is open. */
	recovery: RecoveryKey;
	/** The question is open: what the person tried to do, and does once they answer yes. */
	leaving: Leaving | null;
	/** The round of recpart reads; `refresh` starts the next. */
	reads: number;
};

export type Event =
	| { type: "next"; session: Session }
	| { type: "back"; session: Session }
	| { type: "toggle-failure"; session: Session }
	| { type: "mode"; mode: InstallMode }
	| { type: "encrypt"; on: boolean }
	| { type: "pass-type"; text: string }
	| { type: "pass-erase" }
	| { type: "pass-focus"; at: 1 | 2 }
	| { type: "method"; method: Method }
	| { type: "root-type"; text: string }
	| { type: "root-erase" }
	| { type: "type"; text: string; plan: string | null }
	| { type: "erase"; plan: string | null }
	| { type: "apply-started"; argv: readonly string[] }
	| { type: "apply-finished"; run: Run<ApplyResult>; saved: Saved | null }
	| { type: "ask-leave"; leaving: Leaving }
	| { type: "key-written" }
	| { type: "key-again" }
	| { type: "refresh" }
	| { type: "notice"; text: string | null };

export function start(mode: InstallMode): Machine {
	return {
		page: "welcome",
		failureShown: false,
		notice: null,
		mode,
		encrypt: true,
		pass: { first: "", second: "", at: 1 },
		method: "erase",
		rootSize: null,
		token: { text: "", plan: null },
		apply: { kind: "idle" },
		saved: null,
		recovery: "none",
		leaving: null,
		reads: 0,
	};
}

/** The recovery key has not been confirmed as written down: quitting, or leaving its page, asks first. */
export function keyUnconfirmed(machine: Machine): boolean {
	return machine.recovery === "unconfirmed";
}

/** Whether this event takes the person off the page that shows the recovery key. */
function leavesKeyPage(machine: Machine, event: Event): boolean {
	if (!keyUnconfirmed(machine) || machine.page !== "result-handoff") return false;
	if (event.type === "toggle-failure")
		return !machine.failureShown && lastFailure(event.session) !== null;
	if (event.type !== "next" && event.type !== "back") return false;
	if (machine.failureShown) return false;
	const current = page(machine.page);
	return (
		(event.type === "next" ? current.next(event.session) : current.back(event.session)) !== null
	);
}

/** The text typed on Confirm, if it was typed for `plan`. */
export function tokenFor(machine: Machine, plan: string | null): string {
	return machine.token.plan === plan ? machine.token.text : "";
}

/** The apply failed before writing anything because the disk changed: it can be read
 * again and confirmed anew. */
export function diskChanged(apply: Run<ApplyResult>): boolean {
	return apply.kind === "failed" && apply.error?.code === DISK_CHANGED;
}

/** The session as the keys saw it, with the choices this machine holds now: a key pressed
 * right after a choice reaches the handler of the render before it, and must still go by
 * what was chosen. */
function current(machine: Machine, session: Session): Session {
	return {
		...session,
		mode: machine.mode,
		method: machine.method,
		encrypt: machine.encrypt,
		rootSize: machine.rootSize,
	};
}

function go(machine: Machine, id: PageId | null): Machine {
	return id === null ? machine : { ...machine, page: id, notice: null };
}

export function step(machine: Machine, event: Event): Machine {
	if (leavesKeyPage(machine, event))
		return step(machine, { type: "ask-leave", leaving: { kind: "event", event } });
	switch (event.type) {
		case "next": {
			const now = page(machine.page);
			const session = current(machine, event.session);
			if (now.gate && !now.gate.holds(session))
				return { ...machine, notice: `to continue, ${now.gate.rule}` };
			return go(machine, now.next(session));
		}
		case "back":
			return machine.failureShown
				? { ...machine, failureShown: false }
				: go(machine, page(machine.page).back(current(machine, event.session)));
		case "toggle-failure":
			return lastFailure(event.session)
				? { ...machine, failureShown: !machine.failureShown }
				: { ...machine, notice: "nothing has failed" };
		case "mode":
			return { ...machine, mode: event.mode };
		case "encrypt":
			return { ...machine, encrypt: event.on };
		case "pass-type": {
			const pass = { ...machine.pass };
			if (pass.at === 1) {
				pass.first += event.text;
				// The second was typed for the old first.
				pass.second = "";
			} else pass.second += event.text;
			return { ...machine, pass };
		}
		case "pass-erase": {
			const pass = { ...machine.pass };
			if (pass.at === 1) {
				pass.first = pass.first.slice(0, -1);
				pass.second = "";
			} else pass.second = pass.second.slice(0, -1);
			return { ...machine, pass };
		}
		case "pass-focus":
			return { ...machine, pass: { ...machine.pass, at: event.at } };
		case "method":
			return { ...machine, method: event.method };
		case "root-type": {
			// Digits and one point: a size in GiB. The first typed character replaces the
			// default that was shown.
			const typed = [...event.text].filter((c) => /[0-9.]/.test(c)).join("");
			return { ...machine, rootSize: (machine.rootSize ?? "") + typed };
		}
		case "root-erase":
			return { ...machine, rootSize: (machine.rootSize ?? "").slice(0, -1) };
		case "type": {
			const typed = machine.token.plan === event.plan ? machine.token.text : "";
			return {
				...machine,
				token: { text: (typed + event.text).slice(0, CONFIRM_TOKEN.length), plan: event.plan },
			};
		}
		case "erase":
			return {
				...machine,
				token: { text: tokenFor(machine, event.plan).slice(0, -1), plan: event.plan },
			};
		case "apply-started":
			// One apply per session: the disk no longer matches anything reviewed after it.
			if (machine.apply.kind !== "idle") return machine;
			return { ...go(machine, "apply-progress"), apply: { kind: "running", argv: event.argv } };
		case "apply-finished":
			return {
				...machine,
				apply: event.run,
				saved: event.saved,
				recovery:
					event.run.kind === "ok" && event.run.value.encryption?.recovery_key
						? "unconfirmed"
						: "none",
			};
		case "ask-leave":
			// The key is on the Done page; the question takes its place there.
			return {
				...machine,
				leaving: event.leaving,
				page: "result-handoff",
				failureShown: false,
				notice: null,
			};
		case "key-written": {
			const confirmed: Machine = { ...machine, recovery: "confirmed", leaving: null };
			return machine.leaving?.kind === "event" ? step(confirmed, machine.leaving.event) : confirmed;
		}
		case "key-again":
			return { ...machine, leaving: null, page: "result-handoff", notice: null };
		case "refresh": {
			if (machine.apply.kind === "running")
				return { ...machine, notice: "recpart apply is running; it reads the disk itself" };
			const reads = machine.reads + 1;
			// A refused apply wrote nothing: start over from the disk, with every read new.
			if (diskChanged(machine.apply))
				return {
					...machine,
					reads,
					apply: { kind: "idle" },
					failureShown: false,
					page: "target-disk",
					token: { text: "", plan: null },
					notice: "the disk changed: check the disk, then review the plan again",
				};
			// After an apply the disk is no longer the reviewed one; reading it again only
			// refreshes what the pages show.
			return { ...machine, reads, notice: "read the disks again" };
		}
		case "notice":
			return { ...machine, notice: event.text };
	}
}
