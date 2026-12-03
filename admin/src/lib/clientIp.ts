import { BlockList, isIP } from "node:net";

/**
 * Key every client shares when its address cannot be trusted. A server action has no socket peer address, and
 * Next only fills `X-Forwarded-For` with the peer when the request did not already carry one, so without a
 * trusted proxy the header is client-controlled and is ignored. The IP limits then apply to all clients together.
 */
export const UNTRUSTED_CLIENT = "direct";

export type TrustProxy = { hops: number } | { list: BlockList } | null;

/** The named ranges Express `trust proxy` (proxy-addr) accepts. */
const NAMED_RANGES: Record<string, string[]> = {
  loopback: ["127.0.0.1/8", "::1/128"],
  linklocal: ["169.254.0.0/16", "fe80::/10"],
  uniquelocal: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"],
};

/**
 * `ADMIN_TRUST_PROXY`, with the same values as the backend's TRUST_PROXY (back/src/common/http/clientIp.ts) but its
 * own name, because the admin and the API can sit behind different proxies. Unset/`false`/`0` trusts no proxy (local
 * development only; production refuses to start, see assertAdminProductionConfig); a hop count such as `1` when
 * exactly that many trusted proxies append `X-Forwarded-For`; or comma-separated proxy addresses/subnets and
 * `loopback`, `linklocal`, `uniquelocal`. `true` is rejected because it trusts the left-most, client-controlled entry,
 * and a count larger than the real proxies does the same for the extra entries. Both trusted forms assume the admin
 * is reachable only through those proxies.
 */
export function parseTrustProxy(value: string | undefined): TrustProxy {
  const raw = value?.trim();
  if (!raw || raw.toLowerCase() === "false") return null;
  if (raw.toLowerCase() === "true") {
    throw new Error("ADMIN_TRUST_PROXY=true trusts a client-controlled header; use a hop count or proxy addresses.");
  }
  if (/^\d+$/.test(raw)) return Number(raw) === 0 ? null : { hops: Number(raw) };

  const list = new BlockList();
  for (const entry of raw.split(",").flatMap((item) => NAMED_RANGES[item.trim().toLowerCase()] ?? [item.trim()])) {
    const [address, prefix, ...rest] = entry.split("/");
    const version = isIP(address);
    const maxPrefix = version === 6 ? 128 : 32;
    if (!version || rest.length || (prefix !== undefined && !/^\d+$/.test(prefix)) || Number(prefix) > maxPrefix) {
      throw new Error(`ADMIN_TRUST_PROXY has an invalid address or subnet: ${entry}`);
    }
    const type = version === 6 ? "ipv6" : "ipv4";
    if (prefix === undefined) list.addAddress(address, type);
    else list.addSubnet(address, Number(prefix), type);
  }
  return { list };
}

function normalize(address: string): string {
  const value = address.trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  return mapped ? mapped[1] : value;
}

function trusted(list: BlockList, address: string): boolean {
  const version = isIP(address);
  return version !== 0 && list.check(address, version === 6 ? "ipv6" : "ipv4");
}

/**
 * Client IP for in-memory request counters only; never stored. Reads only `X-Forwarded-For`, right to left, the
 * way Express does; `X-Real-IP` is ignored because no proxy is assumed to set it. There is no socket peer to fall back
 * to: server actions do not expose it and Next 15+ removed `request.ip`.
 */
export function clientIp(
  headers: { get(name: string): string | null },
  trust: TrustProxy = parseTrustProxy(process.env.ADMIN_TRUST_PROXY),
): string {
  if (!trust) return UNTRUSTED_CLIENT;
  const hops = (headers.get("x-forwarded-for") ?? "").split(",").map(normalize).filter(Boolean);
  if (!hops.length) return UNTRUSTED_CLIENT;
  if ("hops" in trust) return hops[Math.max(hops.length - trust.hops, 0)];
  for (let index = hops.length - 1; index > 0; index -= 1) {
    if (!trusted(trust.list, hops[index])) return hops[index];
  }
  return hops[0];
}

/**
 * Run at server start (src/instrumentation.ts). In production an unset ADMIN_TRUST_PROXY would make every operator
 * share one login limit, so one attacker could lock all of them out; the server refuses to start instead.
 */
export function assertAdminProductionConfig(env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_ENV !== "production") return;
  if (!parseTrustProxy(env.ADMIN_TRUST_PROXY)) {
    throw new Error(
      "ADMIN_TRUST_PROXY is required in production (checked when the admin server starts). " +
        "Set the number of proxies in front of the admin (for example 1 behind one load balancer) " +
        "or the proxy addresses/subnets (for example 10.0.0.0/8 or loopback).",
    );
  }
}
