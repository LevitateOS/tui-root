import type { Keymap } from "@levitate/tui-kit";

/** Keys on every page. */
export const GLOBAL_KEYS = [
	{ action: "quit", keys: ["q", "escape", "C-c"], hint: "q", label: "quit" },
	{ action: "focus", keys: ["tab", "S-tab"], hint: "Tab", label: "switch pane" },
	{ action: "failure", keys: ["F"], label: "last failure" },
	{ action: "refresh", keys: ["R"], label: "read again" },
] as const satisfies Keymap;

/** Keys while the page list has focus. */
export const NAV_KEYS = [
	{
		action: "page",
		keys: ["down", "j", "right", "l", "up", "k", "left", "h"],
		hint: "j/k",
		label: "step",
	},
	{ action: "open", keys: ["enter"], label: "go on" },
] as const satisfies Keymap;

/** Keys while a page's content has focus. */
export const CONTENT_KEYS = [
	{ action: "next", keys: ["enter", "n"], label: "continue" },
	{ action: "back", keys: ["p"], label: "back" },
] as const satisfies Keymap;

/** Extra content keys on the target-disk page. */
export const DISK_KEYS = [
	{
		action: "move",
		keys: ["up", "k", "down", "j", "left", "h", "right", "l"],
		hint: "↑/↓",
		label: "select",
	},
] as const satisfies Keymap;

/** Keys on the two pages that choose one of two (the system, the disk's use). */
export const PICK_KEYS = [
	{
		action: "pick",
		keys: ["left", "h", "up", "k", "right", "l", "down", "j"],
		hint: "arrows/hjkl",
		label: "choose",
	},
] as const satisfies Keymap;

/** Of PICK_KEYS, the ones that pick the first choice. */
export const PICK_FIRST = new Set(["left", "h", "up", "k"]);

/** Choosing on the encryption page: only the arrows choose, since h/j/k/l type into
 * the passphrase while Encrypt is selected. For the footer and `--help`. */
export const ENCRYPT_PICK_KEYS = [
	{
		action: "pick",
		keys: ["left", "up", "right", "down"],
		hint: "arrows",
		label: "choose",
	},
] as const satisfies Keymap;

/** Keys on the partition editor page. */
export const PARTITION_KEYS = [
	{ action: "select", keys: ["up", "k", "down", "j"], hint: "↑/↓", label: "select" },
	{ action: "setup", keys: ["a"], label: "set up" },
	{ action: "room", keys: ["s"], label: "make room" },
	{ action: "create", keys: ["n"], label: "new" },
	{ action: "remove", keys: ["d"], label: "remove" },
	{ action: "resize", keys: ["r"], label: "resize" },
	{ action: "format", keys: ["f"], label: "format" },
	{ action: "role", keys: ["m"], label: "use as" },
	{ action: "clear", keys: ["x"], label: "leave" },
	{ action: "table", keys: ["W"], label: "new table" },
	{ action: "undo", keys: ["u"], label: "undo" },
	{ action: "reset", keys: ["U"], label: "undo all" },
	{ action: "next", keys: ["enter"], label: "go on" },
	{ action: "back", keys: ["p"], label: "back" },
] as const satisfies Keymap;

/** Keys while making room: the divider between a partition and the space it gives up;
 * typed text is how much room to make. */
export const ROOM_KEYS = [
	{ action: "step", keys: ["left", "h", "right", "l"], hint: "←/→", label: "more/less room" },
	{ action: "ends", keys: ["home", "end"], hint: "Home/End", label: "most/least room" },
	{ action: "accept", keys: ["enter"], label: "shrink it" },
	{ action: "erase", keys: ["backspace", "delete"], label: "erase" },
	{ action: "cancel", keys: ["escape"], label: "cancel" },
] as const satisfies Keymap;

/** Of ROOM_KEYS' steps, the ones that make more room. */
export const MORE_ROOM = new Set(["left", "h"]);

/** Keys while the editor asks to pick one of a list. */
export const CHOICE_KEYS = [
	{ action: "move", keys: ["up", "k", "down", "j"], hint: "↑/↓", label: "choose" },
	{ action: "accept", keys: ["enter"], label: "accept" },
	{ action: "cancel", keys: ["escape"], label: "cancel" },
] as const satisfies Keymap;

/** Keys while the editor asks for a size or a name; everything else typed goes in. */
export const TEXT_KEYS = [
	{ action: "accept", keys: ["enter"], label: "accept" },
	{ action: "erase", keys: ["backspace", "delete"], label: "erase" },
	{ action: "cancel", keys: ["escape"], label: "cancel" },
] as const satisfies Keymap;

/** Keys on the destructive-confirm page; everything else typed goes into the token. */
export const CONFIRM_KEYS = [
	{ action: "apply", keys: ["enter"], label: "write, once unlocked" },
	{ action: "erase", keys: ["backspace", "delete"], label: "erase" },
] as const satisfies Keymap;

/** Keys on the encryption page while it takes the passphrase; everything else typed
 * goes into the focused field. Enter moves to the second field, then goes on; Shift-Tab (or Esc)
 * goes back from the second field to the first. Changing the first empties the second. */
export const ENCRYPT_KEYS = [
	{ action: "accept", keys: ["enter"], label: "next field" },
	{ action: "erase", keys: ["backspace", "delete"], hint: "Bksp", label: "erase" },
	{ action: "first", keys: ["S-tab", "escape"], hint: "S-Tab", label: "back" },
] as const satisfies Keymap;

/** Keys on the Disk use page while it takes the root size (erase, A/B): digits and a point
 * are typed, Enter goes on. The arrows still choose; h/j/k/l and the rest are not keys here,
 * as on the encryption page. */
export const SIZE_KEYS = [
	{ action: "accept", keys: ["enter"], label: "go on" },
	{ action: "erase", keys: ["backspace", "delete"], label: "erase" },
	{ action: "focus", keys: ["tab", "S-tab"], hint: "Tab", label: "steps" },
] as const satisfies Keymap;

/** Keys while the recovery key's question is open: the key is not shown again and cannot be
 * recovered later, so every way out (q, Esc, Ctrl-C, the steps) asks first. */
export const KEY_SAVED_KEYS = [
	{ action: "written", keys: ["y"], label: "I wrote it down, go on" },
	{ action: "again", keys: ["n", "escape", "C-c"], hint: "n", label: "no, show the key again" },
] as const satisfies Keymap;
