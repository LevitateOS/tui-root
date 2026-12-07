import type { Keymap } from "@levitate/tui-kit";

/** Keys on every page. */
export const MAIN_KEYS = [
	{ action: "move", keys: ["up", "k", "down", "j"], hint: "j/k", label: "page" },
	{ action: "go", keys: ["enter"], label: "go on" },
	{ action: "again", keys: ["r"], label: "ask recsetup again" },
	{ action: "quit", keys: ["q", "escape", "C-c"], hint: "q", label: "back" },
] as const satisfies Keymap;

/** Keys on the Services page: j/k move through the list (past its ends, to the pages
 * before and after), space ticks a service. */
export const SERVICE_KEYS = [
	{ action: "move", keys: ["up", "k", "down", "j"], hint: "j/k", label: "service" },
	{ action: "toggle", keys: ["space"], label: "start at boot" },
	{ action: "go", keys: ["enter"], label: "go on" },
	{ action: "quit", keys: ["q", "escape", "C-c"], hint: "q", label: "back" },
] as const satisfies Keymap;
