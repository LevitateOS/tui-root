import { Box, useApp } from "ink";
import { useEffect, useState, type ReactNode } from "react";
import {
	AppShell,
	ContentWidth,
	fitFooter,
	HEADING_ROWS,
	keymapStatusSegments,
	PAGE_SCROLL_KEYS,
	StepPath,
	textStatusSegment,
	useKeymap,
	usePageHeight,
	usePageScroll,
	useShellLayout,
	useTuiViewport,
	type PathStep,
	type Progress,
} from "@levitate/tui-kit";
import {
	PAGE_IDS,
	PAGES,
	pageState,
	planIsCurrent,
	waitsFor,
	type Overrides,
	type PageId,
	type Session,
	type Target,
} from "../domain/boot";
import { MAIN_KEYS, SERVICE_KEYS } from "./keymap";
import { DevicesPage, DonePage, pageAction, ReviewPage, RunPage, ServicesPage } from "./pages";
import { useBoot } from "./use-boot";

/** The pages that are steps, in order; the rail numbers them. */
const STEP_PAGES = ["devices", "services", "review", "run"] as const satisfies readonly PageId[];

export function BootScreen({
	target,
	targetError,
	overrides,
}: {
	target: Target | null;
	targetError: string | null;
	overrides: Overrides;
}): ReactNode {
	const { exit } = useApp();
	const { columns } = useTuiViewport();
	const shell = useShellLayout({
		navWidth: columns < 110 ? 26 : 32,
		navFlush: true,
		steps: true,
		action: true,
	});
	const boot = useBoot(target, overrides);
	const { session } = boot;
	const [page, setPage] = useState<PageId>("devices");
	const [notice, setNotice] = useState<string | null>(null);
	const [service, setService] = useState(0);
	const go = (next: PageId) => {
		setPage(next);
		setNotice(null);
	};
	const move = (step: number) =>
		go(PAGE_IDS[Math.min(PAGE_IDS.length - 1, Math.max(0, PAGE_IDS.indexOf(page) + step))]!);

	// Once the step is recorded, the Done page says so.
	useEffect(() => {
		if (session.saved) go("done");
	}, [session.saved]);

	const serviceList = session.inspect.kind === "ok" ? session.inspect.value.choices.services : [];
	const busyNotice = () => setNotice("wait for the running step to finish");
	// Services ticked since the last plan are planned again where the request is shown and
	// sent, once nothing else runs.
	const replan =
		(page === "review" || page === "run") &&
		!boot.running &&
		session.apply.kind === "idle" &&
		!planIsCurrent(session);
	useEffect(() => {
		if (replan) boot.plan(session.services);
	}, [replan]);

	const enter = () => {
		setNotice(null);
		if (!target) return setNotice(targetError ?? "no boot devices");
		const waiting = waitsFor(session, page);
		// Going to the next page starts nothing, so it works while a command runs.
		if (page === "devices") {
			if (session.plan.kind === "failed")
				return setNotice("recsetup refuses the request; r asks again");
			return go("services");
		}
		if (page === "services") return go("review");
		if (page === "review" && session.apply.kind !== "idle") return go("run");
		if (boot.running) return busyNotice();
		if (page === "review") {
			if (waiting) return setNotice(`waits for ${waiting}`);
			go("run");
			return void boot.apply();
		}
		if (page === "run") {
			if (session.saved) return go("done");
			if (waiting) return setNotice(`waits for ${waiting}`);
			// Idle (not started), or Run again after a failure: the same request.
			return void boot.apply();
		}
		if (session.saved) return exit();
		setNotice("waits for the boot loader to be installed");
	};

	const quit = () =>
		boot.applying
			? setNotice("the boot step can't be stopped half-way; wait for it to finish")
			: exit();

	useKeymap(
		MAIN_KEYS,
		{
			move: (key) => move(key === "up" || key === "k" ? -1 : 1),
			go: enter,
			again: () => {
				if (boot.running) return busyNotice();
				if (session.apply.kind !== "idle")
					return setNotice("the request is sent; Run again is on the Run page");
				return void boot.plan(session.services);
			},
			quit,
		},
		{ active: page !== "services" },
	);
	useKeymap(
		SERVICE_KEYS,
		{
			move: (key) => {
				const up = key === "up" || key === "k";
				if (up && service === 0) return move(-1);
				if (!up && service >= serviceList.length - 1) return move(1);
				setService(service + (up ? -1 : 1));
			},
			toggle: () => {
				const chosen = serviceList[service];
				if (!chosen) return;
				if (session.apply.kind !== "idle") return setNotice("the request is sent already");
				if (chosen.enabled_in.length > 0) return setNotice(`${chosen.name} starts at boot already`);
				boot.toggle(chosen.name);
			},
			go: enter,
			quit,
		},
		{ active: page === "services" },
	);

	const keys = page === "services" ? SERVICE_KEYS : MAIN_KEYS;
	const pageHeight = usePageHeight(page);
	const scrollable = page !== "services" && pageHeight.height > shell.content.textRows - 2;
	const layout = fitFooter(shell, [
		...keymapStatusSegments(scrollable ? [...keys, ...PAGE_SCROLL_KEYS] : keys),
		...(notice ? [textStatusSegment("notice", notice, "warning")] : []),
		boot.running
			? textStatusSegment("busy", runningLabel(session), "warning", false, true)
			: textStatusSegment(
					"busy",
					target ? target.path : "no devices",
					target ? "navHeading" : "error",
					false,
					true,
				),
	]);
	const scroll = usePageScroll(pageHeight, layout.content.textRows, page !== "services");

	const content =
		page === "devices" ? (
			<DevicesPage session={session} targetError={targetError} />
		) : page === "services" ? (
			<ServicesPage
				session={session}
				selected={service}
				rows={Math.max(2, layout.content.textRows - HEADING_ROWS)}
			/>
		) : page === "review" ? (
			<ReviewPage session={session} options={boot.options} />
		) : page === "run" ? (
			<RunPage session={session} now={boot.now} />
		) : (
			<DonePage session={session} />
		);
	return (
		<ContentWidth.Provider value={layout.content.textColumns}>
			<AppShell
				layout={layout}
				focus="navigation"
				navTitle="Boot"
				nav={
					<StepPath
						steps={pathSteps(session)}
						selected={page}
						width={(layout.nav ?? layout.content).textColumns}
						rows={(layout.nav ?? layout.content).textRows}
					/>
				}
				contentTitle={`${place(page)}${scroll.more}`}
				progress={progress(session, page)}
				action={pageAction(session, page)}
				content={
					<Box
						ref={pageHeight.ref}
						flexDirection="column"
						flexShrink={0}
						marginTop={-scroll.offset}
					>
						{content}
					</Box>
				}
			/>
		</ContentWidth.Provider>
	);
}

