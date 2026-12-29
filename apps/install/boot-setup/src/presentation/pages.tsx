/** The pages: the boot devices and recsetup's check of them, the services, the review of
 * the exact command, the run, and what was recorded with the commands that finish. */
import { existsSync } from "node:fs";
import { Box } from "ink";
import { useContext, type ReactNode } from "react";
import {
	Callout,
	Commands,
	ContentWidth,
	Facts,
	Heading,
	RunningNow,
	Section,
	StepList,
	Table,
	tailLines,
	UiText,
	formatBytes,
	type PageAction,
	type PageNote,
	type StepStatus,
} from "@levitate/tui-kit";
import { commands, MODE_NAME } from "@levitate/docs-content/install";
import type { PartitionFacts } from "../domain/recsetup";
import {
	enabledServices,
	formatDuration,
	typedCommand,
	waitsFor,
	type Failure,
	type PageId,
	type Session,
} from "../domain/boot";

/** The one thing to press on a page, or the quiet line in its place. What it offers,
 * Enter does in that state (`enter` in boot-screen.tsx). */
export function pageAction(session: Session, page: PageId): PageAction | PageNote | undefined {
	const { target, plan, apply, verify, saved } = session;
	const press = (label: string): PageAction => ({ label, key: "Enter" });
	if (!target)
		return { note: "no boot devices: run disk-plan, or give them as flags", intent: "warning" };
	if (page === "devices") {
		if (plan.kind === "failed") return { note: "r asks recsetup again once it is fixed" };
		return press("Services");
	}
	if (page === "services" && plan.kind !== "failed") return press("Review");
	const waiting = waitsFor(session, page);
	if (waiting && page !== "run") return { note: `waits for ${waiting}` };
	if (page === "review") {
		if (apply.kind !== "idle") return press("Go to the run");
		return press(target.devices.mode === "ab" ? "Install and copy root A to root B" : "Install");
	}
	if (page === "run") {
		if (apply.kind === "running")
			return { note: "recsetup is running; it cannot be stopped half-way", intent: "warning" };
		if (verify.kind === "running")
			return { note: "recab is checking the result…", intent: "warning" };
		if (apply.kind === "failed" || verify.kind === "failed") return press("Run again");
		if (saved) return press("Go on");
		if (waiting) return { note: `waits for ${waiting}` };
		return press("Start");
	}
	if (saved) return { note: "unmount, then reboot into the new system" };
	return { note: "waits for the boot loader to be installed" };
}

/** What ran and how it ended. */
function WhatRan({ failure }: { failure: Failure }): ReactNode {
	return (
		<Section title="What ran" trailing={`exit ${failure.exitCode ?? "?"}`}>
			<Commands lines={[failure.argv.join(" ")]} />
		</Section>
	);
}

/** A run that failed: the tool's message and what to do about it. */
function FailureCallout({ title, failure }: { title: string; failure: Failure }): ReactNode {
	const { error } = failure;
	const width = useContext(ContentWidth) - 4;
	const { log } = failure;
	return (
		<Box flexDirection="column">
			<Callout tone="danger" title={title}>
				<UiText>
					{tailLines(
						error ? `${error.message} (${error.code})` : failure.output || "no output",
						width,
						12,
						{ keepFirst: true },
					)}
				</UiText>
				{log?.kind === "ok" ? (
					<UiText intent="dimText">
						{tailLines(`Everything it printed: ${log.path}`, width, 3)}
					</UiText>
				) : log ? (
					<UiText intent="warning">
						{tailLines(
							`Everything it printed could not be saved to ${log.path}: ${log.message}`,
							width,
							3,
						)}
					</UiText>
				) : null}
				{error?.remediation ? <UiText intent="warning">{error.remediation}</UiText> : null}
			</Callout>
			<WhatRan failure={failure} />
		</Box>
	);
}

/** What a root holds, in a few words. */
function holds(root: PartitionFacts): string {
	if (!root.probed) return "unknown (needs root)";
	if (!root.filesystem) return "empty";
	return root.label ? `${root.filesystem} '${root.label}'` : root.filesystem;
}

function rootRows(roots: readonly PartitionFacts[], names: readonly string[]): string[][] {
	return roots.map((root, i) => [
		names[i] ?? "",
		root.device,
		root.size_bytes === null ? "?" : formatBytes(root.size_bytes),
		root.label ?? "",
		root.disk ?? "",
		holds(root),
	]);
}

const ROOT_COLUMNS = [
	{ title: "Root" },
	{ title: "Device" },
	{ title: "Size", align: "right" as const },
	{ title: "Label", optional: true },
	{ title: "Disk", optional: true },
	{ title: "Holds" },
];

