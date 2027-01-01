/** The screen: keys, the rail and the frame around the pages. */
import { useApp } from "ink";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import {
	AppShell,
	ContentWidth,
	fitFooter,
	keymapStatusSegments,
	shortDevice,
	StepPath,
	textStatusSegment,
	useKeymap,
	useShellLayout,
	useTuiViewport,
	type PageAction,
	type PageNote,
	type PathState,
	type PathStep,
	type Progress,
} from "@levitate/tui-kit";
import type { Installer } from "../app/installer";
import { addresses } from "../app/network";
import { now } from "../app/clock";
import { stopCommands } from "../app/processes";
import { isDone, nextStage, STAGE_NAME, STAGES, type Stage } from "../domain/progress";
import { cleanLine } from "../domain/text";
import { CONNECT_KEYS, DETAIL_KEYS, PASSWORD_KEYS, RECOVERY_KEYS, WORK_KEYS } from "./keymap";
import {
	ConnectPage,
	connectUrls,
	DetailPage,
	detailLines,
	PasswordPage,
	RecoveryPage,
	WorkPage,
} from "./pages";

/** A password with fewer characters is weak: the screen says so. */
const SHORT = 8;

export function AgentScreen({
	installer,
	port,
	serverError,
}: {
	installer: Installer;
	/** The port in the URL. */
	port: number;
	serverError: string | null;
}): ReactNode {
	const { exit } = useApp();
	const { columns } = useTuiViewport();
	const shell = useShellLayout({
		navWidth: columns < 110 ? 22 : 28,
		navFlush: true,
		steps: true,
		action: true,
	});
	useSyncExternalStore(installer.subscribe, () => installer.version);
	const [found, setFound] = useState(addresses);
	const [, setTick] = useState(now);
	const [showAddress, setShowAddress] = useState(false);
	const [selected, setSelected] = useState<number | null>(null);
	const [opened, setOpened] = useState<number | null>(null);
	const [offset, setOffset] = useState(0);
	const [notice, setNotice] = useState<string | null>(null);
	const [armed, setArmed] = useState(false);

	useEffect(() => {
		void installer.readDisks();
		let seconds = 0;
		const timer = setInterval(() => {
			seconds += 1;
			installer.readInstall();
			setTick(now());
			if (seconds % 3 === 0) {
				const next = addresses();
				setFound((old) => (old.join() === next.join() ? old : next));
			}
		}, 1000);
		return () => clearInterval(timer);
	}, [installer]);

	const { saved, current, question } = installer;
	const connected = saved.lastCall !== null;
	const connect = !connected || showAddress;
	const entries = saved.entries.toReversed();
	// The selection stays on its entry as new ones arrive; without one it is the newest.
	const index = Math.max(
		0,
		entries.findIndex((entry) => entry.id === selected),
	);
	const entry = opened === null ? null : installer.entry(opened);

	// A new question takes the screen; what was half typed for an earlier one goes.
	const [typed, setTyped] = useState("");
	const [first, setFirst] = useState<string | null>(null);
	const [given, setGiven] = useState<Record<string, string>>({});
	const [problem, setProblem] = useState<string | null>(null);
	const reset = () => {
		setTyped("");
		setFirst(null);
		setGiven({});
		setProblem(null);
	};
	useEffect(reset, [question]);
	const wanted =
		question?.kind === "password" ? question.wanted.find((each) => !(each.id in given)) : undefined;

	const quit = () => {
		if (current?.mustFinish)
			return setNotice("this step can't be stopped half-way; wait for it to finish");
		if (current && !armed) {
			setArmed(true);
			return setNotice(
				`${current.entry.title} is still running; q again leaves, and it stops part-way`,
			);
		}
		if (current) stopCommands();
		exit();
	};
	useEffect(() => {
		setArmed(false);
		setNotice(null);
	}, [current]);

	const page = question?.kind ?? (entry ? "detail" : connect ? "connect" : "work");

	useKeymap(
		WORK_KEYS,
		{
			move: (key) => {
				const step = key === "up" || key === "k" ? -1 : 1;
				const next = entries[Math.min(entries.length - 1, Math.max(0, index + step))];
				if (next) setSelected(next === entries[0] ? null : next.id);
			},
			open: () => {
				const chosen = entries[index];
				if (!chosen) return;
				setOpened(chosen.id);
				setOffset(0);
			},
			address: () => setShowAddress(true),
			quit,
		},
		{ active: page === "work" },
	);
	useKeymap(
		CONNECT_KEYS,
		{ back: () => setShowAddress(false), quit },
		{ active: page === "connect" },
	);

	const detail = useMemo(
		() =>
			entry
				? detailLines(
						entry,
						installer.runById(entry.id)?.output ?? entry.output,
						shell.content.textColumns,
					)
				: [],
		[entry, installer.version, shell.content.textColumns],
	);
	const detailRows = shell.content.textRows;
	const maxOffset = Math.max(0, detail.length - detailRows);
	const scroll = (by: number) => setOffset(Math.min(maxOffset, Math.max(0, offset + by)));
	useKeymap(
		DETAIL_KEYS,
		{
			move: (key) => scroll(key === "up" || key === "k" ? -1 : 1),
			page: (key) => scroll((key === "b" || key === "pageup" ? -1 : 1) * (detailRows - 2)),
			back: () => setOpened(null),
			quit,
		},
		{ active: page === "detail" },
	);

	useKeymap(
		PASSWORD_KEYS,
		{
			next: () => {
				if (question?.kind !== "password" || !wanted) return;
				if (first === null) {
					if (typed.length < wanted.min)
						return setProblem(
							wanted.min > 1 ? `At least ${wanted.min} characters.` : "Type a password first.",
						);
					setFirst(typed);
					setTyped("");
					return setProblem(
						typed.length < SHORT ? `Short: under ${SHORT} characters is easy to guess.` : null,
					);
				}
				if (typed !== first) {
					setFirst(null);
					setTyped("");
					return setProblem("They differ. Type it again from the start.");
				}
				const all = { ...given, [wanted.id]: typed };
				setTyped("");
				setFirst(null);
				setProblem(null);
				if (question.wanted.every((each) => each.id in all)) {
					setGiven({});
					question.answer(all);
				} else setGiven(all);
			},
			erase: () => setTyped((text) => [...text].slice(0, -1).join("")),
			decline: () => {
				reset();
				if (question?.kind === "password") question.answer(null);
			},
		},
		{
			active: page === "password",
			// eslint-disable-next-line no-control-regex
			onText: (text) => setTyped((old) => old + text.replace(/[\x00-\x1f\x7f]/g, "")),
		},
	);
	useKeymap(
		RECOVERY_KEYS,
		{
			done: () => {
				setNotice(null);
				if (question?.kind === "recovery") question.answer();
			},
			quit: () => setNotice("write the recovery key down first, then press y"),
		},
		{ active: page === "recovery" },
	);

	const keys =
		page === "password"
			? PASSWORD_KEYS
			: page === "recovery"
				? RECOVERY_KEYS
				: page === "detail"
					? DETAIL_KEYS
					: page === "connect"
						? connected
							? CONNECT_KEYS
							: CONNECT_KEYS.filter((k) => k.action === "quit")
						: WORK_KEYS;
	const client = saved.client ? cleanLine(saved.client, 24) : "agent";
	const layout = fitFooter(shell, [
		...keymapStatusSegments(keys),
		...(notice ? [textStatusSegment("notice", notice, "warning")] : []),
		...(installer.installError
			? [textStatusSegment("install", installer.installError, "error")]
			: []),
		...(installer.saveError ? [textStatusSegment("save", "history is not saved", "warning")] : []),
		textStatusSegment(
			"client",
			connected ? `● ${client} connected` : "○ no agent connected",
			connected ? "success" : "navHeading",
			false,
			true,
		),
	]);

	const action: PageAction | PageNote =
		page === "password"
			? { label: "YOU: type the password, then press", key: "Enter" }
			: page === "recovery"
				? { label: "YOU: write it down, then press", key: "y" }
				: page === "detail"
					? { note: maxOffset > offset ? "more below" : "end" }
					: page === "connect"
						? connected
							? { note: "your agent is connected; Esc goes back" }
							: {
									note: serverError
										? "not listening"
										: found.length
											? "waiting for your agent to connect…"
											: "no network",
								}
						: installer.rebooting
							? { note: "rebooting" }
							: current
								? { note: "your agent is working; nothing to press", intent: "warning" }
								: { note: "talk to your agent on your other computer" };

	const content =
		question?.kind === "password" && wanted ? (
			<PasswordPage label={wanted.label} typed={typed} again={first !== null} problem={problem} />
		) : question?.kind === "recovery" ? (
			<RecoveryPage recovery={question.key} />
		) : page === "detail" ? (
			<DetailPage
				lines={detail}
				offset={Math.min(offset, maxOffset)}
				rows={layout.content.textRows}
			/>
		) : page === "connect" ? (
			<ConnectPage
				installer={installer}
				urls={connectUrls(found, port, saved.token)}
				serverError={serverError}
			/>
		) : (
			<WorkPage installer={installer} selected={index} rows={layout.content.textRows} />
		);

	return (
		<ContentWidth.Provider value={layout.content.textColumns}>
			<AppShell
				layout={layout}
				focus="content"
				navTitle="Agent install"
				nav={
					<StepPath
						steps={railSteps(installer, connected)}
						selected={hereRow(installer, connected)}
						width={(layout.nav ?? layout.content).textColumns}
						rows={(layout.nav ?? layout.content).textRows}
					/>
				}
				contentTitle={installer.distro.osName}
				progress={progress(installer, connected)}
				action={action}
				content={content}
			/>
		</ContentWidth.Provider>
	);
}

