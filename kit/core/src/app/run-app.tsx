import { render } from "ink";
import { Component, Profiler, type ReactElement, type ReactNode } from "react";
import { AppProvider } from "./app-provider";
import { changedCellsOnly } from "./changed-cells";
import { IdleProbe, noteRender, noteStart } from "../runtime/idle";
import { KeyboardProvider, keymapHelp, type Keymap } from "../runtime/keymap";
import { detectColorRuntime } from "../theme/colors";
import type { TuiTheme } from "../theme/tokens";
import { errorMessage } from "../utils/strings";

/** A command-line flag. Without `value` it is a switch; with it, it takes one argument. */
export type Flag = {
	name: string;
	alias?: string;
	/** Placeholder for the argument, e.g. "SLUG"; absent for a switch. */
	value?: string;
	choices?: readonly string[];
	help: string;
};

export type Args = Record<string, string | true | undefined>;

/** Bad command-line input: printed with a pointer to --help, exit status 2. */
export class UsageError extends Error {}

export type AppSpec = {
	/** The command name, as typed. */
	name: string;
	summary: string;
	flags?: readonly Flag[];
	/** Extra help paragraphs. */
	notes?: readonly string[];
	/** Key sections for --help, in order. */
	keys?: readonly { title: string; keymap: Keymap }[];
	/** The app's theme, or how to make it from the parsed flags (a distro they name). */
	theme: TuiTheme | ((args: Args) => TuiTheme);
	/**
	 * Builds the screen from the parsed flags, or returns undefined after printing
	 * something itself (a non-interactive flag). Throw `UsageError` for bad input.
	 * `carried` is what `afterExit` returned, when the screen is shown again.
	 */
	run: (args: Args, carried?: unknown) => ReactElement | undefined;
	/**
	 * Runs when the screen ends, before the process exits, with what the screen handed
	 * off (`useHandOff`; undefined when it just ended). An app that hands the terminal
	 * to another program runs it here. Returning a value shows the screen again, built
	 * by `run` with that value; returning undefined ends the app.
	 */
	afterExit?: (handedOff: unknown, args: Args) => unknown;
};

function helpText(spec: AppSpec): string {
	const flags = [...(spec.flags ?? []), { name: "help", alias: "h", help: "show this help" }];
	const names = flags.map(
		(flag) =>
			`${flag.alias ? `-${flag.alias}, ` : ""}--${flag.name}${"value" in flag && flag.value ? ` ${flag.value}` : ""}`,
	);
	const width = Math.max(...names.map((name) => name.length));
	const sections = [
		`${spec.name}: ${spec.summary}`,
		`Usage: ${spec.name} [flags]`,
		["Flags:", ...flags.map((flag, i) => `  ${names[i].padEnd(width)}  ${flag.help}`)].join("\n"),
		...(spec.notes ?? []),
		...(spec.keys ?? []).map((section) => `${section.title}:\n${keymapHelp(section.keymap)}`),
	];
	return sections.join("\n\n");
}

function parseArgs(spec: AppSpec, argv: readonly string[]): Args | "help" {
	const flags = spec.flags ?? [];
	const args: Args = {};
	for (let i = 0; i < argv.length; i += 1) {
		const [word, inline] = argv[i].startsWith("--")
			? argv[i].split(/=(.*)/s, 2)
			: [argv[i], undefined];
		if (word === "--help" || word === "-h") return "help";
		const flag = flags.find((f) => word === `--${f.name}` || (f.alias && word === `-${f.alias}`));
		if (!flag) throw new UsageError(`unknown argument '${argv[i]}'`);
		if (!flag.value) {
			if (inline !== undefined) throw new UsageError(`--${flag.name} takes no value`);
			args[flag.name] = true;
			continue;
		}
		const value = inline ?? argv[++i];
		if (value === undefined || value.length === 0) {
			throw new UsageError(`--${flag.name} needs a ${flag.value}`);
		}
		if (flag.choices && !flag.choices.includes(value)) {
			throw new UsageError(`--${flag.name} must be one of: ${flag.choices.join(", ")}`);
		}
		args[flag.name] = value;
	}
	return args;
}

/**
 * Records a render error, then rethrows it so Ink's own boundary shows it and ends
 * the app. (An error in the first frame unmounts Ink before `waitUntilExit` can be
 * awaited, so the exit status can't come from that promise.)
 */
class RecordCrash extends Component<{ onCrash: (error: Error) => void; children: ReactNode }> {
	state = { error: null as Error | null };
	static getDerivedStateFromError(error: Error) {
		return { error };
	}
	render() {
		if (this.state.error) {
			// Rethrowing means this boundary never commits, so record it here, not in componentDidCatch.
			this.props.onCrash(this.state.error);
			throw this.state.error;
		}
		return this.props.children;
	}
}

/**
 * The whole life of a TUI app: flags (and --help), the TTY check, providers, keys,
 * and exit status (0 done, 1 crashed with the stack on stderr, 2 bad usage or no terminal).
 */
export function runApp(spec: AppSpec, argv: readonly string[] = process.argv.slice(2)): void {
	const fail = (status: number, message: string): never => {
		console.error(`${spec.name}: ${message}`);
		process.exit(status);
	};
	let element: ReactElement | undefined;
	let args: Args = {};
	try {
		const parsed = parseArgs(spec, argv);
		if (parsed === "help") {
			console.log(helpText(spec));
			return;
		}
		args = parsed;
		element = spec.run(args);
	} catch (error) {
		if (error instanceof UsageError) fail(2, `${error.message} (see --help)`);
		fail(1, errorMessage(error));
	}
	if (!element) return;
	if (!process.stdin.isTTY || !process.stdout.isTTY) {
		fail(2, "needs a terminal on stdin and stdout");
	}
	let handedOff: unknown;
	let exitScreen: (() => void) | undefined;
	const app = {
		name: spec.name,
		theme: typeof spec.theme === "function" ? spec.theme(args) : spec.theme,
		colors: detectColorRuntime(process.env),
		handOff: (value: unknown) => {
			handedOff = value;
			exitScreen?.();
		},
	};
	let crash: Error | undefined;
	process.on("exit", () => {
		if (crash) {
			console.error(crash.stack ?? crash.message);
			process.exitCode = 1;
		}
	});
	const show = (screen: ReactElement) => {
		const instance = render(
			<AppProvider app={app}>
				<RecordCrash onCrash={(error) => (crash = error)}>
					<Profiler id="idle" onRender={noteRender}>
						<KeyboardProvider>{screen}</KeyboardProvider>
					</Profiler>
					<IdleProbe />
				</RecordCrash>
			</AppProvider>,
			// KeyboardProvider handles Ctrl-C, so a screen's quit binding can refuse it.
			{ stdout: changedCellsOnly(process.stdout), exitOnCtrlC: false },
		);
		noteStart();
		exitScreen = () => instance.unmount();
		instance.waitUntilExit().then(
			() => {
				const value = handedOff;
				handedOff = undefined;
				const carried = crash ? undefined : spec.afterExit?.(value, args);
				const again = carried === undefined ? undefined : spec.run(args, carried);
				if (again) show(again);
				else process.exit();
			},
			(error: unknown) => {
				// Ink ended with an error that bypassed RecordCrash: still a crash.
				console.error(`${spec.name}: ${errorMessage(error)}`);
				process.exit(1);
			},
		);
	};
	show(element);
}
