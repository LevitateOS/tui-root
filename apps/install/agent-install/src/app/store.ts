/** This app's own state: the token in the URL, the agent's name and what it did. It lives
 * beside the install state file, readable by root only, so a restart keeps the URL and the
 * history. */
import { randomInt } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { errorMessage } from "@levitate/tui-kit";

export const DEFAULT_PATH = "/run/install/agent-install.json";
export const PATH_ENV = "AGENT_INSTALL_STATE";

/** Letters and digits without the ones that look alike (0 o 1 l i). */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const TOKEN = new RegExp(`^[${ALPHABET}]{4}(-[${ALPHABET}]{4}){3}$`);

/** Entries kept, and the bytes of output kept of each. */
export const MAX_ENTRIES = 100;
export const MAX_ENTRY_OUTPUT = 4096;

export type EntryState = "running" | "ok" | "failed" | "cut";

/** One thing the agent did: a guide page read or a command run. */
export type Entry = {
	id: number;
	tool: string;
	title: string;
	/** The agent's own reason, shown to the person. */
	why: string;
	commands: string[];
	startedAt: number;
	endedAt: number | null;
	state: EntryState;
	output: string;
};

export type Saved = {
	schema: 1;
	token: string;
	client: string | null;
	lastCall: number | null;
	entries: Entry[];
};

export function newToken(): string {
	return Array.from({ length: 4 }, () =>
		Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(""),
	).join("-");
}

export const storePath = (): string => process.env[PATH_ENV]?.trim() || DEFAULT_PATH;

/** What an earlier run left, or a new state. An entry still running then was cut off. */
export function load(path = storePath()): { saved: Saved; changed: boolean } {
	let old: Partial<Saved> | null = null;
	try {
		old = JSON.parse(readFileSync(path, "utf8")) as Partial<Saved>;
	} catch {
		// None yet, or unreadable: start anew.
	}
	const usable = old?.schema === 1 && typeof old.token === "string" && TOKEN.test(old.token);
	const entries = usable && Array.isArray(old!.entries) ? old!.entries : [];
	let changed = !usable;
	for (const entry of entries) {
		if (entry.state !== "running") continue;
		entry.state = "cut";
		changed = true;
	}
	return {
		saved: {
			schema: 1,
			token: usable ? old!.token! : newToken(),
			client: usable && typeof old!.client === "string" ? old!.client : null,
			lastCall: usable && typeof old!.lastCall === "number" ? old!.lastCall : null,
			entries,
		},
		changed,
	};
}

/** Writes the file atomically, mode 0600; the error's words when it can't. */
export function save(saved: Saved, path = storePath()): string | null {
	try {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		const tmp = `${path}.${process.pid}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(saved, null, "\t")}\n`, { mode: 0o600 });
		renameSync(tmp, path);
		return null;
	} catch (error) {
		return errorMessage(error);
	}
}
