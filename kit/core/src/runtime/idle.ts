/**
 * Tells a test driver when the app has dealt with everything typed so far.
 *
 * With `LEVITATE_TUI_IDLE=1` the app prints `ESC ] 7771 ; <keys> ; <commands> BEL` each
 * time nothing was drawn or typed for a moment: `<keys>` keypresses handled so far, and
 * `<commands>` commands still running (0: the app is idle). The terminal ignores it. A
 * driver types the next key once the mark says every key so far is handled and no
 * command runs, not after a guessed pause, so a slow machine cannot make it type to
 * the page before.
 */
const ENABLED = process.env.LEVITATE_TUI_IDLE === "1";
/** The quiet that counts as idle. */
const QUIET_MS = 100;
/** Then one more wait, longer than Ink's render throttle (33 ms): a frame still due is
 * written first, and work that wakes up meanwhile (a render, a command's result) ends
 * the idle. Timers run in the order they fall due, so a loaded machine only delays it.
 * (React work is seen at its commit: the Profiler in `runApp`.) */
const SETTLE_MS = 50;

let keys = 0;
let commands = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function activity(): void {
	if (!ENABLED) return;
	if (timer) clearTimeout(timer);
	timer = setTimeout(check, QUIET_MS);
}

function check(): void {
	timer = setTimeout(() => {
		timer = undefined;
		process.stdout.write(`\x1b]7771;${keys};${commands}\x07`);
	}, SETTLE_MS);
}

/** A keypress arrived. */
export function noteKey(): void {
	keys++;
	activity();
}

/** React committed, or Ink drew a frame. */
export function noteRender(): void {
	activity();
}

/** A command started; the returned function says it ended. */
export function noteCommand(): () => void {
	commands++;
	return () => {
		commands--;
		activity();
	};
}

/** Prints the first mark, once the first screen is up. */
export function noteStart(): void {
	activity();
}
