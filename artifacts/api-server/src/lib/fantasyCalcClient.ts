import type {
  FantasyCalcContext,
  FantasyCalcNumQbs,
  FantasyCalcNumTeams,
  FantasyCalcPpr,
  FantasyCalcTep,
} from "./fantasyCalcContext";

export {
  FANTASY_CALC_CONTEXT_VERSION,
  type FantasyCalcContext,
  type FantasyCalcNumQbs,
  type FantasyCalcNumTeams,
  type FantasyCalcPpr,
  type FantasyCalcTep,
} from "./fantasyCalcContext";

export const FANTASY_CALC_VALUES_URL =
  "https://api.fantasycalc.com/values/current" as const;
export const DEFAULT_FANTASY_CALC_TIMEOUT_MS = 8_000;
export const DEFAULT_FANTASY_CALC_MAX_RESPONSE_BYTES = 1_000_000;
/**
 * Operational numeric-safety bound only. This is not a FantasyCalc provider
 * maximum: decimals remain valid and are not rounded or required to be
 * integers, but values above JavaScript's exact-safe numeric range are not
 * usable for persisted market values.
 */
export const FANTASY_CALC_MAX_SAFE_VALUE = Number.MAX_SAFE_INTEGER;

export type FantasyCalcPosition = "QB" | "RB" | "WR" | "TE" | "PICK";

export interface FantasyCalcPlayer {
  id: number;
  name: string;
  position: FantasyCalcPosition;
  sleeperId?: string;
  espnId?: string;
  mflId?: string;
}

export interface FantasyCalcValueRow {
  player: FantasyCalcPlayer;
  value: number;
}

export type FantasyCalcRequestContext = FantasyCalcContext;

export interface FantasyCalcClientConfig {
  /**
   * Provider calls are disabled unless this is explicitly true. The default
   * comes from FANTASYCALC_ENABLED and is false for every other value.
   */
  enabled: boolean;
  /**
   * The server-side current dataset season. FantasyCalc's documented endpoint
   * has no season parameter, so this must be explicit and must match context.
   */
  currentSeason: number | null;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export interface FantasyCalcTransportRequest {
  url: string;
  method: "GET";
  signal: AbortSignal;
  headers: Readonly<Record<string, string>>;
}

export interface FantasyCalcTransportResponse {
  status: number;
  headers?: Headers | Readonly<Record<string, string | undefined>>;
  body: string | Uint8Array | ReadableStream<Uint8Array> | null;
}

export type FantasyCalcTransport = (
  request: FantasyCalcTransportRequest,
) => Promise<FantasyCalcTransportResponse>;

export interface FantasyCalcFetchOptions {
  config?: FantasyCalcClientConfig;
  transport?: FantasyCalcTransport;
}

export type FantasyCalcErrorCode =
  | "DISABLED"
  | "INVALID_CONFIG"
  | "SEASON_MISMATCH"
  | "INVALID_CONTEXT"
  | "TIMEOUT"
  | "RESPONSE_TOO_LARGE"
  | "UNAUTHORIZED"
  | "RATE_LIMITED"
  | "HTTP_ERROR"
  | "TRANSPORT_ERROR"
  | "MALFORMED_RESPONSE"
  | "EMPTY_RESPONSE";

export interface FantasyCalcErrorMetadata {
  code: FantasyCalcErrorCode;
  message: string;
  provider: "fantasycalc";
  endpoint: typeof FANTASY_CALC_VALUES_URL;
  contextKey: string | null;
  httpStatus?: number;
  /**
   * Provider Retry-After, when supplied and safely parsed. This is not capped
   * to the one-hour provider refresh interval; a longer provider instruction
   * remains authoritative.
   */
  retryAfterSeconds?: number;
  retryable: boolean;
}

export interface FantasyCalcResponseMetadata {
  provider: "fantasycalc";
  endpoint: typeof FANTASY_CALC_VALUES_URL;
  contextKey: string;
  season: number;
  requestedAt: string;
  rowCount: number;
}

export interface FantasyCalcSuccess {
  ok: true;
  rows: FantasyCalcValueRow[];
  metadata: FantasyCalcResponseMetadata;
  context: FantasyCalcContext;
  error: null;
}

export interface FantasyCalcFailure {
  ok: false;
  rows: [];
  metadata: FantasyCalcResponseMetadata;
  context: FantasyCalcContext;
  error: FantasyCalcErrorMetadata;
}

export type FantasyCalcFetchResult = FantasyCalcSuccess | FantasyCalcFailure;

type HeaderContainer =
  | Headers
  | Readonly<Record<string, string | undefined>>
  | undefined;

class FantasyCalcTimeoutError extends Error {
  constructor() {
    super("FantasyCalc request timed out");
    this.name = "FantasyCalcTimeoutError";
  }
}

class FantasyCalcResponseTooLargeError extends Error {
  constructor() {
    super("FantasyCalc response exceeded the configured byte limit");
    this.name = "FantasyCalcResponseTooLargeError";
  }
}

function headerValue(headers: HeaderContainer, name: string): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (typeof direct === "string") return direct;
  const key = Object.keys(headers).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  const value = key === undefined ? undefined : headers[key];
  return typeof value === "string" ? value : null;
}

