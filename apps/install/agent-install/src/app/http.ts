/** Streamable HTTP on the network. It gives root on this computer: nothing is answered
 * without the token in the path, and browsers are refused. */
import { timingSafeEqual } from "node:crypto";
import type { Installer } from "./installer";
import { handle } from "./mcp";

export const DEFAULT_PORT = 7700;
const MAX_BODY = 1024 * 1024;
/** Wrong paths a minute before wrong paths are answered 429. */
const MAX_WRONG = 20;

export type Server = { port: number; stop: () => void };

export function serve(installer: Installer, version: string, port: number): Server {
	const token = installer.saved.token;
	const path = Buffer.from(`/${token}`);
	const bearer = Buffer.from(`Bearer ${token}`);
	let minute = 0;
	let wrong = 0;
	const matches = (given: Buffer, expected: Buffer) =>
		given.length === expected.length && timingSafeEqual(given, expected);
	const empty = (status: number, headers?: Record<string, string>) =>
		new Response(null, { status, headers });
	const server = Bun.serve({
		hostname: "0.0.0.0",
		port,
		maxRequestBodySize: MAX_BODY,
		// A call waits up to 45 seconds for its run.
		idleTimeout: 120,
		development: false,
		error: () => empty(500),
		async fetch(request) {
			const givenPath = Buffer.from(new URL(request.url).pathname);
			const authHeader = request.headers.get("authorization");
			const okPath = matches(givenPath, path);
			const okBearer =
				authHeader !== null &&
				matches(Buffer.from(authHeader), bearer) &&
				new URL(request.url).pathname === "/";
			if (!okPath && !okBearer) {
				const current = Math.floor(Date.now() / 60_000);
				if (current !== minute) [minute, wrong] = [current, 0];
				wrong += 1;
				return empty(wrong > MAX_WRONG ? 429 : 404);
			}
			// Once the install is finished and the reboot has started, expire the token.
			if (installer.rebooting) return empty(410);
			if (request.headers.has("origin")) return empty(403);
			if (request.method !== "POST") return empty(405, { Allow: "POST" });
			const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
			if (type !== "application/json") return empty(415);
			const body = await request.text();
			if (Buffer.byteLength(body) > MAX_BODY) return empty(413);
			const answer = await handle(installer, version, request.headers, body);
			return answer.body
				? Response.json(answer.body, { status: answer.status })
				: empty(answer.status);
		},
	});
	return { port: server.port!, stop: () => void server.stop(true) };
}
