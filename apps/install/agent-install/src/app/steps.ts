/** The changes the agent can make, each a run: the same commands and records as the install
 * apps, whose own code builds and reads them. */
import { existsSync } from "node:fs";
import { parseStepLine, type BootResult, type DiskResult } from "@levitate/install-state";
import { bootArgs, commands, type InstallMode } from "@levitate/docs-content/install";
import {
	applyCommand as partitionApply,
	planCommand as partitionPlan,
	toRun,
	writeDocument,
	writeLayout,
} from "@levitate/disk-plan/src/app/plan-runner";
import { startRecpart } from "@levitate/disk-plan/src/app/passphrase-file";
import { saveDiskStep } from "@levitate/disk-plan/src/app/install-state";
import {
	APPLY_SCHEMA_VERSION,
	PLAN_SCHEMA_VERSION,
	type ApplyResult,
	type ManualLayout,
	type PartitionPlan,
} from "@levitate/disk-plan/src/generated/recpart";
import {
	checkCommand,
	copyCommand,
	failure as strapFailure,
	fstabCommand,
	saveBaseStep,
	toFstabRun,
} from "@levitate/base-system/src/app/runner";
import { readStrapEvent } from "@levitate/base-system/src/generated/recstrap";
import {
	applyCommand as setupApply,
	keepApplyLog as keepSetupLog,
	passwordLines,
	planCommand as setupPlan,
	saveSetupStep,
	setOverrides,
	toApply as toSetupApply,
	toPlan as toSetupPlan,
	type Request,
} from "@levitate/system-setup/src/app/runner";
import {
	applyCommand as bootApply,
	keepApplyLog as keepBootLog,
	liveCmdline,
	saveBootStep,
	toApply as toBootApply,
	toVerify,
	verifyCommand,
} from "@levitate/boot-setup/src/app/runner";
import { requestArgs, serialOptions, type Devices } from "@levitate/boot-setup/src/domain/boot";
import type { Installer, Run, RunContext } from "./installer";
import { stopCommands } from "./processes";

/** What a failed tool said, into the output. */
function sayFailure(
	context: RunContext,
	failure: {
		exitCode: number | null;
		error: { code: string | number; message: string; remediation?: string } | null;
		output: string;
	},
): false {
	const { error } = failure;
	context.say(
		error
			? `Error ${error.code}: ${error.message}${error.remediation ? `\nWay forward: ${error.remediation}` : ""}`
			: `Exit status ${failure.exitCode ?? "none"}\n${failure.output}`,
	);
	return false;
}

export type PartitionInput = {
	disk: string;
	mode: InstallMode;
	dryRun: boolean;
	encrypt: boolean;
	layout: ManualLayout | null;
	why: string;
};

/** What the plan does to each partition, in short. */
function summary(plan: PartitionPlan) {
	return plan.summary.map((part) => ({
		device: part.device,
		change: part.change,
		role: part.role,
		mountpoint: part.mountpoint,
		size_bytes: (part.after ?? part.before)?.size_bytes ?? null,
		filesystem_before: part.before?.filesystem ?? null,
	}));
}

