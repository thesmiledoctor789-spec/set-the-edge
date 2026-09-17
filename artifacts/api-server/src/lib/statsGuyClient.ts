import type { MarketValueContext, StatsGuyFormat } from "./marketValueContext";

export const STATS_GUY_API_BASE_URL = "https://api.statsguyfantasy.com/api/v1" as const;
export const STATS_GUY_PLAYERS_URL = `${STATS_GUY_API_BASE_URL}/players` as const;
export const DEFAULT_STATS_GUY_TIMEOUT_MS = 12_000;
export const DEFAULT_STATS_GUY_MAX_RESPONSE_BYTES = 5_000_000;

export interface StatsGuyPlayer {
  id: string;
  name: string;
  team: string | null;
  position: "QB" | "RB" | "WR" | "TE";
  /** Stats Guy omits a format key, or returns null, when that player has no value in it. */
  value: Partial<Record<StatsGuyFormat, number>>;
}
export interface StatsGuyDataset {
  players: StatsGuyPlayer[];
  valuesAsOf: Record<StatsGuyFormat, string>;
}
export interface StatsGuyTransportRequest {
  url: string; method: "GET"; signal: AbortSignal; headers: Readonly<Record<string, string>>;
}
export interface StatsGuyTransportResponse {
  status: number; headers?: Headers | Readonly<Record<string, string | undefined>>;
  body: string | Uint8Array | ReadableStream<Uint8Array> | null;
}
export type StatsGuyTransport = (request: StatsGuyTransportRequest) => Promise<StatsGuyTransportResponse>;
export interface StatsGuyClientConfig {
  baseUrl?: string; timeoutMs?: number; maxResponseBytes?: number;
}
export type StatsGuyErrorCode =
  | "TIMEOUT" | "RESPONSE_TOO_LARGE" | "RATE_LIMITED" | "HTTP_ERROR"
  | "TRANSPORT_ERROR" | "MALFORMED_RESPONSE" | "EMPTY_RESPONSE";
export interface StatsGuyFetchFailure {
  ok: false; dataset: null;
  metadata: { provider: "statsguy"; endpoint: string; requestedAt: string; rowCount: 0 };
  error: { code: StatsGuyErrorCode; message: string; provider: "statsguy"; endpoint: string; httpStatus?: number; retryAfterSeconds?: number; retryable: boolean };
}
export interface StatsGuyFetchSuccess {
  ok: true; dataset: StatsGuyDataset;
  metadata: { provider: "statsguy"; endpoint: string; requestedAt: string; rowCount: number };
  error: null;
}
export type StatsGuyFetchResult = StatsGuyFetchSuccess | StatsGuyFetchFailure;

