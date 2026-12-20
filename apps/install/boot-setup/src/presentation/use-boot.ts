/** The screen's state: the target, the services, and the runs so far. */
import { existsSync } from "node:fs";
import { useEffect, useRef, useState } from "react";
import { parseStepLine } from "@levitate/install-state";
import { runCommand, startCommand } from "@levitate/tui-kit";
import {
	applyCommand,
	inspectCommand,
	liveCmdline,
	planCommand,
	keepApplyLog,
	saveBootStep,
	toApply,
	toInspect,
	toPlan,
	toVerify,
	verifyCommand,
} from "../app/runner";
import {
	requestArgs,
	serialOptions,
	type Overrides,
	type Session,
	type Target,
} from "../domain/boot";

export type Boot = ReturnType<typeof useBoot>;

export function useBoot(target: Target | null, overrides: Overrides) {
	const [session, setSession] = useState<Session>({
		target,
		overrides,
		inspect: { kind: "idle" },
		services: target?.earlierServices ?? [],
		plan: { kind: "idle" },
		planned: target?.earlierServices ?? [],
		apply: { kind: "idle" },
		verify: { kind: "idle" },
		saved: null,
	});
	const [now, setNow] = useState(Date.now());
	// The serial console option is read once: the live system does not change it.
	const [options] = useState(() => serialOptions(liveCmdline()));
	// A ref, not state: two keys handled in one batch must not both start a run.
	const busy = useRef(false);
	const update = (change: Partial<Session>) => setSession((s) => ({ ...s, ...change }));

	const guard = (run: () => Promise<void>) => {
		if (busy.current) return false;
		busy.current = true;
		void run().finally(() => {
			busy.current = false;
		});
		return true;
	};

	// A key file the live session no longer has (rebooted since disk-plan
	// wiped /run) is dropped instead of emitted: `recab init` then refuses an
	// encrypted A/B install with its own clear "--disk-key" message, rather
	// than failing late on a ghost path.
	const args = (services: readonly string[]) => {
		const keyFile = target?.disk?.key_file ?? null;
		return target
			? requestArgs(
					target.devices,
					services,
					options,
					overrides,
					keyFile !== null && existsSync(keyFile) ? keyFile : null,
				)
			: [];
	};

	/** recsetup's plan of the request with `services`: the devices, the root B check, the
	 * steps, or recsetup's refusal (root B, an unfinished configuration). */
	const plan = (services: readonly string[] = session.services) =>
		target !== null &&
		guard(async () => {
			const argv = planCommand(target.path, args(services));
			update({ plan: { kind: "running", argv }, planned: services });
			update({ plan: toPlan(await runCommand(argv)) });
		});

	const start = () =>
		target !== null &&
		guard(async () => {
			const inspectArgv = inspectCommand(target.path);
			// A request sent earlier for these devices goes again as it was.
			const earlier = target.earlierServices ?? [];
			const planArgv = planCommand(target.path, args(earlier));
			update({
				inspect: { kind: "running", argv: inspectArgv },
				plan: { kind: "running", argv: planArgv },
				planned: earlier,
			});
			// Each shows as soon as it is there: services can be ticked while recsetup plans.
			await Promise.all([
				runCommand(inspectArgv).then((result) => update({ inspect: toInspect(result) })),
				runCommand(planArgv).then((result) => update({ plan: toPlan(result) })),
			]);
		});

	const toggle = (name: string) =>
		setSession((s) => ({
			...s,
			services: s.services.includes(name)
				? s.services.filter((n) => n !== name)
				: [...s.services, name],
		}));

	/** The request as reviewed; "Run again" sends exactly the same one, which recsetup
	 * resumes even after recab init saved its record. */
	const apply = () =>
		target !== null &&
		guard(async () => {
			const argv = applyCommand(target.path, args(session.planned));
			setNow(Date.now());
			update({
				apply: { kind: "running", argv, startedAt: Date.now(), step: null },
				verify: { kind: "idle" },
				saved: null,
			});
			const { devices } = target;
			const record = (verified: boolean) =>
				saveBootStep({
					mode: devices.mode,
					slot_a: devices.mode === "ab" ? devices.slotA : null,
					slot_b: devices.mode === "ab" ? devices.slotB : null,
					root_device: devices.mode === "mutable" ? devices.rootDevice : null,
					services: [...session.planned],
					verified,
				});
			// Recorded before it runs, unverified: an app started again after a crash or a
			// failure sends the same request, which recsetup resumes.
			record(false);
			const result = await startCommand(argv, {
				onErrLine: (line) => {
					const step = parseStepLine(line);
					if (step)
						setSession((s) =>
							s.apply.kind === "running" ? { ...s, apply: { ...s.apply, step } } : s,
						);
				},
			}).result;
			const applied = keepApplyLog(result, toApply(result));
			update({ apply: applied });
			if (applied.kind !== "ok") return;
			let verified = true;
			if (devices.mode === "ab") {
				const verifyArgv = verifyCommand(target.path);
				update({ verify: { kind: "running", argv: verifyArgv } });
				const verify = toVerify(await runCommand(verifyArgv));
				update({ verify });
				verified = verify.kind === "ok";
				if (!verified) return;
			}
			update({ saved: record(verified) });
		});

	useEffect(() => void start(), []);

	// The elapsed time ticks while the boot step runs.
	const applying = session.apply.kind === "running" || session.verify.kind === "running";
	useEffect(() => {
		if (!applying) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [applying]);

	const running = session.inspect.kind === "running" || session.plan.kind === "running" || applying;

	return { session, now, options, running, applying, plan, start, toggle, apply };
}
