#!/usr/bin/env bun
import manifest from "../package.json";
import { brandOf, distroOfOsRelease } from "@levitate/docs-content/brand";
import { brandTheme, readOsRelease, runApp } from "@levitate/tui-kit";
import { DEFAULT_INSTALL_MODE, INSTALL_MODES, type InstallMode } from "./generated/recpart";
import { removePassphraseFile } from "./app/passphrase-file";
import { DiskPlanScreen } from "./presentation/disk-plan-screen";
import {
	CONFIRM_KEYS,
	CONTENT_KEYS,
	DISK_KEYS,
	ENCRYPT_KEYS,
	ENCRYPT_PICK_KEYS,
	GLOBAL_KEYS,
	CHOICE_KEYS,
	KEY_SAVED_KEYS,
	PICK_KEYS,
	PARTITION_KEYS,
	TEXT_KEYS,
	NAV_KEYS,
} from "./presentation/keymap";

runApp({
	name: "disk-plan",
	summary: manifest.description,
	// The running system is the distro: its colours.
	theme: brandTheme(brandOf(distroOfOsRelease(readOsRelease()))),
	flags: [
		{ name: "disk", value: "DEVICE", help: "target disk (default: choose from recpart's list)" },
		{
			name: "mode",
			value: "MODE",
			choices: INSTALL_MODES,
			help: `install mode (default ${DEFAULT_INSTALL_MODE}): ${INSTALL_MODES.join(", ")}`,
		},
		{
			name: "all",
			help: "list every disk, loop devices included, and let the installer medium be chosen",
		},
	],
	keys: [
		{ title: "Keys (every page)", keymap: GLOBAL_KEYS },
		{ title: "Keys (page list focused)", keymap: NAV_KEYS },
		{
			title: "Keys (page content focused)",
			keymap: [...CONTENT_KEYS, ...DISK_KEYS, ...PICK_KEYS],
		},
		{ title: "Keys (partition editor)", keymap: PARTITION_KEYS },
		{ title: "Keys (editor asks to choose)", keymap: CHOICE_KEYS },
		{ title: "Keys (editor asks for a size or name)", keymap: TEXT_KEYS },
		{
			title: "Keys (destructive-confirm page; other typing goes into the token)",
			keymap: CONFIRM_KEYS,
		},
		{
			title: "Keys (encryption page; other typing goes into the passphrase)",
			keymap: [...ENCRYPT_KEYS, ...ENCRYPT_PICK_KEYS],
		},
		{
			title: "Keys (recovery key question; q, Esc and Ctrl-C ask it before leaving)",
			keymap: KEY_SAVED_KEYS,
		},
	],
	run: (args) => {
		// What a killed run left.
		removePassphraseFile();
		return (
			<DiskPlanScreen
				disk={typeof args.disk === "string" ? args.disk : ""}
				mode={(args.mode as InstallMode | undefined) ?? DEFAULT_INSTALL_MODE}
				all={args.all === true}
			/>
		);
	},
});
