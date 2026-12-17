import { useEffect, useLayoutEffect, useState } from "react";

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
/** The quiet after which to ask React whether it is done. Longer than Ink's render
 * throttle (33 ms), so a frame still due is written before the mark. */
const QUIET_MS = 100;

let keys = 0;
let commands = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let rounds = 0;
/** The round React was asked in; null once something was typed or drawn since. */
let asked: number | null = null;
let ask: ((round: number) => void) | undefined;

function activity(): void {
	if (!ENABLED) return;
	asked = null;
	clearTimeout(timer);
	timer = setTimeout(() => {
		if (!ask) return; // Between two screens; the next one starts its own wait.
		asked = ++rounds;
		ask(asked);
	}, QUIET_MS);
}

/**
 * Asks React whether it is done. Quiet alone does not say so: a state change waits in
 * React's queue until its turn, and when the app was held up (a file written to a busy
 * disk) the timer is overdue and runs first. So the mark waits for an update of this
 * component, queued behind every change made before it and committed with or after them.
 * If the screen changed in that commit, `noteRender` has ended the quiet and it starts
 * again; the answer to a round asked before that does not count. Sits beside the screen,
 * outside its Profiler, and draws nothing.
 */
function Probe(): null {
	const [round, setRound] = useState(0);
	useLayoutEffect(() => {
		ask = setRound;
		return () => {
			ask = undefined;
		};
	}, []);
	useEffect(() => {
		if (round !== asked) return;
		asked = null;
		process.stdout.write(`\x1b]7771;${keys};${commands}\x07`);
	}, [round]);
	return null;
}

/** The probe, when a driver asked for marks. */
export const IdleProbe = ENABLED ? Probe : () => null;

/** A keypress arrived. */
export function noteKey(): void {
	keys++;
	activity();
}

/** React committed a change of the screen. */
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

/** Starts the wait for the first mark, once the first screen is up. */
export function noteStart(): void {
	activity();
}
