/** The time, frozen by `AGENT_INSTALL_NOW` so that stories show the same screen. */
const FROZEN = Date.parse(process.env.AGENT_INSTALL_NOW ?? "");

export const now = (): number => (Number.isNaN(FROZEN) ? Date.now() : FROZEN);
