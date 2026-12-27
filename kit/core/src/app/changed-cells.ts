import { textWidth } from "../utils/strings";

/**
 * Ink redraws a screen as high as the terminal by clearing it and writing all of it,
 * about 7 KB a key at 80x24: over half a second on a 115200 baud serial console. The
 * stdout made here compares such a frame with the one on screen and sends only the cells
 * that changed. Everything else Ink writes goes through untouched, and so does the whole
 * frame whenever what is on screen is not known for sure.
 */

const ESC = "\x1b";
/** How Ink starts a frame drawn on a cleared screen (`clearTerminal` of ansi-escapes). */
const CLEAR = `${ESC}[2J${ESC}[3J${ESC}[H`;
/** What Ink writes around a frame, which leaves the cells and the cursor's place alone:
 * synchronized output on and off, the cursor hidden and shown. */
const AROUND = ["", `${ESC}[?2026h`, `${ESC}[?2026l`, `${ESC}[?25l`, `${ESC}[?25h`];
/** Another program (the kernel, on a console) may write over the screen without this one
 * knowing. So a frame this long after the last whole one is sent whole, which repairs it;
 * and so is the frame after a command ended (`forgetScreen`), as those are what makes the
 * kernel complain about a disk. */
const WHOLE_AFTER_MS = 30_000;
/** Moving the cursor costs about as many bytes as this many unchanged cells. */
const GAP = 8;

/** The styles each SGR code Ink writes ends. Two colours of the same kind replace each other. */
const ENDS: Record<string, readonly string[]> = {
	"22": ["1", "2"],
	"23": ["3"],
	"24": ["4"],
	"27": ["7"],
	"29": ["9"],
	"39": ["foreground"],
	"49": ["background"],
};
/** The SGR codes that start a style, by what they replace: a colour of the 16 (`TERM=linux`,
 * `vt220`), of the 256 or of 24 bits, or, for the rest, the code itself. */
const FOREGROUND = /^(3[0-7]|9[0-7]|38;5;\d+|38;2;\d+;\d+;\d+)$/;
const BACKGROUND = /^(4[0-7]|10[0-7]|48;5;\d+|48;2;\d+;\d+;\d+)$/;
const OTHER = /^[123479]$/;
/** Characters every terminal draws in one cell, where `textWidth` says so too. */
const ONE_CELL = /^[ -~\u00a1-\u00ac\u00ae-\u02ff\u2010-\u2027\u2030-\u205e\u2190-\u28ff]$/;

/** An SGR sequence (its code in the group) or one character. */
const PIECE = new RegExp(`${ESC}\\[([\\d;]*)m|.`, "gsu");

type Cell = {
	style: string;
	char: string;
	/** Where the character is in its line. */
	at: number;
};
type Line = { text: string; cells: readonly Cell[] };

/** The line's cells, or undefined when it has anything but one-cell characters and the
 * styles above, or does not end in the plain style. */
function parseLine(text: string): Line | undefined {
	const cells: Cell[] = [];
	const styles = new Map<string, string>();
	let style = "";
	for (const { 0: char, 1: code, index: at } of text.matchAll(PIECE)) {
		if (code === undefined) {
			if (!ONE_CELL.test(char) || (char > "~" && textWidth(char) !== 1)) return undefined;
			cells.push({ style, char, at });
			continue;
		}
		if (ENDS[code]) for (const ended of ENDS[code]) styles.delete(ended);
		else if (FOREGROUND.test(code)) styles.set("foreground", char);
		else if (BACKGROUND.test(code)) styles.set("background", char);
		else if (OTHER.test(code)) styles.set(code, char);
		else return undefined;
		style = [...styles.values()].sort().join("");
	}
	return style === "" ? { text, cells } : undefined;
}

/** Writes cells `from` up to `to` of row `row`, from and to the plain style. */
function drawCells(row: number, { text, cells }: Line, from: number, to: number): string {
	const first = cells[from];
	const move = `${ESC}[${row + 1};${from + 1}H`;
	if (!first) return move;
	return `${move}${first.style}${text.slice(first.at, cells[to]?.at)}${ESC}[0m`;
}

function drawChanges(row: number, before: Line, after: Line): string {
	if (before === after) return "";
	const { length } = after.cells;
	if (before.cells.length !== length) return `${ESC}[${row + 1};1H${ESC}[K${after.text}`;
	let out = "";
	let from = -1;
	let to = -1;
	after.cells.forEach((cell, i) => {
		const was = before.cells[i]!;
		if (cell.char === was.char && cell.style === was.style) return;
		if (from >= 0 && i - to > GAP) {
			out += drawCells(row, after, from, to);
			from = -1;
		}
		if (from < 0) from = i;
		to = i + 1;
	});
	return from < 0 ? "" : out + drawCells(row, after, from, to);
}

/** The frame on screen; undefined when that is not known. */
let shown: { lines: Line[]; columns: number; since: number } | undefined;

/** Has the next frame sent whole: something else may have changed the screen. */
export function forgetScreen(): void {
	shown = undefined;
}

/** `out` for Ink, sending only the changed cells of a frame (see above). */
export function changedCellsOnly(out: NodeJS.WriteStream): NodeJS.WriteStream {
	forgetScreen();
	// An app that shows its screen again comes here again: listen once.
	out.off("resize", forgetScreen).on("resize", forgetScreen);
	process.off("SIGCONT", forgetScreen).on("SIGCONT", forgetScreen);

	/** What to write to turn the screen into `frame`; `frame` itself when unsure. */
	const update = (frame: string): string => {
		const { columns, rows } = out;
		const before = shown?.columns === columns && shown.lines.length === rows ? shown : undefined;
		forgetScreen();
		if (!frame.startsWith(CLEAR)) return frame;
		const lines: Line[] = [];
		for (const [row, text] of frame.slice(CLEAR.length).split("\n").entries()) {
			const same = before?.lines[row];
			const line = same?.text === text ? same : parseLine(text);
			if (!line || line.cells.length > columns) return frame;
			lines.push(line);
		}
		if (lines.length !== rows) return frame;
		const now = performance.now();
		if (!before || now - before.since > WHOLE_AFTER_MS) {
			shown = { lines, columns, since: now };
			return frame;
		}
		shown = { lines, columns, since: before.since };
		const changes = lines.map((line, row) => drawChanges(row, before.lines[row]!, line)).join("");
		if (!changes) return "";
		// Ink's frame leaves the cursor just past the last cell, waiting to wrap when that is
		// the terminal's last column. Only writing that cell again brings it there.
		const last = lines[rows - 1]!;
		const end = last.cells.length;
		return changes + drawCells(rows - 1, last, Math.max(0, end - 1), end);
	};

	const write = (data: string | Uint8Array, ...rest: []): boolean => {
		if (typeof data !== "string") forgetScreen();
		else if (!AROUND.includes(data)) data = update(data);
		return out.write(data, ...rest);
	};
	return new Proxy(out, {
		get(target, name) {
			if (name === "write") return write;
			const value: unknown = Reflect.get(target, name, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}
