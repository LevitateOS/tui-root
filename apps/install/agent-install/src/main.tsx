#!/usr/bin/env bun
import manifest from "../package.json";
import { brandOf, distroOfOsRelease } from "@levitate/docs-content/brand";
import { DISTROS } from "@levitate/docs-content/distros";
import { brandTheme, errorMessage, readOsRelease, runApp, UsageError } from "@levitate/tui-kit";
import { DEFAULT_PORT, serve } from "./app/http";
import { Installer } from "./app/installer";
import { replay } from "./app/replay";
import { storePath } from "./app/store";
import {
	CONNECT_KEYS,
	DETAIL_KEYS,
	PASSWORD_KEYS,
	RECOVERY_KEYS,
	WORK_KEYS,
} from "./presentation/keymap";
import { AgentScreen } from "./presentation/screen";

// The running system is the distro; a checkout on another system is LevitateOS.
const running = distroOfOsRelease(readOsRelease());
const distro = running ?? DISTROS.find((d) => d.id === "levitate")!;

runApp({
	name: "agent-install",
	summary: manifest.description,
	theme: brandTheme(brandOf(running)),
	flags: [{ name: "port", value: "PORT", help: `the port to listen on (default ${DEFAULT_PORT})` }],
	notes: [
		`While it runs it is an MCP server (Streamable HTTP) on the network, which gives whoever has the address on its screen root on this computer. It stops when you leave.`,
		`It shares the install state file with the other install apps (INSTALL_STATE) and keeps its address and history in ${storePath()} (AGENT_INSTALL_STATE).`,
	],
	keys: [
		{ title: "Keys (work page)", keymap: WORK_KEYS },
		{ title: "Keys (an entry opened)", keymap: DETAIL_KEYS },
		{ title: "Keys (address page)", keymap: CONNECT_KEYS },
		{ title: "Keys (password; other typing goes into it)", keymap: PASSWORD_KEYS },
		{ title: "Keys (recovery key)", keymap: RECOVERY_KEYS },
	],
	run: (args) => {
		const port = args.port === undefined ? DEFAULT_PORT : Number(args.port);
		if (!Number.isInteger(port) || port < 0 || port > 65535)
			throw new UsageError("--port must be a number from 0 to 65535");
		const installer = new Installer(distro);
		let serverError: string | null = null;
		if (process.stdin.isTTY && process.stdout.isTTY) {
			try {
				serve(installer, manifest.version, port);
			} catch (error) {
				serverError = errorMessage(error);
			}
			const script = process.env.AGENT_INSTALL_REPLAY;
			if (script) void replay(installer, script);
		}
		return (
			<AgentScreen installer={installer} port={port || DEFAULT_PORT} serverError={serverError} />
		);
	},
});
