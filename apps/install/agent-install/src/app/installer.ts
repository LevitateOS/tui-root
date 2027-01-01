/** What the screen shows and the tools act on: the install so far, what the agent did, the
 * one run that changes something, and the question for the person at this computer. */
import { readState, emptyState, type InstallState } from "@levitate/install-state";
import {
	errorMessage,
	runCommand,
	startCommand,
	type CommandResult,
	type RunningCommand,
} from "@levitate/tui-kit";
import { shellQuote } from "@levitate/docs-content/install";
import type { Distro } from "@levitate/docs-content/distros";
import { listDisksCommand, inspectCommand, toRun } from "@levitate/disk-plan/src/app/plan-runner";
import {
	DISK_LIST_SCHEMA_VERSION,
	INSPECT_SCHEMA_VERSION,
	type DiskInventory,
	type DiskListResult,
	type InspectResult,
} from "@levitate/disk-plan/src/generated/recpart";
import type { Running, Stage } from "../domain/progress";
import { cleanLine, cleanText, tail } from "../domain/text";
import { now } from "./clock";
import { load, MAX_ENTRIES, MAX_ENTRY_OUTPUT, save, type Entry, type Saved } from "./store";

/** Bytes of a run's output held while the app runs. */
const MAX_OUTPUT = 64 * 1024;

/** Something only the person at this computer can do. Nothing of the answer is stored. */
export type Question =
	| {
			kind: "password";
			/** What each password is for, and the fewest characters it may have. */
			wanted: { id: string; label: string; min: number }[];
			answer: (typed: Record<string, string> | null) => void;
	  }
	| { kind: "recovery"; key: string; answer: () => void };

export type Disk = DiskInventory & { windows: boolean };

/** A run in this process: its activity entry and what is live about it. */
export type Run = {
	entry: Entry;
	stage: Stage | null;
	/** Whether leaving now would cut short what must finish. */
	mustFinish: boolean;
	fraction: number;
	/** How far, in words: "12,000 of 48,213 files". */
	detail: string;
	/** The command running now, and its latest line of output. */
	command: string;
	lastLine: string;
	output: string;
	/** For the agent, beside the output. */
	result: Record<string, unknown>;
	finished: Promise<void>;
};

export type ExecOptions = {
	stdin?: string;
	/** What is shown in place of `argv`. */
	shown?: string;
	/** stdout is a document this app reads: not part of the output. */
	quiet?: boolean;
	onLine?: (line: string) => void;
	onErrLine?: (line: string) => void;
	/** Starts the command another way (recpart's passphrase file). */
	start?: () => RunningCommand;
};

export type RunContext = {
	run: Run;
	exec: (argv: readonly string[], options?: ExecOptions) => Promise<CommandResult>;
	say: (text: string) => void;
	progress: (fraction: number, detail?: string) => void;
	askPasswords: (
		wanted: { id: string; label: string; min: number }[],
	) => Promise<Record<string, string> | null>;
	showRecoveryKey: (key: string) => Promise<void>;
};

export class Installer {
	readonly saved: Saved;
	install: InstallState = emptyState();
	/** Why the install state file can't be used. */
	installError: string | null = null;
	/** Why this app's state can't be saved. */
	saveError: string | null = null;
	disks: Disk[] = [];
	/** The run in progress, if any: one at a time. */
	current: Run | null = null;
	question: Question | null = null;
	rebooting = false;
	/** Bumped on every change the screen shows. */
	version = 0;
	private runs = new Map<number, Run>();
	private listeners = new Set<() => void>();
	private pending: ReturnType<typeof setTimeout> | undefined;

	constructor(readonly distro: Distro) {
		const { saved, changed } = load();
		this.saved = saved;
		if (changed) this.saveError = save(saved);
		this.readInstall();
	}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	private changed(): void {
		this.version += 1;
		for (const listener of this.listeners) listener();
	}

	/** Saves this app's state now. */
	private persist(): void {
		clearTimeout(this.pending);
		this.pending = undefined;
		this.saveError = save(this.saved);
	}

	/** Output arrives fast: saved at most once a second. */
	private persistSoon(): void {
		this.pending ??= setTimeout(() => this.persist(), 1000);
	}

	/** Reads the install state file again: the other install apps write it too. */
	readInstall = (): void => {
		let next = emptyState();
		let error: string | null = null;
		try {
			next = readState();
		} catch (e) {
			error = errorMessage(e);
		}
		if (error === this.installError && JSON.stringify(next) === JSON.stringify(this.install))
			return;
		this.install = next;
		this.installError = error;
		this.changed();
	};

	/** The disks recpart offers, and whether one holds Windows. */
	async readDisks(): Promise<Disk[]> {
		const list = toRun<DiskListResult>(
			await runCommand(listDisksCommand(false)),
			DISK_LIST_SCHEMA_VERSION,
		);
		if (list.kind !== "ok") return this.disks;
		this.disks = await Promise.all(
			list.value.disks
				.filter((disk) => !disk.install_medium && !disk.read_only)
				.map(async (disk) => {
					const seen = toRun<InspectResult>(
						await runCommand(inspectCommand(disk.path)),
						INSPECT_SCHEMA_VERSION,
					);
					const windows =
						seen.kind === "ok" && seen.value.partitions.some((p) => p.filesystem === "ntfs");
					return { ...disk, windows };
				}),
		);
		this.changed();
		return this.disks;
	}