export function DevicesPage({
	session,
	targetError,
}: {
	session: Session;
	targetError: string | null;
}): ReactNode {
	const { target, plan } = session;
	const heading = (
		<Heading
			step={1}
			title="Which devices boot?"
			subtitle="From the disk step's record; recsetup checks them before anything runs."
		/>
	);
	if (!target) {
		return (
			<Box flexDirection="column">
				{heading}
				<Callout tone="danger" title="No boot devices">
					<UiText>{targetError ?? "No disk step is recorded."}</UiText>
				</Callout>
			</Box>
		);
	}
	const { devices } = target;
	const facts: [string, string][] = [
		["System", `${target.path}, ${MODE_NAME[devices.mode]}`],
		...(devices.mode === "ab"
			? ([
					["Root A", devices.slotA],
					["Root B", devices.slotB],
				] as [string, string][])
			: ([["Root", devices.rootDevice]] as [string, string][])),
		["From", target.disk ? "the disk step's record" : "the flags given"],
	];
	const check = plan.kind === "ok" ? plan.value.boot_check : undefined;
	return (
		<Box flexDirection="column">
			{heading}
			{targetError ? (
				<Callout tone="warning" title="The install state file can't be read">
					<UiText>{targetError}</UiText>
				</Callout>
			) : null}
			{target.missing.length > 0 ? (
				<Callout tone="warning" title="Earlier steps not recorded">
					<UiText>
						{`The install state file has no ${target.missing.join(", no ")} step. If you did them by hand, go on; otherwise do them first.`}
					</UiText>
				</Callout>
			) : null}
			<Facts rows={facts} />
			<Box marginTop={1} flexDirection="column">
				{plan.kind === "running" || plan.kind === "idle" ? (
					<UiText intent="warning">recsetup is checking the devices…</UiText>
				) : plan.kind === "failed" ? (
					<FailureCallout title="recsetup refuses this boot request" failure={plan.failure} />
				) : check ? (
					<Box flexDirection="column">
						<Table
							columns={ROOT_COLUMNS}
							rows={rootRows(check.roots, devices.mode === "ab" ? ["A", "B"] : ["root"])}
						/>
						{check.erase ? (
							<UiText intent="warning">
								{`--slot-b-erase given: root B is erased and copied over${check.problems.length ? ` although ${check.problems.join("; ")}` : ""}.`}
							</UiText>
						) : (
							<UiText intent="success">✓ recsetup accepts these devices.</UiText>
						)}
					</Box>
				) : (
					<UiText intent="success">✓ recsetup accepts these devices.</UiText>
				)}
			</Box>
		</Box>
	);
}

export function ServicesPage({
	session,
	selected,
	rows,
}: {
	session: Session;
	selected: number;
	/** The rows the page may use under its heading: the list scrolls to keep its selection. */
	rows: number;
}): ReactNode {
	const { inspect, services } = session;
	const heading = (
		<Heading
			step={2}
			title="Which services start at boot?"
			subtitle="Optional. The ticked ones start already; space adds one. Enter goes on."
		/>
	);
	if (inspect.kind === "failed")
		return (
			<Box flexDirection="column">
				{heading}
				<FailureCallout title="recsetup couldn't list the services" failure={inspect.failure} />
			</Box>
		);
	if (inspect.kind !== "ok")
		return (
			<Box flexDirection="column">
				{heading}
				<UiText intent="warning">Reading the services…</UiText>
			</Box>
		);
	const list = inspect.value.choices.services;
	const enabled = enabledServices(inspect);
	return (
		<Box flexDirection="column">
			{heading}
			{list.length === 0 ? (
				<UiText intent="dimText">The system has no services to choose from.</UiText>
			) : (
				<Table
					columns={[{ title: "" }, { title: "Service" }, { title: "Starts", optional: true }]}
					selected={selected}
					maxRows={rows}
					rows={list.map((s) => [
						enabled.includes(s.name) || services.includes(s.name) ? "[x]" : "[ ]",
						s.name,
						s.enabled_in.length > 0
							? `already, in ${s.enabled_in.join(", ")}`
							: services.includes(s.name)
								? "added"
								: "",
					])}
				/>
			)}
		</Box>
	);
}

export function ReviewPage({
	session,
	options,
}: {
	session: Session;
	options: string | null;
}): ReactNode {
	const { target, plan, planned } = session;
	const heading = (
		<Heading
			step={3}
			title="The exact command"
			subtitle="recsetup's plan for the boot step. Nothing has run yet."
		/>
	);
	if (!target) return heading;
	const waiting = waitsFor(session, "review");
	if (waiting || plan.kind !== "ok")
		return (
			<Box flexDirection="column">
				{heading}
				<UiText intent="dimText">Waits for {waiting ?? "recsetup's plan"}.</UiText>
			</Box>
		);
	const { devices } = target;
	return (
		<Box flexDirection="column">
			{heading}
			<Commands
				lines={[
					typedCommand(
						target,
						planned,
						options,
						session.overrides,
						target.disk?.key_file && existsSync(target.disk.key_file) ? target.disk.key_file : null,
					),
				]}
			/>
			{devices.mode === "ab" ? (
				<Box marginTop={1}>
					<UiText intent="warning">
						{`Root B (${devices.slotB}) will be overwritten with a copy of root A.`}
					</UiText>
				</Box>
			) : null}
			{options ? (
				<UiText intent="dimText">{`The entries get ${options}: this live system runs on a serial console.`}</UiText>
			) : null}
			{plan.value.warnings.map((warning) => (
				<Callout key={warning} tone="warning" title="Check this first">
					<UiText>{warning}</UiText>
				</Callout>
			))}
			<Box marginTop={1} flexDirection="column">
				<Section title="Its steps">
					<StepList
						steps={plan.value.steps.map((step) => ({
							phase: `${step.index}. ${step.description}`,
							command: step.command,
							status: "planned" as StepStatus,
						}))}
					/>
				</Section>
			</Box>
		</Box>
	);
}

