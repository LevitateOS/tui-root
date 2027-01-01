import { readFileSync, readdirSync } from "node:fs";

/** Every process below this one. One change runs at a time, so these are its own. */
function descendants(): number[] {
	const parents = new Map<number, number[]>();
	for (const name of readdirSync("/proc")) {
		if (!/^\d+$/.test(name)) continue;
		try {
			const stat = readFileSync(`/proc/${name}/stat`, "utf8");
			const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
			parents.set(parent, [...(parents.get(parent) ?? []), Number(name)]);
		} catch {
			// Gone already.
		}
	}
	const found: number[] = [];
	const visit = (pid: number) => {
		for (const child of parents.get(pid) ?? []) {
			found.push(child);
			visit(child);
		}
	};
	visit(process.pid);
	return found;
}

/** Kills what the running command started. */
export function stopCommands(): void {
	for (const pid of descendants()) {
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// Gone already.
		}
	}
}