/**
 * Parse the standard Retry-After header without exposing provider response
 * bodies. HTTP-date values are resolved against the server clock and are
 * intentionally not capped at the provider's normal hourly refresh interval.
 */
export function parseFantasyCalcRetryAfter(
  headers: HeaderContainer,
  nowMs: number = Date.now(),
): number | undefined {
  const raw = headerValue(headers, "retry-after")?.trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  const timestamp = Date.parse(raw);
  if (!Number.isFinite(timestamp)) return undefined;
  const seconds = Math.ceil((timestamp - nowMs) / 1_000);
  return Number.isSafeInteger(seconds) ? Math.max(0, seconds) : undefined;
}

function responseMetadata(context: FantasyCalcContext): FantasyCalcResponseMetadata {
  return {
    provider: "fantasycalc",
    endpoint: FANTASY_CALC_VALUES_URL,
    contextKey: context.contextKey,
    season: context.season,
    requestedAt: new Date().toISOString(),
    rowCount: 0,
  };
}

function errorResult(
  context: FantasyCalcContext,
  metadata: FantasyCalcResponseMetadata,
  error: Omit<FantasyCalcErrorMetadata, "provider" | "endpoint" | "contextKey">,
): FantasyCalcFailure {
  return {
    ok: false,
    rows: [],
    context,
    metadata,
    error: {
      ...error,
      provider: "fantasycalc",
      endpoint: FANTASY_CALC_VALUES_URL,
      contextKey: context.contextKey,
    },
  };
}

function isValidContext(context: FantasyCalcContext): boolean {
  return (
    Number.isSafeInteger(context.season) &&
    context.season > 0 &&
    typeof context.isDynasty === "boolean" &&
    (["1", "2"] as readonly FantasyCalcNumQbs[]).includes(context.numQbs) &&
    (["8", "10", "12", "14"] as readonly FantasyCalcNumTeams[]).includes(
      context.numTeams,
    ) &&
    (["0", "0.5", "1"] as readonly FantasyCalcPpr[]).includes(context.ppr) &&
    (["none", "te+", "te++"] as readonly FantasyCalcTep[]).includes(context.tep) &&
    typeof context.version === "string" &&
    context.version.length > 0 &&
    typeof context.contextKey === "string" &&
    context.contextKey.length > 0
  );
}

function positiveFiniteConfig(
  value: number | undefined,
  fallback: number,
  maximum: number,
): number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= maximum
    ? Math.floor(value)
    : fallback;
}

function defaultConfig(): FantasyCalcClientConfig {
  return readFantasyCalcConfig();
}

export function readFantasyCalcConfig(
  env: NodeJS.ProcessEnv = process.env,
): FantasyCalcClientConfig {
  const enabled = env.FANTASYCALC_ENABLED?.trim().toLowerCase() === "true";
  const rawSeason = env.FANTASYCALC_CURRENT_SEASON?.trim() ?? "";
  const parsedSeason = /^\d+$/.test(rawSeason) ? Number(rawSeason) : NaN;
  return {
    enabled,
    currentSeason:
      Number.isSafeInteger(parsedSeason) && parsedSeason > 0
        ? parsedSeason
        : null,
    timeoutMs: positiveFiniteConfig(
      env.FANTASYCALC_TIMEOUT_MS
        ? Number(env.FANTASYCALC_TIMEOUT_MS)
        : undefined,
      DEFAULT_FANTASY_CALC_TIMEOUT_MS,
      60_000,
    ),
    maxResponseBytes: positiveFiniteConfig(
      env.FANTASYCALC_MAX_RESPONSE_BYTES
        ? Number(env.FANTASYCALC_MAX_RESPONSE_BYTES)
        : undefined,
      DEFAULT_FANTASY_CALC_MAX_RESPONSE_BYTES,
      10_000_000,
    ),
  };
}