export function partition(installer: Installer, input: PartitionInput): Run {
	const { disk, mode, dryRun, encrypt } = input;
	const what = input.layout ? "custom layout" : mode === "ab" ? "A/B" : "mutable";
	return installer.start(
		{
			tool: "partition",
			title: `${dryRun ? "Check a plan for" : "Partition"} ${disk} (${what}${encrypt ? ", encrypted" : ""})`,
			why: input.why,
			stage: dryRun ? null : "disk",
			mustFinish: !dryRun,
		},
		async (context) => {
			let passphrase: string | null = null;
			if (encrypt && dryRun) passphrase = "a dry run writes nothing";
			else if (encrypt) {
				context.say(
					"Waiting for the person to type the disk passphrase on this computer's screen.",
				);
				const typed = await context.askPasswords([
					{ id: "disk", label: "the passphrase that unlocks the disk at every start", min: 8 },
				]);
				if (!typed) {
					context.say("The person declined on the screen. Nothing was changed.");
					return false;
				}
				passphrase = typed.disk!;
			}
			const layout = input.layout ? writeLayout(input.layout) : null;
			const recpart = (argv: string[]) =>
				context.exec(argv, { quiet: true, start: () => startRecpart(argv, passphrase) });
			const planned = toRun<PartitionPlan>(
				await recpart(partitionPlan(disk, mode, layout, encrypt)),
				PLAN_SCHEMA_VERSION,
			);
			const refused = (run: typeof planned | ReturnType<typeof toRun<ApplyResult>>) => {
				if (run.kind !== "failed") return false;
				context.say(
					run.error
						? `Error ${run.error.code}: ${run.error.observed}\nWay forward: ${run.error.remediation}`
						: run.output,
				);
				return true;
			};
			if (refused(planned) || planned.kind !== "ok") return false;
			context.run.result.changes = summary(planned.value);
			context.run.result.wipes_disk = planned.value.wipes_disk;
			for (const part of planned.value.summary)
				context.say(`${part.device}: ${part.change}${part.role ? ` (${part.role})` : ""}`);
			const expected = writeDocument("plan", planned.value);
			const applied = toRun<ApplyResult>(
				await recpart(partitionApply(disk, mode, layout, expected, dryRun, encrypt)),
				APPLY_SCHEMA_VERSION,
			);
			if (refused(applied) || applied.kind !== "ok") return false;
			if (dryRun) {
				context.say("Dry run: nothing was written to the disk.");
				return true;
			}
			const saved = saveDiskStep(disk, mode, applied.value);
			installer.readInstall();
			if (saved.kind === "failed") {
				context.say(`The disk is ready, but the step could not be saved: ${saved.message}`);
				return false;
			}
			context.say(`Done. The new system is mounted at ${applied.value.handoff.install_target}.`);
			const key = applied.value.encryption?.recovery_key;
			if (key) {
				context.say("Waiting for the person to write down the recovery key shown on the screen.");
				await context.showRecoveryKey(key);
			}
			return true;
		},
	);
}

export function copySystem(installer: Installer, disk: DiskResult, why: string): Run {
	const target = disk.target;
	return installer.start(
		{ tool: "copy_system", title: "Copy the system", why, stage: "base", mustFinish: false },
		async (context) => {
			const check = await context.exec(checkCommand(target), { quiet: true });
			const checked = readStrapEvent(check.stdout.trim().split("\n").at(-1) ?? "");
			if (check.exitCode !== 0 || checked?.event !== "checked")
				return sayFailure(context, strapFailure(check, "recstrap printed no check result"));
			let total = 0;
			let rootfs: string | null = checked.rootfs;
			let entries: number | null = null;
			const copy = await context.exec(copyCommand(target), {
				quiet: true,
				onLine: (line) => {
					const event = readStrapEvent(line);
					if (event?.event === "start") {
						total = event.total_entries;
						rootfs = event.rootfs;
					} else if (event?.event === "progress" && total > 0) {
						const count = (n: number) => n.toLocaleString("en-US");
						context.progress(
							event.entries / total,
							`${count(event.entries)} of ${count(total)} files`,
						);
					} else if (event?.event === "verify") context.progress(1, "verifying the copy");
					else if (event?.event === "done") entries = event.entries;
				},
			});
			if (copy.exitCode !== 0 || entries === null)
				return sayFailure(context, strapFailure(copy, "recstrap finished without a done event"));
			context.say(`Copied ${String(entries)} files to ${target}.`);
			const read = toFstabRun(await context.exec(fstabCommand(target, "no"), { quiet: true }));
			if (read.kind !== "ok")
				return read.kind === "failed" ? sayFailure(context, read.failure) : false;
			const replace = read.value.existing.some((line) => line.conflicts);
			const written = toFstabRun(
				await context.exec(fstabCommand(target, replace ? "replace" : "append"), { quiet: true }),
			);
			if (written.kind !== "ok")
				return written.kind === "failed" ? sayFailure(context, written.failure) : false;
			for (const entry of written.value.entries) context.say(entry.text.trimEnd());
			for (const warning of written.value.warnings) context.say(`Warning: ${warning}`);
			const saved = saveBaseStep({ target, rootfs, entries, fstab: written.value.fstab_path });
			if (saved.kind === "failed") {
				context.say(`The system is copied, but the step could not be saved: ${saved.message}`);
				return false;
			}
			context.say("Done. The system and its fstab are on the disk.");
			return true;
		},
	);
}

