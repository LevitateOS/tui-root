/** The pages: the address to give the agent, the work as it happens, one entry of it, and
 * the two things only the person can do (a password, a recovery key). */
import { Box } from "ink";
import { useContext, type ReactNode } from "react";
import {
	BigFigure,
	CellGrid,
	CellRows,
	ContentWidth,
	Field,
	Heading,
	Panel,
	ProgressBar,
	textWidth,
	truncateLine,
	UiText,
	wrapRuns,
	type ColorIntent,
} from "@levitate/tui-kit";
import { shellQuote } from "@levitate/docs-content/install";
import type { Installer } from "../app/installer";
import { now } from "../app/clock";
import type { Entry, EntryState } from "../app/store";
import { nextStage, percent, STAGE_NAME, STAGES } from "../domain/progress";
import { cleanLine, cleanText, clockTime, duration } from "../domain/text";
import { sentences } from "./say";

/** One line, cut to the pane. */
function Line({
	text,
	intent = "text",
	bold = false,
}: {
	text: string;
	intent?: ColorIntent;
	bold?: boolean;
}): ReactNode {
	const width = useContext(ContentWidth);
	return (
		<Box height={1} flexShrink={0}>
			<UiText intent={intent} bold={bold}>
				{truncateLine(text, width) || " "}
			</UiText>
		</Box>
	);
}

const Blank = () => <Line text=" " />;

/** Text wrapped at spaces to `width`; a word longer than it is cut into lines. */
export function wrap(text: string, width: number): string[] {
	return text
		.split("\n")
		.flatMap((line) =>
			line
				? wrapRuns([{ text: line, intent: "text" }], Math.max(1, width)).map((runs) =>
						runs.map((run) => run.text).join(""),
					)
				: [""],
		);
}

export function connectUrls(addresses: string[], port: number, token: string): string[] {
	return addresses.map((address) => `http://${address}:${port}/${token}`);
}

export function ConnectPage({
	installer,
	urls,
	serverError,
}: {
	installer: Installer;
	urls: string[];
	serverError: string | null;
}): ReactNode {
	const width = useContext(ContentWidth);
	const system = installer.distro.osName;
	const name = `${installer.distro.id}-install`;
	if (serverError)
		return (
			<Box flexDirection="column">
				<Heading glyph="bang" tone="error" title="The server did not start" />
				{wrap(cleanLine(serverError), width).map((line, i) => (
					<Line key={i} text={line} intent="error" />
				))}
				<Blank />
				<Line text="Another agent-install may be running. Press q, then try" />
				<Line text="agent-install --port 7701" intent="highlight" />
			</Box>
		);
	const url = urls[0];
	if (!url)
		return (
			<Box flexDirection="column">
				<Heading glyph="bang" tone="warning" title="No network yet" />
				<Line text="Your agent reaches this computer over the network." />
				<Blank />
				<Line text="Plug in a cable, or for Wi-Fi press q and type:" />
				<Line text="  nmtui" intent="highlight" bold />
				<Line text="then start agent-install again." />
				<Blank />
				<Line text="Looking for a network every few seconds…" intent="dimText" />
			</Box>
		);
	const say = wrap(
		`“Connect to this MCP server and install ${system} on this computer with it:”`,
		width,
	);
	const claude = `claude mcp add --transport http ${name} \\`;
	const codex = `codex mcp add ${name} --url \\`;
	return (
		<Box flexDirection="column">
			<Heading
				title="Tell your agent"
				subtitle="The AI agent on your other computer, in the same network."
			/>
			{say.map((line, i) => (
				<Line key={i} text={line} />
			))}
			<Blank />
			<Panel edge="accent">
				<UiText bold>{url}</UiText>
			</Panel>
			{urls.length > 1 ? (
				<Line
					text={`Also: ${urls
						.slice(1)
						.map((u) => new URL(u).host)
						.join(", ")} (same path)`}
					intent="dimText"
				/>
			) : null}
			<Blank />
			<Line text="Claude Code" intent="subheading" bold />
			<Line text={claude} intent="highlight" />
			<Line text={`  ${shellQuote(url)}`} intent="highlight" />
			<Line text="Codex" intent="subheading" bold />
			<Line text={codex} intent="highlight" />
			<Line text={`  ${shellQuote(url)}`} intent="highlight" />
			<Blank />
			<Line text="Whoever has this address controls this computer." intent="warning" />
		</Box>
	);
}

const MARK: Record<EntryState, { mark: string; intent: ColorIntent }> = {
	running: { mark: "◐", intent: "warning" },
	ok: { mark: "✓", intent: "success" },
	failed: { mark: "✗", intent: "error" },
	cut: { mark: "✗", intent: "warning" },
};