async function defaultTransport(
  request: FantasyCalcTransportRequest,
): Promise<FantasyCalcTransportResponse> {
  const response = await fetch(request.url, {
    method: request.method,
    signal: request.signal,
    headers: request.headers,
  });
  return {
    status: response.status,
    headers: response.headers,
    body: response.body,
  };
}

function uint8ArrayFromChunk(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  throw new Error("FantasyCalc response body contained an invalid chunk");
}

async function readBody(
  response: FantasyCalcTransportResponse,
  maxBytes: number,
): Promise<string> {
  const contentLength = headerValue(response.headers, "content-length");
  if (contentLength !== null) {
    const length = Number(contentLength);
    if (Number.isFinite(length) && length > maxBytes) {
      throw new FantasyCalcResponseTooLargeError();
    }
  }

  if (typeof response.body === "string") {
    const encoded = new TextEncoder().encode(response.body);
    if (encoded.byteLength > maxBytes) throw new FantasyCalcResponseTooLargeError();
    return response.body;
  }
  if (response.body instanceof Uint8Array) {
    if (response.body.byteLength > maxBytes) {
      throw new FantasyCalcResponseTooLargeError();
    }
    return new TextDecoder().decode(response.body);
  }
  if (response.body === null) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = uint8ArrayFromChunk(next.value);
      total += chunk.byteLength;
      if (total > maxBytes) throw new FantasyCalcResponseTooLargeError();
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(output);
}

function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  controller: AbortController,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new FantasyCalcTimeoutError());
    }, timeoutMs);
  });
  return Promise.race([operation, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function stableId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeRows(payload: unknown): FantasyCalcValueRow[] {
  if (!Array.isArray(payload)) throw new Error("FantasyCalc payload is not an array");
  if (payload.length === 0) return [];

  const ids = new Set<number>();
  return payload.map((entry, index) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`FantasyCalc row ${index} is not an object`);
    }
    const row = entry as Record<string, unknown>;
    const player = row.player;
    if (typeof player !== "object" || player === null || Array.isArray(player)) {
      throw new Error(`FantasyCalc row ${index} has no player object`);
    }
    const source = player as Record<string, unknown>;
    const id = source.id;
    if (!Number.isSafeInteger(id) || (id as number) < 0) {
      throw new Error(`FantasyCalc row ${index} has an invalid player id`);
    }
    if (ids.has(id as number)) {
      throw new Error(`FantasyCalc row ${index} duplicates a player id`);
    }
    ids.add(id as number);
    if (!stableId(source.name)) {
      throw new Error(`FantasyCalc row ${index} has an invalid player name`);
    }
    const position = source.position;
    if (!["QB", "RB", "WR", "TE", "PICK"].includes(position as string)) {
      throw new Error(`FantasyCalc row ${index} has an invalid player position`);
    }
    const value = row.value;
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > FANTASY_CALC_MAX_SAFE_VALUE
    ) {
      throw new Error(`FantasyCalc row ${index} has an invalid market value`);
    }

    const normalizedPlayer: FantasyCalcPlayer = {
      id: id as number,
      name: source.name.trim(),
      position: position as FantasyCalcPosition,
    };
    for (const key of ["sleeperId", "espnId", "mflId"] as const) {
      const candidate = source[key];
      if (candidate !== undefined && candidate !== null) {
        if (!stableId(candidate)) {
          throw new Error(`FantasyCalc row ${index} has an invalid ${key}`);
        }
        // PICK is a provider value category, not a canonical person. Keep
        // the row for coverage/reporting, but never carry an external player
        // crosswalk identifier that a downstream resolver could attach to a
        // canonical player.
        if (position !== "PICK") normalizedPlayer[key] = candidate.trim();
      }
    }
    return { player: normalizedPlayer, value };
  });
}

/**
 * Fetch the documented current values endpoint. This function never builds a
 * provider URL from user/environment input and never throws provider errors;
 * callers receive safe, typed error metadata instead.
 */