export type ConfigureInput = {
	timezone: string;
	locale: string;
	formats: string | null;
	keymap: string | null;
	hostname: string;
	user: string;
	rootPassword: boolean;
	autologin: boolean;
	earlier: "keep" | "restart" | null;
	why: string;
};

/** Follows recsetup's `step I/N` lines: the step that started is not counted yet. */
function followSteps(context: RunContext) {
	return (line: string) => {
		context.say(line);
		const step = parseStepLine(line);
		if (step)
			context.progress(
				(step.index - 1) / step.total,
				`step ${step.index} of ${step.total}: ${step.description}`,
			);
	};
}

export function configure(installer: Installer, target: string, input: ConfigureInput): Run {
	return installer.start(
		{
			tool: "configure",
			title: `Configure: user ${input.user}, computer ${input.hostname}`,
			why: input.why,
			stage: "setup",
			mustFinish: false,
		},
		async (context) => {
			const request: Request = {
				timezone: input.timezone,
				locale: input.locale,
				formats: input.formats,
				keymap: input.keymap,
				hostname: input.hostname,
				user: input.user,
				rootPassword: input.rootPassword,
				autologin: input.autologin ? input.user : null,
			};
			setOverrides({
				keepEarlier: input.earlier === "keep",
				restart: input.earlier === "restart",
			});
			// recsetup checks the answers before anyone is asked for a password.
			const plan = toSetupPlan(await context.exec(setupPlan(target, request), { quiet: true }));
			if (plan.kind !== "ok")
				return plan.kind === "failed" ? sayFailure(context, plan.failure) : false;
			const { progress } = plan.value;
			if (progress) {
				context.say(
					`Error ${progress.code}: ${progress.message}\nWay forward: ${progress.remediation ?? ""} (configure takes this as "earlier": "keep" or "restart")`,
				);
				return false;
			}
			context.say("Waiting for the person to type the password on this computer's screen.");
			const typed = await context.askPasswords([
				...(input.rootPassword ? [{ id: "root", label: "the password of root", min: 1 }] : []),
				{ id: "user", label: `the password of ${input.user}`, min: 1 },
			]);
			if (!typed) {
				context.say("The person declined on the screen. Nothing was configured.");
				return false;
			}
			context.run.mustFinish = true;
			const result = await context.exec(setupApply(target, request), {
				quiet: true,
				stdin: passwordLines({
					keymap: input.keymap,
					timezone: input.timezone,
					locale: input.locale,
					formats: input.formats,
					hostname: input.hostname,
					rootPassword: typed.root ?? null,
					user: input.user,
					userPassword: typed.user!,
					autologin: input.autologin,
					guest: false,
				}),
				onErrLine: followSteps(context),
			});
			const applied = keepSetupLog(result, toSetupApply(result));
			if (applied.kind !== "ok")
				return applied.kind === "failed" ? sayFailure(context, applied.failure) : false;
			for (const warning of applied.value.warnings) context.say(`Warning: ${warning}`);
			const saved = saveSetupStep({ manual: false, hostname: input.hostname, user: input.user });
			if (saved.kind === "failed") {
				context.say(`The system is configured, but the step could not be saved: ${saved.message}`);
				return false;
			}
			context.say("Done. The system is configured.");
			return true;
		},
	);
}

/** The boot devices of the disk step, or what it lacks. */
export function bootDevices(disk: DiskResult): Devices | { missing: string } {
	const args = bootArgs(disk);
	if (typeof args !== "string") return args;
	return disk.mode === "ab"
		? { mode: "ab", slotA: disk.slot_a!, slotB: disk.slot_b! }
		: { mode: "mutable", rootDevice: disk.root_device! };
}