/** The percentage three rows tall, with the bar and the stage beside it. */
function Percentage({ installer }: { installer: Installer }): ReactNode {
	const width = useContext(ContentWidth);
	const ready = percent(installer.install, installer.running());
	const next = nextStage(installer.install);
	const figure = `${ready}%`;
	// Six columns a glyph, the last five.
	const beside = Math.max(10, width - (figure.length * 6 - 1) - 3);
	const running = installer.current?.stage ?? null;
	const stage = running ?? next;
	const step = stage ? `${STAGE_NAME[stage]}, step ${STAGES.indexOf(stage) + 1} of 4` : "";
	return (
		<Box height={3} flexShrink={0}>
			<Box flexShrink={0}>
				<BigFigure text={figure} intent={ready === 100 ? "success" : "accent"} />
			</Box>
			<Box width={3} flexShrink={0} />
			<ContentWidth.Provider value={beside}>
				<Box flexDirection="column" width={beside}>
					<Line text="ready to reboot" bold />
					<ProgressBar fraction={ready / 100} tone={ready === 100 ? "success" : undefined} />
					<Line
						text={stage ? `${running ? "Now: " : "Next: "}${step}` : "Installed and checked"}
						intent="dimText"
					/>
				</Box>
			</ContentWidth.Provider>
		</Box>
	);
}

/** A small title with a rule to the edge, and something at its end. */
function Title({ text, end = "" }: { text: string; end?: string }): ReactNode {
	const width = useContext(ContentWidth);
	const grid = new CellGrid(width, 1, "contentBackground");
	const rule = width - textWidth(text) - 1 - (end ? textWidth(end) + 1 : 0);
	grid.put(0, 0, text, "subheading", undefined, true);
	grid.put(0, textWidth(text) + 1, "─".repeat(Math.max(0, rule)), "panelBorder");
	if (end) grid.put(0, width - textWidth(end), end, "dimText");
	return <CellRows grid={grid} />;
}

