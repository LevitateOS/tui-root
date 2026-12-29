/** How a locale writes today's date, a time and a number, from the runtime's own
 * locale data. */

export type LocaleFormats = {
	/** `Nederlands (Nederland)`: the language in its own words; null when not known. */
	own: string | null;
	/** `English`, in the app's own language. */
	language: string;
	/** `United States`; null for a locale with no region. */
	region: string | null;
	/** `Tuesday, November 10, 2026`. */
	date: string;
	/** `2:20 AM`. */
	time: string;
	/** `1,234,567.89`. */
	number: string;
	/** `the week starts on Sunday`; null when the runtime does not know. */
	week: string | null;
};

/**
 * The locale in `available` whose formats fit country `code` (`NL`) for someone who reads
 * `language` (`en_US.UTF-8`): that language as written there (`en_IE`), else the country's
 * main language, else any of its languages, else its main language as written elsewhere (a
 * system with few locales has `nl_NL` and no `nl_BE`). With none of them, or no country,
 * `language` itself.
 */
export function formatsFor(
	language: string,
	code: string | null,
	available: readonly string[],
): string {
	if (!code) return language;
	const main = new Intl.Locale(`und-${code}`).maximize().language;
	const spoken = language.split(/[_.@]/)[0]!;
	return (
		available.find((name) => name === `${spoken}_${code}.UTF-8`) ??
		available.find((name) => name === `${main}_${code}.UTF-8`) ??
		available.find((name) => name.split(/[_.@]/)[1] === code) ??
		available.find((name) => name === `${main}_${main.toUpperCase()}.UTF-8`) ??
		available.find((name) => name.startsWith(`${main}_`)) ??
		language
	);
}

/** The formats of locale `name` (`en_US.UTF-8`) at `now` in `zone` (the machine's own
 * zone when it is not a zone this runtime knows); null for a name that is no locale. */
export function localeFormats(name: string, now: Date, zone: string | null): LocaleFormats | null {
	const m = /^([a-z]{2,3})(?:_([A-Z]{2}))?(?![A-Za-z])/.exec(name);
	const isC = !m && /^C(?:\.UTF-?8)?$/i.test(name);
	if (!m && !isC) return null;
	const code = m ? m[1]! : "en";
	const country = m ? m[2] : "US";
	const tag = country ? `${code}-${country}` : code;
	try {
		const locale = new Intl.Locale(tag);
		const zoned = (options: Intl.DateTimeFormatOptions) => {
			try {
				return new Intl.DateTimeFormat(tag, { ...options, timeZone: zone ?? undefined }).format(
					now,
				);
			} catch {
				return new Intl.DateTimeFormat(tag, options).format(now);
			}
		};
		// Missing from the TypeScript library the app builds with.
		const { getWeekInfo } = locale as Intl.Locale & { getWeekInfo?: () => { firstDay: number } };
		const first = getWeekInfo?.call(locale).firstDay;
		return {
			own:
				new Intl.DisplayNames([tag], { type: "language", languageDisplay: "standard" }).of(tag) ??
				null,
			language: new Intl.DisplayNames(["en"], { type: "language" }).of(code!) ?? code!,
			region: country
				? (new Intl.DisplayNames(["en"], { type: "region" }).of(country) ?? null)
				: null,
			date: zoned({ dateStyle: "full" }),
			time: zoned({ timeStyle: "short" }),
			number: new Intl.NumberFormat(tag).format(1234567.89),
			week:
				first === undefined
					? null
					: `the week starts on ${new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, first)))}`,
		};
	} catch {
		return null;
	}
}
