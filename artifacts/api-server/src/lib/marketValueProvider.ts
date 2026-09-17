import type { MarketValueContext } from "./marketValueContext";

/**
 * Provider-neutral bulk data contract. Provider adapters normalize their
 * native payloads here before market-value mapping/persistence sees them.
 */
export interface ExternalMarketValue {
  providerPlayerId: string;
  displayName: string;
  team: string | null;
  position: string;
  /** A provider may omit a format key when no value is available. */
  values: Readonly<Partial<Record<string, number>>>;
}

export interface ExternalMarketValueDataset {
  values: ExternalMarketValue[];
  /** Provider calculation timestamp by the provider's documented format key. */
  valuesAsOf: Readonly<Record<string, string>>;
}

export interface MarketValueProviderError {
  code: string;
  message: string;
  endpoint: string;
  httpStatus?: number;
  retryAfterSeconds?: number;
  retryable: boolean;
}

export type MarketValueProviderResult =
  | {
      ok: true;
      dataset: ExternalMarketValueDataset;
      metadata: { endpoint: string; requestedAt: string; rowCount: number };
      error: null;
    }
  | {
      ok: false;
      dataset: null;
      metadata: { endpoint: string; requestedAt: string; rowCount: 0 };
      error: MarketValueProviderError;
    };

/** Stable boundary between provider adapters and core market-value services. */
export interface MarketValueProvider {
  readonly id: string;
  fetchPlayers(context: MarketValueContext): Promise<MarketValueProviderResult>;
}