import type { Keymap } from "@levitate/tui-kit";

/** The work page. */
export const WORK_KEYS = [
	{
		action: "move",
		keys: ["down", "j", "up", "k"],
		back: ["up", "k"],
		hint: "j/k",
		label: "select",
	},
	{ action: "open", keys: ["enter"], label: "open" },
	{ action: "address", keys: ["u"], label: "address" },
	{ action: "quit", keys: ["q", "C-c"], hint: "q", label: "leave" },
] as const satisfies Keymap;

/** One activity entry. */
export const DETAIL_KEYS = [
	{
		action: "move",
		keys: ["down", "j", "up", "k"],
		back: ["up", "k"],
		hint: "j/k",
		label: "scroll",
	},
	{
		action: "page",
		keys: ["space", "pagedown", "b", "pageup"],
		back: ["b", "pageup"],
		hint: "space/b",
		label: "a page",
	},
	{ action: "back", keys: ["escape", "enter"], hint: "Esc", label: "back" },
	{ action: "quit", keys: ["q", "C-c"], hint: "q", label: "leave" },
] as const satisfies Keymap;

/** The address, before an agent has connected or asked for with u. */
export const CONNECT_KEYS = [
	{ action: "back", keys: ["escape", "u", "enter"], hint: "Esc", label: "back" },
	{ action: "quit", keys: ["q", "C-c"], hint: "q", label: "leave" },
] as const satisfies Keymap;

/** A password is being typed: every other key is part of it. */
export const PASSWORD_KEYS = [
	{ action: "next", keys: ["enter"], label: "next" },
	{ action: "erase", keys: ["backspace", "delete"], hint: "Bksp", label: "erase" },
	{ action: "decline", keys: ["escape", "C-c"], hint: "Esc", label: "refuse" },
] as const satisfies Keymap;

/** The recovery key is on the screen. */
export const RECOVERY_KEYS = [
	{ action: "done", keys: ["y"], label: "I have written it down" },
	{ action: "quit", keys: ["q", "C-c"], hint: "q", label: "leave" },
] as const satisfies Keymap;
