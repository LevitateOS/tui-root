import { spawnSync } from "node:child_process";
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
const SHOW_CURSOR = `${ESC}[?25h`;
/** What Ink writes around a frame, which leaves the cells and the cursor's place alone:
 * synchronized output on and off, the cursor hidden and shown. */
const AROUND = ["", `${ESC}[?2026h`, `${ESC}[?2026l`, `${ESC}[?25l`, SHOW_CURSOR];
/** Another program (the kernel, on a console) may write over the screen without this one
 * knowing. So whenever only changed cells were sent, every row is written again from top
 * to bottom, one row at a time this far apart: unseen on a good screen, a repair within
 * about a second (80x24) on a spoiled one, and a key typed meanwhile waits for one row. */
const REPAIR_ROW_MS = 50;
/** On a serial line slower than this many baud the rows are further apart: half as long
 * again as the line needs for one, so that they do not queue up before a key's own output.
 * A terminal that is no serial line says 38400. */
const SLOW_BAUD = 38_400;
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
let shown: { lines: Line[]; columns: number } | undefined;
/** The next frame is sent whole. */
let wholeNext = false;

function forgetScreen(): void {
	shown = undefined;
}

/**
 * Has the next frame sent whole, as Ink draws it. For after a command, as those are what
 * makes the kernel complain about a disk, and for a page where a wrong screen must not
 * last even a moment (called while it renders, so that each of its frames is whole).
 */
export function drawWhole(): void {
	wholeNext = true;
}

/** `out` for Ink, sending only the changed cells of a frame (see above). */
export function changedCellsOnly(out: NodeJS.WriteStream): NodeJS.WriteStream {
	forgetScreen();
	// An app that shows its screen again comes here again: listen once.
	out.off("resize", forgetScreen).on("resize", forgetScreen);
	process.off("SIGCONT", forgetScreen).on("SIGCONT", forgetScreen);

	const stty = spawnSync("stty", ["speed"], { stdio: ["inherit", "pipe", "ignore"] });
	const baud = Number(stty.stdout) || SLOW_BAUD;

	/** Puts the cursor where Ink's frame leaves it: just past the last cell, waiting to wrap
	 * when that is the terminal's last column. Only writing that cell again does that. */
	const drawEnd = (lines: readonly Line[]): string => {
		const last = lines[lines.length - 1]!;
		const end = last.cells.length;
		return drawCells(lines.length - 1, last, Math.max(0, end - 1), end);
	};

	/** The row the repair writes next, and how many are left: all of them again after each
	 * frame, so that it always goes once round after the last one. */
	let row = 0;
	let left = 0;
	const repairRow = () => {
		if (shown?.columns !== out.columns || shown.lines.length !== out.rows) left = 0;
		if (!shown || left === 0) return;
		row %= shown.lines.length;
		const { text, cells } = shown.lines[row]!;
		const erase = cells.length < shown.columns ? `${ESC}[K` : "";
		const data = `${ESC}[0m${ESC}[${row + 1};1H${erase}${text}${drawEnd(shown.lines)}`;
		out.write(data);
		row++;
		left--;
		// Ten bits a byte.
		const line = baud < SLOW_BAUD ? (1.5 * 10_000 * Buffer.byteLength(data)) / baud : 0;
		if (left > 0) setTimeout(repairRow, Math.max(REPAIR_ROW_MS, line)).unref();
	};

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
		shown = { lines, columns };
		const whole = wholeNext;
		wholeNext = false;
		if (whole || !before) return frame;
		if (left === 0) setTimeout(repairRow, REPAIR_ROW_MS).unref();
		left = rows;
		const changes = lines.map((line, row) => drawChanges(row, before.lines[row]!, line)).join("");
		if (!changes) return "";
		return changes + drawEnd(lines);
	};

	const write = (data: string | Uint8Array, ...rest: []): boolean => {
		// Ink shows the cursor when the screen ends: from then on the terminal is not ours.
		if (typeof data !== "string" || data === SHOW_CURSOR) forgetScreen();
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
