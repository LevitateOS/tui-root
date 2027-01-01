/** How far the install is: what the install state file and the running step prove. */
import type { InstallState } from "@levitate/install-state";

export const STAGES = ["disk", "base", "setup", "boot"] as const;
export type Stage = (typeof STAGES)[number];

/** Configuration is the heavy one: it downloads the software. */
export const WEIGHT: Record<Stage, number> = { disk: 10, base: 25, setup: 50, boot: 15 };

export const STAGE_NAME: Record<Stage, string> = {
	disk: "Disk",
	base: "Base system",
	setup: "Configuration",
	boot: "Boot",
};

/** The running step and how far its own progress says it is, 0..1. */
export type Running = { stage: Stage; fraction: number };

/** A recorded step counts; the boot step only once its result was verified. */
export function isDone(state: InstallState, stage: Stage): boolean {
	if (stage === "boot") return state.steps.boot?.result.verified === true;
	return state.steps[stage] !== undefined;
}

/** The first step not done; null when the computer is ready to reboot. */
export function nextStage(state: InstallState): Stage | null {
	return STAGES.find((stage) => !isDone(state, stage)) ?? null;
}

/** Ready to reboot, in percent. 100 only with every step done and the boot step verified. */
export function percent(state: InstallState, running: Running | null): number {
	let sum = 0;
	for (const stage of STAGES) {
		// A new disk layout replaces what was recorded, while it is being made.
		const done = isDone(state, stage) && running?.stage !== "disk";
		if (done) sum += WEIGHT[stage];
		else if (running?.stage === stage)
			sum += WEIGHT[stage] * Math.min(1, Math.max(0, running.fraction));
	}
	return nextStage(state) === null && !running ? 100 : Math.min(99, Math.floor(sum));
}
