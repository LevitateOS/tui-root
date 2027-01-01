/** The install guide as the agent reads it: a page of this distro as plain Markdown. */
import {
	docsFor,
	plainText,
	type ContentBlock,
	type DocsContent,
	type DocsSlug,
	type InlineNode,
	type RichText,
} from "@levitate/docs-content";
import type { DistroId } from "@levitate/docs-content/distros";

function inline(content: string | RichText): string {
	if (typeof content === "string") return content;
	return content
		.map((node) => {
			if (typeof node === "string") return node;
			switch (node.type) {
				case "code":
					return `\`${node.text}\``;
				case "bold":
					return `**${node.text}**`;
				case "italic":
					return `*${node.text}*`;
				case "link":
					// A guide page by its slug, as read_guide takes it.
					return node.href.startsWith("/docs/")
						? `${node.text} (page ${node.href.slice("/docs/".length)})`
						: `[${node.text}](${node.href})`;
			}
		})
		.join("");
}

const fence = (language: string, text: string) => `\`\`\`${language}\n${text}\n\`\`\``;

function block(b: ContentBlock): string {
	switch (b.type) {
		case "text":
			return inline(b.content);
		case "code":
			return `${b.filename ? `${b.filename}:\n` : ""}${fence(b.language, b.content)}`;
		case "command": {
			const lines = Array.isArray(b.command) ? b.command.join("\n") : b.command;
			const output = b.output ? `\nOutput:\n${fence("text", b.output)}` : "";
			return `${b.description}\n${fence(b.language, lines)}${output}`;
		}
		case "table": {
			const row = (cells: (string | RichText)[]) =>
				`| ${cells.map((cell) => inline(cell).replace(/\|/g, "\\|")).join(" | ")} |`;
			return [row(b.headers), `|${" --- |".repeat(b.headers.length)}`, ...b.rows.map(row)].join(
				"\n",
			);
		}
		case "list":
			return b.items
				.map((item, i) => {
					const mark = b.ordered ? `${i + 1}.` : "-";
					if (typeof item === "string" || Array.isArray(item)) return `${mark} ${inline(item)}`;
					if ("type" in item) return `${mark} ${inline([item as InlineNode])}`;
					const children = (item.children ?? []).map((c) => `\n  - ${inline(c)}`).join("");
					return `${mark} ${inline(item.text)}${children}`;
				})
				.join("\n");
		case "interactive":
			return [
				...(b.intro ? [inline(b.intro)] : []),
				...b.steps.map((s, i) => `${i + 1}. ${inline(s.description)}\n${fence("bash", s.command)}`),
			].join("\n\n");
		case "qa":
			return b.items
				.map((q) => `**${plainText(q.question)}**\n\n${q.answer.map(block).join("\n\n")}`)
				.join("\n\n");
		case "note":
			return `> ${{ info: "Note", warning: "Warning", danger: "Danger" }[b.variant]}: ${inline(b.content)}`;
	}
}

export function renderPage(page: DocsContent): string {
	return [
		`# ${page.title}`,
		...(page.intro ? [inline(page.intro)] : []),
		...page.sections.flatMap((s) => [
			`${"#".repeat(s.level ?? 2)} ${s.title}`,
			...s.content.map(block),
		]),
	].join("\n\n");
}

/** Every page's slug and title, the install pages first. */
export function pageList(distro: DistroId): { page: string; title: string }[] {
	const pages = Object.entries(docsFor(distro)).map(([page, doc]) => ({ page, title: doc.title }));
	const install = (p: { page: string }) => (p.page.startsWith("installation") ? 0 : 1);
	return pages.sort((a, b) => install(a) - install(b));
}

export function guidePage(distro: DistroId, slug: string): { title: string; text: string } | null {
	const pages = docsFor(distro);
	if (!Object.hasOwn(pages, slug)) return null;
	const page = pages[slug as DocsSlug];
	return { title: page.title, text: renderPage(page) };
}
