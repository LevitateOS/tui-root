/** The MCP tools: their schemas, and an answer for each call in words and as data. A refusal
 * is an answer with `isError` that says what is wrong and the way forward. */
import { runCommand } from "@levitate/tui-kit";
import type { ManualLayout } from "@levitate/disk-plan/src/generated/recpart";
import { inspectCommand as setupInspect } from "@levitate/system-setup/src/app/runner";
import { isDone, nextStage, percent, STAGE_NAME, STAGES, type Stage } from "../domain/progress";
import { cleanLine, cleanText, duration, tail } from "../domain/text";
import { now } from "./clock";
import { guidePage, pageList } from "./guide";
import type { Installer, Run } from "./installer";
import * as steps from "./steps";

export type Answer = { text: string; data: Record<string, unknown>; isError: boolean };

/** How long a call waits for its run before it answers with what there is. */
const WAIT_SECONDS = 45;
const MAX_OUTPUT = 12 * 1024;
const MAX_CHOICES = 100;

type Schema = {
	type: "object" | "string" | "boolean" | "integer" | "array";
	description?: string;
	enum?: readonly string[];
	items?: Schema;
	properties?: Record<string, Schema>;
	required?: readonly string[];
	additionalProperties?: boolean;
	minimum?: number;
	maximum?: number;
	maxLength?: number;
};

const text = (description: string, maxLength = 200): Schema => ({
	type: "string",
	description,
	maxLength,
});
const flag = (description: string): Schema => ({ type: "boolean", description });
const why = text("One short sentence for the person: why you do this. Shown on the screen.", 300);
const object = (properties: Record<string, Schema>, required: string[] = []): Schema => ({
	type: "object",
	properties,
	required,
	additionalProperties: false,
});

type Tool = {
	name: string;
	title: string;
	description: string;
	inputSchema: Schema;
	annotations: Record<string, boolean>;
};

const reads = { readOnlyHint: true, openWorldHint: false };
const changes = (destructiveHint: boolean, openWorldHint = false) => ({
	readOnlyHint: false,
	destructiveHint,
	openWorldHint,
});

export const TOOLS: Tool[] = [
	{
		name: "status",
		title: "Install status",
		description:
			"The steps done, how far the installation is, the next step, the system being installed, the disks, and what runs now. Read this first.",
		inputSchema: object({}),
		annotations: reads,
	},
	{
		name: "read_guide",
		title: "Read the install guide",
		description:
			"Without `page`: the list of guide pages. With `page`: that page as Markdown, for the system being installed.",
		inputSchema: object({ page: text("A page's name from the list, such as installation.") }),
		annotations: reads,
	},
	{
		name: "choices",
		title: "What can be chosen",
		description:
			"The time zones, locales, keyboard layouts or services of the copied system (after copy_system).",
		inputSchema: object(
			{
				kind: { type: "string", enum: ["timezones", "locales", "keymaps", "services"] },
				search: text("Only names that contain this."),
			},
			["kind"],
		),
		annotations: reads,
	},
	{
		name: "partition",
		title: "Partition the disk",
		description:
			"Plans a disk with recpart, then partitions, formats and mounts it. Ask the person which disk may be erased before you call this. The real run needs `confirm_erase` equal to `disk`. `dry_run` only checks. To keep another system beside this one, pass `layout`, recpart's explicit layout document (inspect the disk first with run_command: `recpart inspect --disk DISK --json`). With `encrypt` the person types the passphrase on this computer's screen.",
		inputSchema: object(
			{
				disk: text("The disk's path, such as /dev/nvme0n1."),
				mode: {
					type: "string",
					enum: ["ab", "mutable"],
					description:
						"ab (default): two system roots, so a change can be undone. mutable: one root.",
				},
				dry_run: flag("Plan and check only."),
				encrypt: flag("Encrypt the installed partitions (LUKS2)."),
				confirm_erase: text("The disk's path again: the person agreed that it is changed."),
				layout: {
					type: "object",
					description:
						'recpart\'s layout: {"new_table":bool,"table_id":string|null,"actions":[{"action":"keep|delete|create|resize|format",...}],"swap_file":null}',
					additionalProperties: true,
				},
				why,
			},
			["disk", "why"],
		),
		annotations: changes(true),
	},
	{
		name: "copy_system",
		title: "Copy the system",
		description: "Copies the system onto the partitioned disk and writes its fstab.",
		inputSchema: object({ why }, ["why"]),
		annotations: changes(false),
	},
	{
		name: "configure",
		title: "Configure the system",
		description:
			"Installs the default software (downloaded, several minutes), and sets time zone, language, keyboard, computer name and the account. Ask the person for these first. Never ask for a password: the screen of this computer asks for it, and this call goes on once it is typed.",
		inputSchema: object(
			{
				timezone: text("Such as Europe/Amsterdam."),
				locale: text("The language, such as en_US.UTF-8."),
				formats: text("The locale for dates and numbers; default: the language."),
				keymap: text("The console keyboard layout, such as us."),
				hostname: text("The computer's name."),
				user: text("The account to create, an administrator."),
				root_password: flag("Also give root a password, typed on the screen."),
				autologin: flag("Log this account in at start without asking."),
				earlier: {
					type: "string",
					enum: ["keep", "restart"],
					description: "Only after a refusal about an earlier, unfinished attempt.",
				},
				why,
			},
			["timezone", "locale", "hostname", "user", "why"],
		),
		annotations: changes(false, true),
	},
	{
		name: "install_boot",
		title: "Install the boot loader",
		description:
			"Installs the boot loader and entries for the partitioned disk and checks the result. The last step before reboot.",
		inputSchema: object(
			{
				services: {
					type: "array",
					items: { type: "string", maxLength: 100 },
					description: "Services to start at boot besides those already enabled.",
				},
				why,
			},
			["why"],
		),
		annotations: changes(true),
	},
	{
		name: "run_command",
		title: "Run a command",
		description:
			"Runs a shell command as root on this computer, for anything the other tools don't do. Nothing can be typed into it: pass what it reads as `input`. Never for passwords.",
		inputSchema: object(
			{
				command: text("The command, run with /bin/bash -c.", 20_000),
				input: text("Its standard input.", 100_000),
				time_limit_seconds: {
					type: "integer",
					minimum: 1,
					maximum: 3600,
					description: "Stopped after this long (default 600).",
				},
				why,
			},
			["command", "why"],
		),
		annotations: changes(true, true),
	},
	{
		name: "run_status",
		title: "Follow a run",
		description:
			"The state and output of a run, waiting up to `wait_seconds` (at most 45) for it to end.",
		inputSchema: object(
			{
				run: { type: "integer", minimum: 1 },
				wait_seconds: { type: "integer", minimum: 0, maximum: WAIT_SECONDS },
			},
			["run"],
		),
		annotations: reads,
	},
	{
		name: "reboot",
		title: "Reboot into the new system",
		description: "Unmounts the disk and reboots. Only after install_boot has succeeded.",
		inputSchema: object({ why }, ["why"]),
		annotations: changes(true),
	},
];

