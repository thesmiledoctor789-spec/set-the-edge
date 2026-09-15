type DecimalParts = {
  digits: bigint;
  scale: number;
};

export type SleeperStandingPoints = {
  pointsFor: string | null;
  pointsAgainst: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decimalParts(value: unknown): DecimalParts | null {
  const text =
    typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : typeof value === "string" && value.trim() !== ""
        ? value.trim()
        : null;
  if (text === null || !/^\d+(?:\.\d*)?$/.test(text)) return null;

  const [whole, fraction = ""] = text.split(".");
  const digits = BigInt(`${whole}${fraction}` || "0");
  return {
    digits,
    scale: fraction.length,
  };
}

function canonicalInteger(value: unknown): bigint | null {
  const parsed = decimalParts(value);
  if (parsed === null || parsed.scale === 0) return parsed?.digits ?? null;
  if (parsed.digits % 10n ** BigInt(parsed.scale) !== 0n) return null;
  return parsed.digits / 10n ** BigInt(parsed.scale);
}

function formatScaledInteger(value: bigint, scale: number): string {
  if (scale === 0) return value.toString();
  const divisor = 10n ** BigInt(scale);
  const whole = value / divisor;
  const fraction = value % divisor;
  const fractionText = fraction.toString().padStart(scale, "0").replace(/0+$/, "");
  return fractionText.length > 0 ? `${whole}.${fractionText}` : whole.toString();
}

/**
 * Sleeper stores `fpts` and `fpts_against` as whole points and the matching
 * `*_decimal` fields as hundredths of a point. Keep this projection narrow so
 * the sync writer and read repair use exactly the same provider semantics.
 *
 * A fraction without its whole is not a total. Invalid values are unknown,
 * while an absent fraction leaves a valid whole untouched. `ppts` is
 * intentionally not consulted: it is potential points, not points against.
 */
function combineWholeAndHundredths(wholeValue: unknown, fractionValue: unknown): string | null {
  const whole = canonicalInteger(wholeValue);
  if (whole === null) return null;

  if (fractionValue === undefined || fractionValue === null) {
    return whole.toString();
  }

  const fraction = decimalParts(fractionValue);
  if (fraction === null) return null;
  const fractionLimit = 100n * 10n ** BigInt(fraction.scale);
  if (fraction.digits >= fractionLimit) return null;

  const scaledWhole = whole * 10n ** BigInt(fraction.scale + 2);
  return formatScaledInteger(
    scaledWhole + fraction.digits,
    fraction.scale + 2,
  );
}

export function projectSleeperStandingPoints(settings: unknown): SleeperStandingPoints {
  const source = isRecord(settings) ? settings : {};
  return {
    pointsFor: combineWholeAndHundredths(source.fpts, source.fpts_decimal),
    pointsAgainst: combineWholeAndHundredths(
      source.fpts_against,
      source.fpts_against_decimal,
    ),
  };
}