type HeaderContainer = StatsGuyTransportResponse["headers"];
function header(headers: HeaderContainer, name: string): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  const value = key ? headers[key] : undefined;
  return typeof value === "string" ? value : null;
}
export function parseStatsGuyRetryAfter(headers: HeaderContainer, now = Date.now()): number | undefined {
  const value = header(headers, "retry-after")?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
  const timestamp = Date.parse(value);
  const seconds = Math.ceil((timestamp - now) / 1000);
  return Number.isSafeInteger(seconds) ? Math.max(0, seconds) : undefined;
}
function positive(value: number | undefined, fallback: number, maximum: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= maximum ? Math.floor(value) : fallback;
}
function baseUrl(value?: string): string {
  if (!value) return STATS_GUY_API_BASE_URL;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" ? parsed.href.replace(/\/$/, "") : STATS_GUY_API_BASE_URL;
  } catch { return STATS_GUY_API_BASE_URL; }
}
async function transport(request: StatsGuyTransportRequest): Promise<StatsGuyTransportResponse> {
  const response = await fetch(request.url, { method: request.method, signal: request.signal, headers: request.headers });
  return { status: response.status, headers: response.headers, body: response.body };
}
class TimedOut extends Error {}
class TooLarge extends Error {}
async function body(response: StatsGuyTransportResponse, maximum: number): Promise<string> {
  const length = Number(header(response.headers, "content-length"));
  if (Number.isFinite(length) && length > maximum) throw new TooLarge();
  if (typeof response.body === "string") {
    if (new TextEncoder().encode(response.body).byteLength > maximum) throw new TooLarge();
    return response.body;
  }
  if (response.body instanceof Uint8Array) {
    if (response.body.byteLength > maximum) throw new TooLarge();
    return new TextDecoder().decode(response.body);
  }
  if (!response.body) return "";
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  try {
    for (;;) {
      const next = await reader.read(); if (next.done) break;
      if (!(next.value instanceof Uint8Array)) throw new Error("Invalid response chunk");
      total += next.value.byteLength; if (total > maximum) throw new TooLarge();
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  const output = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(output);
}
function validIso(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && Number.isFinite(Date.parse(value));
}
function normalize(payload: unknown): StatsGuyDataset {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("not object");
  const source = payload as Record<string, unknown>;
  if (
    !Number.isSafeInteger(source.total) ||
    !Array.isArray(source.players) ||
    source.total !== source.players.length ||
    source.players.length === 0 ||
    !source.valuesAsOf ||
    typeof source.valuesAsOf !== "object"
  ) throw new Error("invalid bulk envelope");
  const valuesAsOf = source.valuesAsOf as Record<string, unknown>;
  const dates = {} as Record<StatsGuyFormat, string>;
  for (const format of ["sf_dynasty", "non_sf_dynasty", "sf_redraft", "non_sf_redraft"] as const) {
    if (!validIso(valuesAsOf[format])) throw new Error("invalid valuesAsOf");
    dates[format] = new Date(valuesAsOf[format]).toISOString();
  }
  const ids = new Set<string>();
  const players = source.players.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`bad player ${index}`);
    const player = entry as Record<string, unknown>;
    if (typeof player.id !== "string" || !player.id.trim() || ids.has(player.id)) throw new Error(`bad id ${index}`);
    ids.add(player.id);
    if (typeof player.name !== "string" || !player.name.trim() || !["QB", "RB", "WR", "TE"].includes(player.position as string)) throw new Error(`bad player ${index}`);
    if (!player.value || typeof player.value !== "object" || Array.isArray(player.value)) throw new Error(`bad value ${index}`);
    const rawValues = player.value as Record<string, unknown>;
    const value: Partial<Record<StatsGuyFormat, number>> = {};
    for (const format of ["sf_dynasty", "non_sf_dynasty", "sf_redraft", "non_sf_redraft"] as const) {
      const candidate = rawValues[format];
      // The live bulk payload is sparse by format (especially redraft). An
      // absent key and an explicit null both mean no value. Preserve that
      // missing-value distinction by omitting either from the normalized map;
      // all other non-numeric values remain malformed provider data.
      if (candidate === undefined || candidate === null) continue;
      if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate < 0 || candidate > Number.MAX_SAFE_INTEGER) throw new Error(`bad value ${index}`);
      value[format] = candidate;
    }
    return { id: player.id, name: player.name.trim(), team: typeof player.team === "string" ? player.team : null, position: player.position as StatsGuyPlayer["position"], value };
  });
  return { players, valuesAsOf: dates };
}
function failure(endpoint: string, requestedAt: string, code: StatsGuyErrorCode, message: string, retryable: boolean, status?: number, retryAfterSeconds?: number): StatsGuyFetchFailure {
  return { ok: false, dataset: null, metadata: { provider: "statsguy", endpoint, requestedAt, rowCount: 0 }, error: { code, message, provider: "statsguy", endpoint, retryable, ...(status === undefined ? {} : { httpStatus: status }), ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) } };
}
/** Fetches exactly the documented parameterless bulk endpoint; context is intentionally not used as an API query. */
export async function fetchStatsGuyPlayers(
  _context: MarketValueContext,
  options: { config?: StatsGuyClientConfig; transport?: StatsGuyTransport } = {},
): Promise<StatsGuyFetchResult> {
  const endpoint = `${baseUrl(options.config?.baseUrl)}/players`; const requestedAt = new Date().toISOString();
  const timeoutMs = positive(options.config?.timeoutMs, DEFAULT_STATS_GUY_TIMEOUT_MS, 60_000);
  const maximum = positive(options.config?.maxResponseBytes, DEFAULT_STATS_GUY_MAX_RESPONSE_BYTES, 20_000_000);
  const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
  const timed = <T>(promise: Promise<T>) => Promise.race([promise, new Promise<T>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new TimedOut()); }, timeoutMs); })]).finally(() => { if (timer) clearTimeout(timer); });
  let response: StatsGuyTransportResponse;
  try { response = await timed((options.transport ?? transport)({ url: endpoint, method: "GET", signal: controller.signal, headers: { Accept: "application/json" } })); }
  catch (error) { return failure(endpoint, requestedAt, error instanceof TimedOut ? "TIMEOUT" : "TRANSPORT_ERROR", error instanceof TimedOut ? "Stats Guy request timed out." : "Stats Guy could not be reached.", true); }
  if (response.status === 429) return failure(endpoint, requestedAt, "RATE_LIMITED", "Stats Guy rate-limited the request.", true, 429, parseStatsGuyRetryAfter(response.headers));
  if (response.status < 200 || response.status >= 300) return failure(endpoint, requestedAt, "HTTP_ERROR", `Stats Guy returned HTTP ${response.status}.`, response.status >= 500, response.status);
  let text: string;
  try { text = await timed(body(response, maximum)); }
  catch (error) { return failure(endpoint, requestedAt, error instanceof TimedOut ? "TIMEOUT" : error instanceof TooLarge ? "RESPONSE_TOO_LARGE" : "TRANSPORT_ERROR", error instanceof TimedOut ? "Stats Guy response body timed out." : error instanceof TooLarge ? "Stats Guy response exceeded the configured byte limit." : "Stats Guy response body could not be read.", !(error instanceof TooLarge)); }
  if (!text.trim()) return failure(endpoint, requestedAt, "EMPTY_RESPONSE", "Stats Guy returned an empty response.", true);
  try {
    const dataset = normalize(JSON.parse(text));
    return { ok: true, dataset, metadata: { provider: "statsguy", endpoint, requestedAt, rowCount: dataset.players.length }, error: null };
  } catch { return failure(endpoint, requestedAt, "MALFORMED_RESPONSE", "Stats Guy returned an invalid players payload.", false); }
}