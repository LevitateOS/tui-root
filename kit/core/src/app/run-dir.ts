import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cleanups: (() => void)[] = [];

/**
 * Runs `clean` when the process ends, by exiting or by SIGINT, SIGTERM or SIGHUP. The kit
 * owns the app's lifecycle, so it owns the cleanup. (Nothing runs after SIGKILL.)
 */
export function atEnd(clean: () => void): void {
	cleanups.push(clean);
	if (cleanups.length > 1) return;
	process.on("exit", () => {
		for (const each of cleanups) each();
	});
	for (const [signal, number] of [
		["SIGINT", 2],
		["SIGTERM", 15],
		["SIGHUP", 1],
	] as const) {
		process.once(signal, () => process.exit(128 + number));
	}
}

let dir: string | undefined;

/**
 * This run's own temporary directory, made on first use and removed when the process
 * ends; apps put the files they hand their tools here.
 */
export function runDir(app: string): string {
	if (dir) return dir;
	const made = mkdtempSync(join(tmpdir(), `${app}-`));
	dir = made;
	atEnd(() => rmSync(made, { recursive: true, force: true }));
	return made;
}