/** What is wrong with `value` for `schema`; null when it fits. */
function wrong(value: unknown, schema: Schema, at: string): string | null {
	if (schema.type === "object") {
		if (typeof value !== "object" || value === null || Array.isArray(value))
			return `${at} must be an object`;
		for (const name of schema.required ?? [])
			if (!Object.hasOwn(value, name)) return `${name} is required`;
		for (const [name, each] of Object.entries(value)) {
			const property = schema.properties && Object.hasOwn(schema.properties, name);
			if (property) {
				const why = wrong(each, schema.properties![name]!, name);
				if (why) return why;
			} else if (schema.additionalProperties === false) return `there is no argument ${name}`;
		}
		return null;
	}
	if (schema.type === "array") {
		if (!Array.isArray(value)) return `${at} must be a list`;
		for (const each of value) {
			const why = wrong(each, schema.items!, at);
			if (why) return why;
		}
		return null;
	}
	if (schema.type === "integer") {
		if (!Number.isInteger(value)) return `${at} must be a whole number`;
		if ((value as number) < (schema.minimum ?? -Infinity)) return `${at} is too small`;
		if ((value as number) > (schema.maximum ?? Infinity)) return `${at} is too large`;
		return null;
	}
	if (typeof value !== schema.type) return `${at} must be a ${schema.type}`;
	if (schema.type === "string") {
		const s = value as string;
		if (s.length > (schema.maxLength ?? Infinity)) return `${at} is too long`;
		if (s.includes("\0")) return `${at} holds a zero byte`;
		if (schema.enum && !schema.enum.includes(s))
			return `${at} must be one of ${schema.enum.join(", ")}`;
	}
	return null;
}

const ok = (text: string, data: Record<string, unknown>): Answer => ({
	text,
	data,
	isError: false,
});
const refuse = (text: string): Answer => ({ text, data: { refused: text }, isError: true });

const NEXT: Record<Stage, string> = {
	disk: "partition (ask the person first which disk may be erased, and the account name, language, time zone and computer name)",
	base: "copy_system",
	setup: "configure",
	boot: "install_boot",
};
const nextWords = (stage: Stage | null) => (stage ? NEXT[stage] : "reboot");

function runningNow(run: Run) {
	return {
		run: run.entry.id,
		title: run.entry.title,
		command: run.command,
		seconds: Math.round((now() - run.entry.startedAt) / 1000),
		progress: run.detail || null,
		last_line: run.lastLine || null,
	};
}