export async function fetchFantasyCalcValues(
  context: FantasyCalcContext,
  options: FantasyCalcFetchOptions = {},
): Promise<FantasyCalcFetchResult> {
  const metadata = responseMetadata(context);
  if (!isValidContext(context)) {
    return errorResult(context, metadata, {
      code: "INVALID_CONTEXT",
      message: "FantasyCalc context is missing a supported persisted value.",
      retryable: false,
    });
  }

  const config = options.config ?? defaultConfig();
  if (
    typeof config.enabled !== "boolean" ||
    (config.currentSeason !== null &&
      (!Number.isSafeInteger(config.currentSeason) || config.currentSeason <= 0))
  ) {
    return errorResult(context, metadata, {
      code: "INVALID_CONFIG",
      message: "FantasyCalc server configuration is invalid.",
      retryable: false,
    });
  }
  if (!config.enabled || config.currentSeason === null) {
    return errorResult(context, metadata, {
      code: "DISABLED",
      message:
        "FantasyCalc is disabled until explicit server permission and a current dataset season are configured.",
      retryable: false,
    });
  }
  if (config.currentSeason !== context.season) {
    return errorResult(context, metadata, {
      code: "SEASON_MISMATCH",
      message: "FantasyCalc current dataset season does not match persisted league season.",
      retryable: false,
    });
  }

  const timeoutMs = positiveFiniteConfig(
    config.timeoutMs,
    DEFAULT_FANTASY_CALC_TIMEOUT_MS,
    60_000,
  );
  const maxResponseBytes = positiveFiniteConfig(
    config.maxResponseBytes,
    DEFAULT_FANTASY_CALC_MAX_RESPONSE_BYTES,
    10_000_000,
  );
  const query = new URLSearchParams({
    isDynasty: String(context.isDynasty),
    numQbs: context.numQbs,
    numTeams: context.numTeams,
    ppr: context.ppr,
    tep: context.tep,
  });
  const url = `${FANTASY_CALC_VALUES_URL}?${query.toString()}`;
  const controller = new AbortController();
  const transport = options.transport ?? defaultTransport;
  let response: FantasyCalcTransportResponse;
  try {
    response = await withTimeout(
      transport({
        url,
        method: "GET",
        signal: controller.signal,
        headers: { Accept: "application/json" },
      }),
      timeoutMs,
      controller,
    );
  } catch (error) {
    const timedOut = error instanceof FantasyCalcTimeoutError;
    return errorResult(context, metadata, {
      code: timedOut ? "TIMEOUT" : "TRANSPORT_ERROR",
      message: timedOut
        ? "FantasyCalc request timed out."
        : "FantasyCalc could not be reached.",
      retryable: true,
    });
  }

  if (response.status === 401 || response.status === 403) {
    return errorResult(context, metadata, {
      code: "UNAUTHORIZED",
      message: "FantasyCalc authorization was rejected.",
      httpStatus: response.status,
      retryable: false,
    });
  }
  if (response.status === 429) {
    return errorResult(context, metadata, {
      code: "RATE_LIMITED",
      message: "FantasyCalc rate-limited the request.",
      httpStatus: response.status,
      retryAfterSeconds: parseFantasyCalcRetryAfter(response.headers),
      retryable: true,
    });
  }
  if (response.status < 200 || response.status >= 300) {
    return errorResult(context, metadata, {
      code: "HTTP_ERROR",
      message: `FantasyCalc returned HTTP ${response.status}.`,
      httpStatus: response.status,
      retryable: response.status >= 500,
    });
  }

  let body: string;
  try {
    body = await withTimeout(
      readBody(response, maxResponseBytes),
      timeoutMs,
      controller,
    );
  } catch (error) {
    if (error instanceof FantasyCalcTimeoutError) {
      return errorResult(context, metadata, {
        code: "TIMEOUT",
        message: "FantasyCalc response body timed out.",
        retryable: true,
      });
    }
    if (error instanceof FantasyCalcResponseTooLargeError) {
      return errorResult(context, metadata, {
        code: "RESPONSE_TOO_LARGE",
        message: "FantasyCalc response exceeded the configured byte limit.",
        retryable: false,
      });
    }
    return errorResult(context, metadata, {
      code: "TRANSPORT_ERROR",
      message: "FantasyCalc response body could not be read.",
      retryable: true,
    });
  }

  if (body.trim().length === 0) {
    return errorResult(context, metadata, {
      code: "EMPTY_RESPONSE",
      message: "FantasyCalc returned an empty response.",
      retryable: true,
    });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return errorResult(context, metadata, {
      code: "MALFORMED_RESPONSE",
      message: "FantasyCalc returned invalid JSON.",
      retryable: false,
    });
  }

  let rows: FantasyCalcValueRow[];
  try {
    rows = normalizeRows(payload);
  } catch {
    return errorResult(context, metadata, {
      code: "MALFORMED_RESPONSE",
      message: "FantasyCalc returned an invalid values payload.",
      retryable: false,
    });
  }
  if (rows.length === 0) {
    return errorResult(context, metadata, {
      code: "EMPTY_RESPONSE",
      message: "FantasyCalc returned no player values.",
      retryable: true,
    });
  }
  metadata.rowCount = rows.length;
  return {
    ok: true,
    rows,
    metadata,
    context,
    error: null,
  };
}
