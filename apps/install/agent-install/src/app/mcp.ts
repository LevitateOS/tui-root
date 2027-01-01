/** The protocol, in both generations: 2026-07-28, where each request says its version and
 * there is no session, and 2025-11-25 and 2025-06-18, which begin with `initialize`. */
import type { Installer } from "./installer";
import { callTool, TOOLS } from "./tools";

const MODERN = "2026-07-28";
const OLDER = ["2025-11-25", "2025-06-18"];
const VERSIONS = [MODERN, ...OLDER];
const VERSION_KEY = "io.modelcontextprotocol/protocolVersion";
const CLIENT_KEY = "io.modelcontextprotocol/clientInfo";
const SERVER_KEY = "io.modelcontextprotocol/serverInfo";

const NOT_JSON = -32700;
const NOT_A_REQUEST = -32600;
const NO_SUCH_METHOD = -32601;
const BAD_PARAMETERS = -32602;
const INTERNAL = -32603;
const HEADER_MISMATCH = -32020;
const OTHER_VERSION = -32022;
/** How long a client may keep the lists. */
const KEEP_MILLIS = 60 * 60 * 1000;

function instructions(system: string): string {
	return `This computer runs the ${system} live system, and these tools install ${system} on it, as root. The person sits in front of its screen, which shows what you read and run.
- Call status first. read_guide has the install guide.
- Before partition, ask the person in the chat which disk may be erased, and what account name, language, time zone and computer name they want.
- Never ask for a password in the chat: the screen of the computer asks for it.
- The \`why\` of each call is shown to the person on the screen.
- Order: partition, copy_system, configure, install_boot, then reboot to finish.`;
}

type Json = Record<string, unknown>;
export type Response_ = { status: number; body: Json | null };

const isObject = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function fail(status: number, id: unknown, code: number, message: string, data?: Json): Response_ {
	return {
		status,
		body: { jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data && { data }) } },
	};
}

/** A header's value; the Base64 form the standard gives is decoded. */
function headerValue(headers: Headers, name: string): string | null {
	const value = headers.get(name);
	const encoded = value === null ? null : /^=\?base64\?(.*)\?=$/.exec(value);
	return encoded ? Buffer.from(encoded[1]!, "base64").toString("utf8") : value;
}

export async function handle(
	installer: Installer,
	version: string,
	headers: Headers,
	text: string,
): Promise<Response_> {
	let message: unknown;
	try {
		message = JSON.parse(text);
	} catch {
		return fail(400, null, NOT_JSON, "The body is not JSON.");
	}
	if (!isObject(message) || message.jsonrpc !== "2.0")
		return fail(400, null, NOT_A_REQUEST, "One JSON-RPC 2.0 message in each request.");
	const { id, method } = message;
	// Notifications, and answers to questions this server never asks.
	if (id === undefined || (method === undefined && ("result" in message || "error" in message)))
		return { status: 202, body: null };
	if (typeof method !== "string" || (typeof id !== "string" && typeof id !== "number"))
		return fail(400, null, NOT_A_REQUEST, "A request has an id and a method.");
	const params = isObject(message.params) ? message.params : {};
	const meta = isObject(params._meta) ? params._meta : {};
	const says = meta[VERSION_KEY];
	const headerVersion = headers.get("mcp-protocol-version");
	const modern = says !== undefined || headerVersion === MODERN;

	if (modern) {
		if (says !== MODERN)
			return says === undefined
				? fail(400, id, HEADER_MISMATCH, `_meta lacks ${VERSION_KEY}.`)
				: fail(400, id, OTHER_VERSION, "That protocol version is not spoken here.", {
						supported: VERSIONS,
						requested: says,
					});
		const mismatch = (name: string, wanted: unknown) =>
			headerValue(headers, name) === wanted
				? null
				: fail(400, id, HEADER_MISMATCH, `Header ${name} is missing or differs from the body.`);
		const bad =
			mismatch("mcp-protocol-version", says) ??
			mismatch("mcp-method", method) ??
			(method === "tools/call" ? mismatch("mcp-name", params.name) : null);
		if (bad) return bad;
	} else if (headerVersion !== null && !OLDER.includes(headerVersion) && method !== "initialize") {
		return fail(
			400,
			id,
			NOT_A_REQUEST,
			`MCP-Protocol-Version ${headerVersion} is not spoken here.`,
		);
	}

	const { distro } = installer;
	const serverInfo = { name: `${distro.id}-install`, title: `Install ${distro.osName}`, version };
	const client = (info: unknown) =>
		isObject(info) && typeof info.name === "string" ? info.name : null;
	/** An answer; the newest generation marks it whole, and says who answers. */
	const answer = (result: Json, kept = false): Response_ => ({
		status: 200,
		body: {
			jsonrpc: "2.0",
			id,
			result: modern
				? {
						resultType: "complete",
						...(kept && { ttlMs: KEEP_MILLIS, cacheScope: "private" }),
						...result,
						_meta: { [SERVER_KEY]: serverInfo },
					}
				: result,
		},
	});

	if (modern) {
		if (method === "server/discover" || method === "tools/call")
			installer.heard(client(meta[CLIENT_KEY]));
		if (method === "server/discover")
			return answer(
				{
					supportedVersions: VERSIONS,
					capabilities: { tools: {} },
					instructions: instructions(distro.osName),
				},
				true,
			);
	} else {
		if (method === "initialize") {
			installer.heard(client(params.clientInfo));
			const wanted = String(params.protocolVersion);
			return answer({
				protocolVersion: OLDER.includes(wanted) ? wanted : OLDER[0],
				capabilities: { tools: {} },
				serverInfo,
				instructions: instructions(distro.osName),
			});
		}
		if (method === "ping") return answer({});
		if (method === "tools/call") installer.heard(null);
	}
	if (method === "tools/list") return answer({ tools: TOOLS }, true);
	if (method === "tools/call") {
		const { name } = params;
		if (!TOOLS.some((tool) => tool.name === name))
			return fail(200, id, BAD_PARAMETERS, "There is no tool of that name.");
		const args = params.arguments ?? {};
		if (!isObject(args)) return fail(200, id, BAD_PARAMETERS, "arguments must be an object.");
		try {
			const result = await callTool(installer, name as string, args);
			return answer({
				content: [{ type: "text", text: result.text }],
				structuredContent: result.data,
				isError: result.isError,
			});
		} catch (error) {
			return fail(200, id, INTERNAL, String(error instanceof Error ? error.message : error));
		}
	}
	return fail(modern ? 404 : 200, id, NO_SUCH_METHOD, "There is no such method here.");
}