/** The rail's row the install is at. */
function hereRow(installer: Installer, connected: boolean): string {
	if (!connected) return "connect";
	if (installer.rebooting) return "reboot";
	return installer.current?.stage ?? nextStage(installer.install) ?? "reboot";
}

function stageState(installer: Installer, stage: Stage, connected: boolean): PathState {
	const run = installer.current;
	if (run?.stage === stage) return "running";
	if (isDone(installer.install, stage)) return "done";
	if (nextStage(installer.install) !== stage) return "waiting";
	const last = installer.saved.entries.findLast((entry) => entry.tool === TOOL[stage]);
	if (last?.state === "failed" || last?.state === "cut") return "failed";
	return connected ? "ready" : "waiting";
}

const TOOL: Record<Stage, string> = {
	disk: "partition",
	base: "copy_system",
	setup: "configure",
	boot: "install_boot",
};

/** What a finished step left, short enough for the end of its row. */
function railValue(installer: Installer, stage: Stage): string {
	const { disk, setup } = installer.install.steps;
	if (!isDone(installer.install, stage)) return "";
	if (stage === "disk") return shortDevice(disk!.result.disk);
	if (stage === "setup") return setup!.result.user ?? "";
	return "";
}

function railSteps(installer: Installer, connected: boolean): PathStep[] {
	const ready = nextStage(installer.install) === null;
	return [
		{ id: "connect", label: "Connect", state: connected ? "done" : "ready" },
		...STAGES.map((stage) => ({
			id: stage,
			label: STAGE_NAME[stage],
			state: stageState(installer, stage, connected),
			value: cleanLine(railValue(installer, stage), 20),
		})),
		{
			id: "reboot",
			label: "Reboot",
			state: installer.rebooting ? "running" : ready ? "ready" : "waiting",
		},
	];
}

/** The line under the band: connecting, the four steps and the reboot. */
function progress(installer: Installer, connected: boolean): Progress {
	const open = STAGES.findIndex((stage) => !isDone(installer.install, stage));
	const done = connected ? 1 + (open < 0 ? STAGES.length : open) : 0;
	return { total: STAGES.length + 2, done, current: done };
}