/** A run's answer, from the run while it is here, else from its record. */
function runAnswer(installer: Installer, id: number): Answer {
	const run = installer.runById(id);
	const entry = run?.entry ?? installer.entry(id);
	if (!entry || entry.tool === "read_guide") return refuse(`There is no run ${id}.`);
	const output = tail(run?.output ?? entry.output, MAX_OUTPUT);
	const shown = `${output.cut ? "(earlier output cut)\n" : ""}${output.text}`.trimEnd();
	const waiting = run && installer.current === run ? installer.question?.kind : undefined;
	const state = waiting
		? "waiting_for_person"
		: { running: "running", ok: "done", failed: "failed", cut: "cut_off" }[entry.state];
	const ready = percent(installer.install, installer.running());
	const next = nextStage(installer.install);
	const head =
		state === "done"
			? `Run ${id} done: ${entry.title}.`
			: state === "failed"
				? `Run ${id} failed: ${entry.title}.`
				: state === "cut_off"
					? `Run ${id} was cut off when agent-install ended: ${entry.title}. Check what it left before you repeat it.`
					: state === "waiting_for_person"
						? `Run ${id} waits for the person at this computer, who must ${waiting === "recovery" ? "write down the recovery key shown on the screen" : "type the password on the screen"}. Tell them, then call run_status with run ${id}.`
						: `Run ${id} is still going (${entry.title}, ${duration(now() - entry.startedAt)}${run?.detail ? `, ${run.detail}` : ""}). Call run_status with run ${id}.`;
	return {
		text: `${head}\n${ready}% ready to reboot. Next: ${nextWords(next)}.${shown ? `\n\nOutput:\n${shown}` : ""}`,
		data: {
			...run?.result,
			run: id,
			state,
			tool: entry.tool,
			commands: entry.commands,
			output: shown,
			percent: ready,
			next_step: next ?? "reboot",
		},
		isError: state === "failed" || state === "cut_off",
	};
}

async function follow(installer: Installer, run: Run | null, id: number, seconds: number) {
	if (run) await Promise.race([run.finished, Bun.sleep(seconds * 1000)]);
	return runAnswer(installer, id);
}

async function status(installer: Installer): Promise<Answer> {
	installer.readInstall();
	const disks = await installer.readDisks();
	const done = STAGES.filter((stage) => isDone(installer.install, stage));
	const next = nextStage(installer.install);
	const ready = percent(installer.install, installer.running());
	const running = installer.current ? runningNow(installer.current) : null;
	const data = {
		system: installer.distro.osName,
		version: installer.distro.osVersion,
		percent: ready,
		steps_done: done,
		next_step: next ?? "reboot",
		recorded: installer.install.steps,
		state_file_problem: installer.installError,
		disks: disks.map((d) => ({
			path: d.path,
			size_bytes: d.size_bytes,
			model: cleanLine(d.model, 80),
			transport: d.transport,
			removable: d.removable,
			holds_windows: d.windows,
		})),
		running,
	};
	const lines = [
		`Installing ${installer.distro.osName} ${installer.distro.osVersion}: ${ready}% ready to reboot.`,
		`Done: ${done.length ? done.map((s) => STAGE_NAME[s]).join(", ") : "nothing yet"}.`,
		`Next: ${nextWords(next)}.`,
		`Disks: ${data.disks.map((d) => `${d.path} (${(d.size_bytes / 1e9).toFixed(0)} GB, ${d.model}${d.holds_windows ? ", holds Windows" : ""})`).join("; ") || "none found"}.`,
		running ? `Running: run ${running.run}, ${running.title}.` : "Nothing is running.",
	];
	if (installer.installError) lines.push(installer.installError);
	return ok(lines.join("\n"), data);
}