export function RunPage({ session, now }: { session: Session; now: number }): ReactNode {
	const { apply, verify, target, plan } = session;
	const heading = (
		<Heading
			step={4}
			title="Install the boot loader"
			subtitle={
				target?.devices.mode === "ab"
					? "recab is in the base of every OS; recsetup writes the service files, copies root A to root B and writes both entries; recab checks the result."
					: "recsetup installs systemd-boot, the kernel and the boot entry."
			}
		/>
	);
	if (apply.kind === "idle")
		return (
			<Box flexDirection="column">
				{heading}
				<UiText intent="dimText">Not started. Review the command first; Enter starts it.</UiText>
			</Box>
		);
	if (apply.kind === "running") {
		const current =
			apply.step && plan.kind === "ok"
				? plan.value.steps.find((step) => step.index === apply.step!.index)
				: null;
		return (
			<Box flexDirection="column">
				{heading}
				<RunningNow
					argv={current ? [current.command] : apply.argv}
					fraction={apply.step ? (apply.step.index - 1) / apply.step.total : null}
					note={
						apply.step
							? `Step ${apply.step.index} of ${apply.step.total}: ${apply.step.description}`
							: "The copy of root A takes some minutes; recsetup names each step as it begins."
					}
				/>
				<Box marginTop={1}>
					<Facts rows={[["Elapsed", formatDuration(now - apply.startedAt)]]} />
				</Box>
			</Box>
		);
	}
	const result = apply.kind === "ok" ? apply.value : apply.result;
	return (
		<Box flexDirection="column">
			{heading}
			<Facts rows={[["Took", formatDuration(apply.ms)]]} />
			{apply.kind === "failed" ? (
				<Box flexDirection="column" marginTop={1}>
					<FailureCallout title="The boot step stopped" failure={apply.failure} />
					<UiText intent="info">
						Run again sends the same request: the steps that finished are kept, and a failed copy or
						boot-entry write is retried.
					</UiText>
				</Box>
			) : null}
			{result ? (
				<StepList
					steps={result.steps.map((step) => ({
						phase: "",
						command: step.description,
						status: (step.status === "done"
							? "ok"
							: step.status === "failed"
								? "failed"
								: "planned") as StepStatus,
					}))}
				/>
			) : null}
			{result?.warnings.map((warning) => (
				<Callout key={warning} tone="warning" title="recsetup says">
					<UiText>{warning}</UiText>
				</Callout>
			))}
			{verify.kind === "running" ? (
				<RunningNow argv={verify.argv} note="recab is checking both roots…" />
			) : verify.kind === "failed" ? (
				<FailureCallout
					title="recab says the installation is not complete"
					failure={verify.failure}
				/>
			) : verify.kind === "ok" ? (
				<UiText intent="success">
					✓ recab verify-installation: both roots and their entries are in place.
				</UiText>
			) : null}
		</Box>
	);
}

export function DonePage({ session }: { session: Session }): ReactNode {
	const { saved, target } = session;
	if (!saved || !target)
		return (
			<Box flexDirection="column">
				<Heading title="Done" />
				<UiText intent="dimText">Waits for the boot loader to be installed.</UiText>
			</Box>
		);
	const unmount = target.disk
		? commands.unmount(target.disk)
		: [`umount ${target.path}/boot`, `umount ${target.path}/var`, `umount ${target.path}`];
	return (
		<Box flexDirection="column">
			<Heading
				glyph="check"
				tone="success"
				title="The system is installed"
				subtitle="Its boot loader and entries are in place. This app does not unmount or reboot by itself."
			/>
			{saved.kind === "failed" ? (
				<Callout tone="warning" title="The step isn't recorded">
					<UiText>{`The boot loader is installed, but ${saved.path} couldn't be updated: ${saved.message}.`}</UiText>
				</Callout>
			) : (
				<UiText intent="dimText">{`Saved in ${saved.path}.`}</UiText>
			)}
			<Box marginTop={1} flexDirection="column">
				<UiText>
					{target.disk
						? "Unmount everything under the target, deepest first, then reboot:"
						: "Unmount everything under the target, deepest first (findmnt -R shows what is mounted), then reboot:"}
				</UiText>
				<Commands lines={[...unmount, commands.reboot()]} />
			</Box>
		</Box>
	);
}