export function installBoot(
	installer: Installer,
	disk: DiskResult,
	devices: Devices,
	services: string[] | null,
	why: string,
): Run {
	const target = disk.target;
	return installer.start(
		{
			tool: "install_boot",
			title: "Install the boot loader",
			why,
			stage: "boot",
			mustFinish: true,
		},
		async (context) => {
			// A request sent before goes again with its services, which recsetup resumes.
			const chosen = services ?? installer.install.steps.boot?.result.services ?? [];
			const key = disk.key_file && existsSync(disk.key_file) ? disk.key_file : null;
			const args = requestArgs(
				devices,
				chosen,
				serialOptions(liveCmdline()),
				{ slotBErase: null, bootUnfinished: false },
				key,
			);
			const record = (verified: boolean) => {
				const result: BootResult = {
					mode: devices.mode,
					slot_a: devices.mode === "ab" ? devices.slotA : null,
					slot_b: devices.mode === "ab" ? devices.slotB : null,
					root_device: devices.mode === "mutable" ? devices.rootDevice : null,
					services: chosen,
					verified,
				};
				const saved = saveBootStep(result);
				if (saved.kind === "failed") context.say(`The step could not be saved: ${saved.message}`);
				installer.readInstall();
				return saved.kind === "ok";
			};
			record(false);
			const result = await context.exec(bootApply(target, args), {
				quiet: true,
				onErrLine: followSteps(context),
			});
			const applied = keepBootLog(result, toBootApply(result));
			if (applied.kind !== "ok")
				return applied.kind === "failed" ? sayFailure(context, applied.failure) : false;
			for (const warning of applied.value.warnings) context.say(`Warning: ${warning}`);
			if (devices.mode === "ab") {
				const verify = toVerify(await context.exec(verifyCommand(target), { quiet: true }));
				if (verify.kind !== "ok")
					return verify.kind === "failed" ? sayFailure(context, verify.failure) : false;
			}
			if (!record(true)) return false;
			context.say("Done. The boot loader is installed and the installation is checked.");
			return true;
		},
	);
}

/** Unmounts as the guide says, and reboots once the agent has its answer. */
export function reboot(installer: Installer, disk: DiskResult, why: string): Run {
	return installer.start(
		{ tool: "reboot", title: "Reboot the computer", why, stage: null, mustFinish: true },
		async (context) => {
			const line = (command: string) =>
				context.exec(["/bin/bash", "-c", command], { shown: command });
			await line("sync");
			for (const command of commands.unmount(disk)) {
				const result = await line(command);
				if (result.exitCode !== 0) {
					context.say("Not rebooted: see what holds the mount, then call reboot again.");
					return false;
				}
			}
			context.say("Unmounted. The computer reboots now; this server goes with it.");
			installer.setRebooting();
			setTimeout(() => void context.exec([commands.reboot()]), 2000);
			return true;
		},
	);
}

export function command(
	installer: Installer,
	text: string,
	input: string | null,
	limitSeconds: number,
	why: string,
): Run {
	return installer.start(
		{
			tool: "run_command",
			title: `$ ${text.split("\n")[0]}`,
			why,
			stage: null,
			mustFinish: false,
		},
		async (context) => {
			let stopped = false;
			const timer = setTimeout(() => {
				stopped = true;
				stopCommands();
			}, limitSeconds * 1000);
			// A session of its own: nothing it starts can read from the person's keyboard.
			const result = await context.exec(["setsid", "/bin/bash", "-c", text], {
				shown: text,
				stdin: input ?? undefined,
				onLine: (line) => context.say(line),
			});
			clearTimeout(timer);
			if (stopped) context.say(`Stopped: it ran longer than ${limitSeconds} seconds.`);
			context.run.result.exit_status = result.exitCode;
			if (result.exitCode !== 0 && !stopped)
				context.say(`Exit status ${result.exitCode ?? "none"}`);
			return result.exitCode === 0;
		},
	);
}
