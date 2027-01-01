/** Text from the agent or from a command's output, made safe for a terminal and cut to size. */

/** Escape sequences: CSI, OSC and the other string sequences, then any two-byte escape. */
const ESCAPES =
	// eslint-disable-next-line no-control-regex
	/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b[\]P_^X]|[\x90\x9d-\x9f])[\s\S]*?(?:\x07|\x1b\\|\x9c|$)|\x1b[\s\S]?/g;
/** Control characters (C0, DEL, C1) and the marks that reorder text on screen. */
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;

/** One line: no escapes or controls, tabs and line breaks as spaces. A carriage return
 * starts the line over, as on a terminal. */
export function cleanLine(text: string, max = 2000): string {
	const last = text.replace(/\r+$/, "").split("\r").at(-1) ?? "";
	return last
		.replace(ESCAPES, "")
		.replace(/[\t\n]/g, " ")
		.replace(CONTROLS, "")
		.slice(0, max);
}

/** Several lines, each cleaned. */
export function cleanText(text: string, max = 100_000): string {
	return text
		.slice(-max)
		.split("\n")
		.map((line) => cleanLine(line))
		.join("\n");
}

/** The last `bytes` bytes of `text`, and whether anything was cut off its start. */
export function tail(text: string, bytes: number): { text: string; cut: boolean } {
	const buffer = Buffer.from(text, "utf8");
	if (buffer.length <= bytes) return { text, cut: false };
	let start = buffer.length - bytes;
	// Not in the middle of a character.
	while (start < buffer.length && (buffer[start]! & 0xc0) === 0x80) start += 1;
	return { text: buffer.subarray(start).toString("utf8"), cut: true };
}

/** `m:ss`, or `h:mm:ss` past an hour. */
export function duration(ms: number): string {
	const total = Math.max(0, Math.round(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, "0");
	return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** The time of day, `14:05`. */
export function clockTime(ms: number): string {
	const at = new Date(ms);
	return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}
