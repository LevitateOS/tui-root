#!/usr/bin/env bun
import { existsSync } from "node:fs";
import manifest from "../package.json";
import { brandOf, distroOfOsRelease } from "@levitate/docs-content/brand";
import { brandTheme, readOsRelease, runApp, UsageError } from "@levitate/tui-kit";
import { findTarget, liveCmdline } from "./app/runner";
import { serialOptions, typedCommand, type Overrides } from "./domain/boot";
import { MAIN_KEYS, SERVICE_KEYS } from "./presentation/keymap";
import { BootScreen } from "./presentation/boot-screen";

const text = (value: string | true | undefined) => (typeof value === "string" ? value : "");

runApp({
	name: "boot-setup",
	summary: manifest.description,
	// The running system is the distro: its colours.
	theme: brandTheme(brandOf(distroOfOsRelease(readOsRelease()))),
	flags: [
		{
			name: "target",
			value: "PATH",
			help: "where the new system is mounted (default: the disk step's target, else /mnt)",
		},
		{
			name: "slot-a",
			value: "DEV",
			help: "A/B root A, when no disk step is recorded (the device recpart apply reported)",
		},
		{ name: "slot-b", value: "DEV", help: "A/B root B, with --slot-a" },
		{
			name: "root-device",
			value: "DEV",
			help: "the mutable root, when no disk step is recorded",
		},
		{
			name: "slot-b-erase",
			value: "PARTUUID",
			help: "erase a root B that recsetup's root B check refuses (its exact PARTUUID, from the refusal)",
		},
		{
			name: "boot-unfinished",
			help: "install the boot loader although the configuration did not finish (configure the booted system after)",
		},
		{
			name: "print-command",
			help: "print the filled-in boot command and exit, for typing it yourself",
		},
	],
	notes: [
		"The devices come from the disk step's record in the install state file (INSTALL_STATE, default /run/install/state.json); --slot-a/--slot-b or --root-device replace them.",
	],
	keys: [
		{ title: "Keys", keymap: MAIN_KEYS },
		{ title: "Keys (Services page)", keymap: SERVICE_KEYS },
	],
	run: (args) => {
		const found = findTarget({
			target: text(args.target),
			slotA: text(args["slot-a"]),
			slotB: text(args["slot-b"]),
			rootDevice: text(args["root-device"]),
		});
		const overrides: Overrides = {
			slotBErase: text(args["slot-b-erase"]) || null,
			bootUnfinished: args["boot-unfinished"] === true,
		};
		if (args["print-command"] === true) {
			if (!found.target) throw new UsageError(found.error ?? "no boot devices");
			console.log(
				typedCommand(
					found.target,
					found.target.earlierServices ?? [],
					serialOptions(liveCmdline()),
					overrides,
					found.target.disk?.key_file && existsSync(found.target.disk.key_file)
						? found.target.disk.key_file
						: null,
				),
			);
			return undefined;
		}
		return <BootScreen target={found.target} targetError={found.error} overrides={overrides} />;
	},
});
