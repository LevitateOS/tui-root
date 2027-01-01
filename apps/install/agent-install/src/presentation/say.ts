/** One or two sentences to say to the agent, for where the install is. */
import { EXAMPLE_SETUP } from "@levitate/docs-content/install";
import { formatBytes } from "@levitate/tui-kit";
import { nextStage } from "../domain/progress";
import { cleanLine } from "../domain/text";
import type { Installer } from "../app/installer";

export function sentences(installer: Installer): string[] {
	const system = installer.distro.osName;
	if (installer.rebooting) return ["Nothing: the computer is rebooting."];
	if (installer.question) return ["Nothing yet: this screen needs you first."];
	if (installer.current) return ["Nothing now: it is working."];
	if (nextStage(installer.install) === null) return ["“Reboot the computer.”"];
	const last = installer.saved.entries.at(-1);
	if (last?.state === "failed" || last?.state === "cut")
		return ["“Look at what went wrong, fix it and go on.”"];
	switch (nextStage(installer.install)) {
		case "disk": {
			const [first, ...others] = installer.disks;
			if (!first) return [`“Which disks do you see? Help me pick one for ${system}.”`];
			const name = (disk: typeof first) =>
				`${disk.path} (${formatBytes(disk.size_bytes)} ${cleanLine(disk.model, 30)})`;
			const windows = installer.disks.find((disk) => disk.windows);
			if (windows)
				return [
					`“Keep Windows on ${windows.path} and install ${system} beside it.”`,
					`or “Erase ${name(windows)} and install ${system}.”`,
				];
			return [
				others.length
					? `“Install ${system} on ${name(first)}. Leave the other disks alone.”`
					: `“Erase ${name(first)} and install ${system}.”`,
			];
		}
		case "base":
			return ["“Copy the system onto the disk.”"];
		case "setup":
			return [
				`“My user name is ${EXAMPLE_SETUP.user}, time zone ${EXAMPLE_SETUP.timezone}, language English, computer name ${installer.distro.id}-pc.”`,
			];
		case "boot":
			return ["“Make the computer start from the disk.”"];
		default:
			return [];
	}
}
