// Decides who may use the server's model. Vercel's free plan includes 4 CPU
// hours a month and can pause every site on the account when they run out, so
// each run reserves its worst case first and gets the unused part back.
import { createHmac } from "node:crypto";
import { isIPv6 } from "node:net";

export interface LimitSettings {
  /** Processor seconds that all visitors share in one UTC day. */
  secondsPerDay: number;
  runsPerVisitorPerHour: number;
  /** What a run may cost at most. */
  secondsPerRun: number;
}

export type Admission = { refused: "visitor" | "budget" | "off" } | { refused: null; settle(seconds: number): Promise<void> };

export interface Limits {
  admit(visitor: string): Promise<Admission>;
}

const HOUR = 3600;

// One script, so two visitors cannot both take the last of the budget.
const ADMIT = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used + tonumber(ARGV[1]) > tonumber(ARGV[2]) then return 'budget' end
local runs = redis.call('INCR', KEYS[2])
if runs == 1 then redis.call('EXPIRE', KEYS[2], ${HOUR}) end
if runs > tonumber(ARGV[3]) then return 'visitor' end
redis.call('INCRBYFLOAT', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], ${48 * HOUR})
return 'ok'`;

/** Counts in Redis over HTTP, shared by every copy of the server. */
export function redisLimits(url: string, token: string, settings: LimitSettings): Limits {
  const redis = async (...command: (string | number)[]): Promise<unknown> => {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(3000)
    });
    const { result, error } = (await response.json()) as { result?: unknown; error?: string };
    if (!response.ok || error) throw new Error(`redis: ${error ?? response.status}`);
    return result;
  };
  return {
    async admit(visitor) {
      const day = `live:seconds:${new Date().toISOString().slice(0, 10)}`;
      // Keyed, so the counter never holds an address.
      const who = `live:visitor:${createHmac("sha256", token).update(network(visitor)).digest("base64url")}`;
      const { secondsPerRun, secondsPerDay, runsPerVisitorPerHour } = settings;
      const answer = await redis("EVAL", ADMIT, 2, day, who, secondsPerRun, secondsPerDay, runsPerVisitorPerHour);
      if (answer === "budget" || answer === "visitor") return { refused: answer };
      if (answer !== "ok") throw new Error("redis: unexpected answer");
      return { refused: null, settle: async (seconds) => void (await redis("INCRBYFLOAT", day, (seconds - secondsPerRun).toFixed(3))) };
    }
  };
}

/** Counts in this process, for local development and tests. */
export function memoryLimits(settings: LimitSettings): Limits {
  let used = 0;
  const runs = new Map<string, number>();
  return {
    async admit(visitor) {
      if (used + settings.secondsPerRun > settings.secondsPerDay) return { refused: "budget" };
      const count = (runs.get(network(visitor)) ?? 0) + 1;
      runs.set(network(visitor), count);
      if (count > settings.runsPerVisitorPerHour) return { refused: "visitor" };
      used += settings.secondsPerRun;
      return { refused: null, settle: async (seconds) => void (used += seconds - settings.secondsPerRun) };
    }
  };
}

/** The address and password of the connected Upstash database. Vercel puts a
 * prefix before both names when the project's owner chooses one. */
export function redisSettings(env: Record<string, string | undefined>): { url: string; token: string } | null {
  for (const [name, url] of Object.entries(env)) {
    const token = /(^|_)(KV_REST_API|REDIS_REST)_URL$/.test(name) && env[name.replace(/URL$/, "TOKEN")];
    if (url && token) return { url, token };
  }
  return null;
}

/** Refuses everyone. A deployment without a shared counter has no safe limit. */
export const closedLimits: Limits = { admit: async () => ({ refused: "off" }) };

/** An IPv6 visitor usually holds a whole /64, so that counts as one address. */
function network(address: string): string {
  if (!isIPv6(address)) return address;
  const [head, tail] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
}
