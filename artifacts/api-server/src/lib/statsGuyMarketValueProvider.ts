import type { MarketValueProvider } from "./marketValueProvider";
import { fetchStatsGuyPlayers } from "./statsGuyClient";

/** Adapts Stats Guy's format-complete `/players` response to neutral values. */
export const statsGuyMarketValueProvider: MarketValueProvider = {
  id: "statsguy",
  async fetchPlayers(context) {
    const result = await fetchStatsGuyPlayers(context);
    if (!result.ok) {
      return {
        ok: false,
        dataset: null,
        metadata: {
          endpoint: result.metadata.endpoint,
          requestedAt: result.metadata.requestedAt,
          rowCount: 0,
        },
        error: {
          code: result.error.code,
          message: result.error.message,
          endpoint: result.error.endpoint,
          ...(result.error.httpStatus === undefined
            ? {}
            : { httpStatus: result.error.httpStatus }),
          ...(result.error.retryAfterSeconds === undefined
            ? {}
            : { retryAfterSeconds: result.error.retryAfterSeconds }),
          retryable: result.error.retryable,
        },
      };
    }
    return {
      ok: true,
      dataset: {
        valuesAsOf: result.dataset.valuesAsOf,
        values: result.dataset.players.map((player) => ({
          providerPlayerId: player.id,
          displayName: player.name,
          team: player.team,
          position: player.position,
          values: player.value,
        })),
      },
      metadata: {
        endpoint: result.metadata.endpoint,
        requestedAt: result.metadata.requestedAt,
        rowCount: result.metadata.rowCount,
      },
      error: null,
    };
  },
};