function runningLabel(session: Session): string {
	if (session.apply.kind === "running") return "installing the boot loader";
	if (session.verify.kind === "running") return "checking the installation";
	if (session.plan.kind === "running") return "asking recsetup";
	return "reading the system";
}

/** Where the page is, after the app's name in the band. */
function place(id: PageId): string {
	const step = (STEP_PAGES as readonly PageId[]).indexOf(id);
	return step < 0 ? PAGES[id].title : `step ${step + 1} of ${STEP_PAGES.length}`;
}

/** The line under the band: a segment a step, filled as far as they are done in order. */
function progress(session: Session, page: PageId): Progress {
	const firstOpen = STEP_PAGES.findIndex((id) => pageState(session, id) !== "done");
	const current = (STEP_PAGES as readonly PageId[]).indexOf(page);
	return {
		total: STEP_PAGES.length,
		done: firstOpen < 0 ? STEP_PAGES.length : firstOpen,
		current: current < 0 ? undefined : current,
	};
}

/** What a finished step left, short enough for the end of its row on the path. */
function pathValue(session: Session, id: PageId): string {
	const { target, services, apply } = session;
	if (id === "devices" && target) return target.devices.mode === "ab" ? "A/B" : "mutable";
	if (id === "services" && services.length > 0) return `+${services.length}`;
	if (id === "run" && apply.kind === "ok") return `${apply.value.steps.length} steps`;
	return "";
}

function pathSteps(session: Session): PathStep[] {
	return PAGE_IDS.map((id) => ({
		id,
		label: PAGES[id].short,
		state: pageState(session, id),
		value: pathValue(session, id),
	}));
}
