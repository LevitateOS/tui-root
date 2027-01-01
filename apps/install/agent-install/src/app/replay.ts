/** `AGENT_INSTALL_REPLAY=FILE`: makes the calls listed in FILE, as an agent would, so that a
 * story shows a run, a password question or a failure against the stand-ins. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { statePath } from "@levitate/install-state";
import type { Installer } from "./installer";
import { callTool } from "./tools";

type Replay = {
	client: string;
	/** Written as the install state file when there is none yet. */
	install_state?: unknown;
	calls: { tool: string; args: Record<string, unknown> }[];
};

export async function replay(installer: Installer, path: string): Promise<void> {
	const script = JSON.parse(readFileSync(path, "utf8")) as Replay;
	if (script.install_state && !existsSync(statePath()))
		writeFileSync(statePath(), JSON.stringify(script.install_state), { mode: 0o600 });
	installer.readInstall();
	installer.heard(script.client);
	for (const call of script.calls) await callTool(installer, call.tool, call.args);
}