	/** The agent called. */
	heard(client: string | null): void {
		const name = client ? cleanLine(client, 40).trim() : "";
		if (name) this.saved.client = name;
		this.saved.lastCall = now();
		this.persist();
		this.changed();
	}

	running(): Running | null {
		const run = this.current;
		return run?.stage ? { stage: run.stage, fraction: run.fraction } : null;
	}

	runById(id: number): Run | null {
		return this.runs.get(id) ?? null;
	}

	entry(id: number): Entry | null {
		return this.saved.entries.find((entry) => entry.id === id) ?? null;
	}

	private addEntry(entry: Omit<Entry, "id" | "startedAt">): Entry {
		const made: Entry = {
			...entry,
			id: (this.saved.entries.at(-1)?.id ?? 0) + 1,
			startedAt: now(),
		};
		this.saved.entries.push(made);
		this.saved.entries.splice(0, this.saved.entries.length - MAX_ENTRIES);
		this.persist();
		this.changed();
		return made;
	}

	/** A guide page the agent read. */
	noteRead(title: string, page: string, text: string): void {
		this.addEntry({
			tool: "read_guide",
			title: `Read the guide: ${title}`,
			why: "",
			commands: [`read_guide ${page}`],
			endedAt: now(),
			state: "ok",
			output: tail(text, MAX_ENTRY_OUTPUT).text,
		});
	}

	/** Starts a run; the caller has made sure none is going. `body` returns whether it
	 * succeeded. */
	start(
		meta: { tool: string; title: string; why: string; stage: Stage | null; mustFinish: boolean },
		body: (context: RunContext) => Promise<boolean>,
	): Run {
		const entry = this.addEntry({
			tool: meta.tool,
			title: cleanLine(meta.title, 200),
			why: cleanLine(meta.why, 500),
			commands: [],
			endedAt: null,
			state: "running",
			output: "",
		});
		const run: Run = {
			entry,
			stage: meta.stage,
			mustFinish: meta.mustFinish,
			fraction: 0,
			detail: "",
			command: "",
			lastLine: "",
			output: "",
			result: {},
			finished: Promise.resolve(),
		};
		this.runs.set(entry.id, run);
		this.current = run;
		const secrets: string[] = [];
		const add = (text: string) => {
			// A typed password never leaves with a command's output.
			for (const secret of secrets) text = text.split(secret).join("••••");
			run.output = tail(`${run.output}${text}\n`, MAX_OUTPUT).text;
			entry.output = tail(run.output, MAX_ENTRY_OUTPUT).text;
			const last = cleanLine(text.trimEnd().split("\n").at(-1) ?? "");
			if (last.trim()) run.lastLine = last;
			this.persistSoon();
			this.changed();
		};
		const ask = (question: Question) => {
			this.question = question;
			this.changed();
		};
		const context: RunContext = {
			run,
			say: (text) => add(cleanText(text)),
			progress: (fraction, detail = "") => {
				run.fraction = fraction;
				run.detail = detail;
				this.changed();
			},
			exec: async (argv, options = {}) => {
				run.command = cleanLine(options.shown ?? argv.map(shellQuote).join(" "));
				run.lastLine = "";
				entry.commands.push(run.command);
				this.persist();
				this.changed();
				const line = (each: string) => add(cleanLine(each));
				const started =
					options.start?.() ??
					startCommand(argv, {
						stdin: options.stdin,
						onLine: options.onLine ?? (options.quiet ? undefined : line),
						onErrLine: options.onErrLine ?? line,
					});
				const result = await started.result;
				// A command started another way has handed no lines on yet.
				if (options.start && result.stderr.trim()) add(cleanText(result.stderr.trim()));
				if (result.exitCode === null) add(cleanText(result.stderr));
				return result;
			},
			askPasswords: (wanted) =>
				new Promise((resolve) => {
					ask({
						kind: "password",
						wanted,
						answer: (typed) => {
							this.question = null;
							secrets.push(...Object.values(typed ?? {}).filter((s) => s.length >= 6));
							this.changed();
							resolve(typed);
						},
					});
				}),
			showRecoveryKey: (key) =>
				new Promise((resolve) => {
					ask({
						kind: "recovery",
						key,
						answer: () => {
							this.question = null;
							this.changed();
							resolve();
						},
					});
				}),
		};
		run.finished = body(context)
			.catch((error: unknown) => {
				add(`agent-install: ${cleanLine(errorMessage(error))}`);
				return false;
			})
			.then((ok) => {
				entry.state = ok ? "ok" : "failed";
				entry.endedAt = now();
				this.question = null;
				this.current = null;
				this.persist();
				this.readInstall();
				this.changed();
			});
		return run;
	}

	setRebooting(): void {
		this.rebooting = true;
		this.changed();
	}
}
