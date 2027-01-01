/** The addresses another computer can reach this one at. */
import { networkInterfaces } from "node:os";

/** Bridges and tunnels of containers and virtual machines, listed last. */
const VIRTUAL = /^(docker|br-|veth|virbr|vnet|cni|podman|tun|tap|zt|wg|tailscale)/;

/** IPv4 addresses, the likely one first. `AGENT_INSTALL_ADDRESS` replaces them
 * (comma-separated; `none` for no network), for stories. */
export function addresses(): string[] {
	const given = process.env.AGENT_INSTALL_ADDRESS?.trim();
	if (given) return given === "none" ? [] : given.split(",");
	const found: { address: string; virtual: boolean }[] = [];
	for (const [name, list] of Object.entries(networkInterfaces())) {
		for (const each of list ?? []) {
			// 169.254 is what an interface gives itself when no network answered.
			if (each.family !== "IPv4" || each.internal || each.address.startsWith("169.254.")) continue;
			found.push({ address: each.address, virtual: VIRTUAL.test(name) });
		}
	}
	return found.sort((a, b) => Number(a.virtual) - Number(b.virtual)).map((f) => f.address);
}
