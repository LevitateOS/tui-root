import { SIZE_POLICY } from "../generated/recpart";

/**
 * The A/B root size the erase method lets the person choose: one value for both slots
 * (root B is a copy of root A), in GiB as typed, in MiB as recpart takes it. recpart owns
 * the policy (`tools/recpart/src/policy.rs`, SIZE_POLICY here); these functions only
 * mirror its default rule so the page can show what is left for /var while the person
 * types. recpart's own plan stays the authority: it refuses what does not fit.
 */

const MIB_PER_GIB = 1024;

/** The room the partition table itself takes (the first MiB and the backup GPT). */
function overhead(): number {
	return SIZE_POLICY.tableRoomMb + SIZE_POLICY.defaultEfiMb;
}

/** What each root may be at most on a disk of `diskMb`: the disk less the table, the ESP
 * and the state partition's minimum, shared by the two roots. */
export function maxRootMb(diskMb: number): number {
	return Math.max(0, Math.floor((diskMb - overhead() - SIZE_POLICY.minAbStateMb) / 2));
}

/** What recpart gives each root when no size is asked for (`policy::ab_default_root_mb`):
 * the release's size, or on a small disk what the disk leaves, in whole steps, never under
 * the minimum. */
export function defaultRootMb(diskMb: number): number {
	const room = maxRootMb(diskMb);
	const size =
		room >= SIZE_POLICY.defaultAbRootMb
			? SIZE_POLICY.defaultAbRootMb
			: Math.floor(room / SIZE_POLICY.abRootStepMb) * SIZE_POLICY.abRootStepMb;
	return Math.max(size, SIZE_POLICY.minAbRootMb);
}

/** What is left for the state partition (/var) with two roots of `rootMb`. */
export function stateLeftMb(diskMb: number, rootMb: number): number {
	return diskMb - overhead() - 2 * rootMb;
}

/** MiB as GiB in words: "12 GiB", "9.5 GiB". */
export function gib(mb: number): string {
	const value = Math.round((mb / MIB_PER_GIB) * 10) / 10;
	return `${value} GiB`;
}

/** The text a size is typed as, for a number of MiB: whole GiB without a decimal point. */
export function gibText(mb: number): string {
	return String(Math.round((mb / MIB_PER_GIB) * 100) / 100);
}

/** What the typed size comes to. `mb` is null when recpart's default applies (nothing typed,
 * or the default typed); `problem` says why a typed size cannot be used and what would be. */
export type RootChoice = {
	mb: number | null;
	/** The size shown on the page: the typed one, or the default. */
	shownMb: number | null;
	/** What each root is when the page goes on; null while the disk size is unknown. */
	effectiveMb: number | null;
	problem: string | null;
};

/** The typed size (`text`, GiB; null: untouched) on a disk of `diskMb` MiB (null: not known yet). */
export function chooseRoot(text: string | null, diskMb: number | null): RootChoice {
	const defaultMb = diskMb === null ? null : defaultRootMb(diskMb);
	if (text === null || text === "")
		return { mb: null, shownMb: defaultMb, effectiveMb: defaultMb, problem: null };
	if (!/^\d+(\.\d+)?$/.test(text))
		return {
			mb: null,
			shownMb: null,
			effectiveMb: null,
			problem: "Type the size of each root in GiB, for example 12.",
		};
	const mb = Math.round(Number(text) * MIB_PER_GIB);
	const least = SIZE_POLICY.minAbRootMb;
	if (mb < least)
		return {
			mb,
			shownMb: mb,
			effectiveMb: null,
			problem: `A root needs at least ${gib(least)}: it holds the system (about ${gib(SIZE_POLICY.abInstalledMb)} with the default software) and room to update it.`,
		};
	if (diskMb !== null && mb > maxRootMb(diskMb)) {
		const left = stateLeftMb(diskMb, mb);
		return {
			mb,
			shownMb: mb,
			effectiveMb: null,
			problem:
				left < 0
					? `Two roots of ${gib(mb)} do not fit on this disk. Each root can be at most ${gib(maxRootMb(diskMb))}, which leaves ${gib(SIZE_POLICY.minAbStateMb)} for /var.`
					: `Two roots of ${gib(mb)} leave ${gib(left)} for /var, which needs at least ${gib(SIZE_POLICY.minAbStateMb)}. Each root can be at most ${gib(maxRootMb(diskMb))} on this disk.`,
		};
	}
	// The default typed out is the default: recpart is not told a size.
	return {
		mb: defaultMb !== null && mb === defaultMb ? null : mb,
		shownMb: mb,
		effectiveMb: mb,
		problem: null,
	};
}