async function choices(installer: Installer, kind: string, search: string): Promise<Answer> {
	const base = installer.install.steps.base?.result;
	if (!base) return refuse("The lists come from the copied system: call copy_system first.");
	const result = await runCommand(setupInspect(base.target));
	let found: Record<string, unknown> = {};
	try {
		found = (JSON.parse(result.stdout) as { choices: Record<string, unknown> }).choices;
	} catch {
		return refuse(`recsetup inspect failed:\n${cleanText(result.stderr, 4000)}`);
	}
	const all = ((found[kind] ?? []) as (string | { name: string })[]).map((each) =>
		cleanLine(typeof each === "string" ? each : each.name),
	);
	const matching = all.filter((name) => name.toLowerCase().includes(search.toLowerCase()));
	const items = matching.slice(0, MAX_CHOICES);
	return ok(
		`${matching.length} ${kind}${search ? ` with "${search}"` : ""}${matching.length > items.length ? `, the first ${items.length}; give \`search\` to narrow them` : ""}:\n${items.join("\n")}`,
		{ kind, items, total: matching.length },
	);
}

type Args = Record<string, unknown>;

/** Starts a change, or says why not. */
async function change(installer: Installer, name: string, args: Args): Promise<Answer> {
	if (installer.rebooting) return refuse("The computer is rebooting.");
	const busy = installer.current;
	if (busy)
		return refuse(
			`One change runs at a time, and run ${busy.entry.id} (${busy.entry.title}) is still going. Follow it with run_status.`,
		);
	installer.readInstall();
	if (installer.installError && name !== "run_command") return refuse(installer.installError);
	const { disk, base, setup, boot } = installer.install.steps;
	const reason = String(args.why);
	let run: Run;
	if (name === "partition") {
		const path = String(args.disk);
		const dryRun = args.dry_run === true;
		if (!/^\/dev\/[\w/.:+-]+$/.test(path)) return refuse("disk must be a path under /dev.");
		if (!dryRun && args.confirm_erase !== path)
			return refuse(
				`This changes ${path} and can erase what is on it. Ask the person, then pass confirm_erase: "${path}". dry_run: true shows the plan without writing.`,
			);
		run = steps.partition(installer, {
			disk: path,
			mode: args.mode === "mutable" ? "mutable" : "ab",
			dryRun,
			encrypt: args.encrypt === true,
			layout: (args.layout as ManualLayout | undefined) ?? null,
			why: reason,
		});
	} else if (name === "copy_system") {
		if (!disk) return refuse("No disk is prepared: call partition first.");
		run = steps.copySystem(installer, disk.result, reason);
	} else if (name === "configure") {
		if (!base) return refuse("The system is not on the disk: call copy_system first.");
		for (const field of ["timezone", "locale", "hostname", "user", "formats", "keymap"])
			if (String(args[field] ?? "x").startsWith("-") || args[field] === "")
				return refuse(`${field} is not a usable value.`);
		run = steps.configure(installer, base.result.target, {
			timezone: String(args.timezone),
			locale: String(args.locale),
			formats: (args.formats as string | undefined) ?? null,
			keymap: (args.keymap as string | undefined) ?? null,
			hostname: String(args.hostname),
			user: String(args.user),
			rootPassword: args.root_password === true,
			autologin: args.autologin === true,
			earlier: (args.earlier as "keep" | "restart" | undefined) ?? null,
			why: reason,
		});
	} else if (name === "install_boot") {
		if (!disk || !base)
			return refuse("No system is on the disk yet: partition and copy_system first.");
		if (!setup) return refuse("The system is not configured: call configure first.");
		const devices = steps.bootDevices(disk.result);
		if ("missing" in devices) return refuse(`${devices.missing}. Call partition again.`);
		const services = (args.services as string[] | undefined) ?? null;
		if (services?.some((s) => !/^[\w@.:-]+$/.test(s) || s.startsWith("-")))
			return refuse("A service's name has letters, digits and . _ - @ only.");
		run = steps.installBoot(installer, disk.result, devices, services, reason);
	} else if (name === "reboot") {
		if (!disk || boot?.result.verified !== true)
			return refuse("Not ready to reboot: install_boot has not succeeded.");
		run = steps.reboot(installer, disk.result, reason);
	} else {
		run = steps.command(
			installer,
			String(args.command),
			(args.input as string | undefined) ?? null,
			(args.time_limit_seconds as number | undefined) ?? 600,
			reason,
		);
	}
	return follow(installer, run, run.entry.id, WAIT_SECONDS);
}

export async function callTool(installer: Installer, name: string, args: Args): Promise<Answer> {
	const tool = TOOLS.find((each) => each.name === name)!;
	const problem = wrong(args, tool.inputSchema, "arguments");
	if (problem) return refuse(`${problem}.`);
	switch (name) {
		case "status":
			return status(installer);
		case "read_guide": {
			const slug = args.page as string | undefined;
			const pages = pageList(installer.distro.id);
			if (!slug)
				return ok(
					`Guide pages (read_guide with one as \`page\`):\n${pages.map((p) => `${p.page}: ${p.title}`).join("\n")}`,
					{ pages },
				);
			const page = guidePage(installer.distro.id, slug);
			if (!page)
				return refuse(`There is no page ${slug}. Call read_guide without a page for the list.`);
			installer.noteRead(page.title, slug, page.text);
			return ok(page.text, { page: slug, markdown: page.text });
		}
		case "choices":
			return choices(installer, String(args.kind), (args.search as string | undefined) ?? "");
		case "run_status": {
			const id = args.run as number;
			const wait = (args.wait_seconds as number | undefined) ?? WAIT_SECONDS;
			return follow(installer, installer.runById(id), id, wait);
		}
		default:
			return change(installer, name, args);
	}
}