function since(ms: number): string {
	const seconds = Math.max(0, Math.round((now() - ms) / 1000));
	if (seconds < 60) return `${seconds} s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
	return `${Math.floor(seconds / 3600)} h`;
}

/** How many rows `Now` takes. */
function nowRows(installer: Installer): number {
	if (installer.current) return 4;
	return !installer.rebooting && failedLast(installer) ? 3 : 2;
}

function failedLast(installer: Installer): Entry | null {
	const last = installer.saved.entries.at(-1);
	return last?.state === "failed" || last?.state === "cut" ? last : null;
}

/** What is running, or that the agent is waited for. */
function Now({ installer }: { installer: Installer }): ReactNode {
	const run = installer.current;
	if (installer.rebooting)
		return (
			<>
				<Title text="Now" />
				<Line text="Rebooting. Take the installation medium out." intent="success" bold />
			</>
		);
	if (run)
		return (
			<>
				<Title text="Now" end={duration(now() - run.entry.startedAt)} />
				<Line text={run.entry.why || run.entry.title} bold />
				<Line text={run.command ? `$ ${run.command}` : run.entry.title} intent="highlight" />
				<Line text={run.detail || run.lastLine || "…"} intent="dimText" />
			</>
		);
	const failed = failedLast(installer);
	const done = nextStage(installer.install) === null;
	const call = installer.saved.lastCall;
	return (
		<>
			<Title text="Now" end={call === null ? "" : `last call ${since(call)} ago`} />
			<Line
				text={done ? "Installed and checked. Ready to reboot." : "Waiting for your agent"}
				intent={done ? "success" : "text"}
				bold
			/>
			{failed ? (
				<Line
					text={`${failed.state === "cut" ? "Cut off" : "Failed"}: ${failed.title} (Enter shows it)`}
					intent="error"
				/>
			) : null}
		</>
	);
}

/** The entries newest first: mark, time, what; the selected one a bar. */
function Activity({
	entries,
	selected,
	rows,
}: {
	entries: Entry[];
	selected: number;
	rows: number;
}): ReactNode {
	const width = useContext(ContentWidth);
	const first = Math.max(0, Math.min(selected - Math.floor(rows / 2), entries.length - rows));
	const grid = new CellGrid(width, rows, "contentBackground");
	entries.slice(first, first + rows).forEach((entry, row) => {
		const here = first + row === selected;
		const { mark, intent } = MARK[entry.state];
		if (here) grid.fill(row, 0, width, "raisedBackground");
		const back = here ? "raisedBackground" : undefined;
		grid.put(row, 1, mark, intent, back);
		grid.put(row, 3, clockTime(entry.startedAt), "dimText", back);
		// A change says why; a command without one is itself.
		const text =
			entry.tool === "read_guide" || !entry.why ? entry.title : `${entry.title} · ${entry.why}`;
		grid.put(
			row,
			10,
			truncateLine(cleanLine(text), width - 11),
			here ? "text" : "navItem",
			back,
			here,
		);
	});
	if (entries.length === 0) grid.put(0, 1, "Nothing read or run yet.", "dimText");
	return <CellRows grid={grid} />;
}

export function WorkPage({
	installer,
	selected,
	rows,
}: {
	installer: Installer;
	selected: number;
	rows: number;
}): ReactNode {
	const entries = installer.saved.entries.toReversed();
	const say = sentences(installer);
	const width = useContext(ContentWidth);
	const said = say.flatMap((line) => wrap(line, width)).slice(0, 3);
	// Percentage 3, Now, the sentences under their title, the activity's title, 3 blank rows.
	const list = Math.max(2, rows - 8 - nowRows(installer) - said.length);
	return (
		<Box flexDirection="column">
			<Percentage installer={installer} />
			<Blank />
			<Now installer={installer} />
			<Blank />
			<Title text="Say to your agent" />
			{said.map((line, i) => (
				<Line key={i} text={line} intent="highlight" />
			))}
			<Blank />
			<Title
				text="Activity"
				end={entries.length > list ? `${selected + 1} of ${entries.length}` : ""}
			/>
			<Activity entries={entries} selected={selected} rows={list} />
		</Box>
	);
}

/** Every line of one entry, wrapped to `width`. */
export function detailLines(
	entry: Entry,
	output: string,
	width: number,
): { text: string; intent: ColorIntent; bold?: boolean }[] {
	const lines: { text: string; intent: ColorIntent; bold?: boolean }[] = [];
	const add = (text: string, intent: ColorIntent = "text", bold = false) => {
		for (const line of wrap(text, width)) lines.push({ text: line, intent, bold });
	};
	const { mark, intent } = MARK[entry.state];
	const word = { running: "running", ok: "done", failed: "failed", cut: "cut off" }[entry.state];
	add(entry.title, "heading", true);
	add(
		`${mark} ${word} · started ${clockTime(entry.startedAt)} · ${duration((entry.endedAt ?? now()) - entry.startedAt)}`,
		intent,
	);
	if (entry.why) {
		add("");
		add("Why", "subheading", true);
		add(cleanText(entry.why));
	}
	add("");
	add(entry.commands.length > 1 ? "Commands" : "Command", "subheading", true);
	for (const command of entry.commands) add(`$ ${cleanText(command)}`, "highlight");
	add("");
	add("Output", "subheading", true);
	add(cleanText(output).trimEnd() || "(none)", "dimText");
	return lines;
}

export function DetailPage({
	lines,
	offset,
	rows,
}: {
	lines: ReturnType<typeof detailLines>;
	offset: number;
	rows: number;
}): ReactNode {
	return (
		<Box flexDirection="column">
			{lines.slice(offset, offset + rows).map((line, i) => (
				<Line key={i} text={line.text} intent={line.intent} bold={line.bold} />
			))}
		</Box>
	);
}

export function PasswordPage({
	label,
	typed,
	again,
	problem,
}: {
	label: string;
	typed: string;
	again: boolean;
	problem: string | null;
}): ReactNode {
	const width = useContext(ContentWidth);
	return (
		<Box flexDirection="column">
			<Heading
				glyph="bang"
				tone="warning"
				title="Your agent is waiting for you"
				subtitle="Type it here. Your agent never sees it."
			/>
			{wrap(again ? `Type it again: ${label}` : `Type ${label}`, width).map((line, i) => (
				<Line key={i} text={line} bold />
			))}
			<Blank />
			<Field label={again ? "Again" : "Password"} text={typed} width={width} secret />
			<Blank />
			{problem ? <Line text={problem} intent="warning" /> : null}
		</Box>
	);
}

export function RecoveryPage({ recovery }: { recovery: string }): ReactNode {
	const width = useContext(ContentWidth);
	return (
		<Box flexDirection="column">
			<Heading
				glyph="bang"
				tone="error"
				title="Write down the recovery key"
				subtitle="Shown only once. Your agent never sees it."
			/>
			<Panel edge="error">
				{wrap(cleanLine(recovery), width - 4).map((line, i) => (
					<UiText key={i} bold>
						{line}
					</UiText>
				))}
			</Panel>
			<Blank />
			{wrap(
				"It opens the disk if the passphrase is lost. Without both, the data is gone.",
				width,
			).map((line, i) => (
				<Line key={i} text={line} />
			))}
		</Box>
	);
}
