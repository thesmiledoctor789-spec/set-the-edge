// Parsing + validation for the admin CSV upload of player-prop lines.
// Pure function (no DB / no network) so it is unit-testable. Bad rows are
// rejected with itemized errors; good rows never silently dropped.

import { isMarketKey, normalizeMarketKey } from "./config.js";
import type { RawPropRow } from "./parse.js";

const VALID_POSITIONS = new Set(["QB", "RB", "WR", "TE"]);

export interface CsvRowError {
  line: number; // 1-based line number in the CSV body (excluding header)
  errors: string[];
}

export interface ParsedCsvRow extends RawPropRow {
  team: string;
  position: string;
}

export interface CsvParseResult {
  rows: ParsedCsvRow[]; // valid rows
  errors: CsvRowError[]; // itemized per-row errors
}

const EXPECTED_HEADER = [
  "name",
  "team",
  "position",
  "market",
  "sportsbook",
  "line",
  "over_odds",
  "under_odds",
];

function splitCsvLine(line: string): string[] {
  // Minimal CSV: supports simple quoted fields with commas inside quotes.
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function parseOdds(v: string): { value: number | null; error?: string } {
  const t = v.trim();
  if (t === "" || t.toLowerCase() === "null") return { value: null };
  const n = Number(t);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return { value: null, error: `odds "${v}" must be an integer` };
  }
  return { value: n };
}

/**
 * Parse a CSV body with header:
 *   name,team,position,market,sportsbook,line,over_odds,under_odds
 * Returns valid rows and per-row itemized errors. `lastUpdated` on returned
 * rows is set to `uploadedAt`.
 */
export function parseCsvUpload(
  body: string,
  uploadedAt: Date,
): CsvParseResult {
  const rows: ParsedCsvRow[] = [];
  const errors: CsvRowError[] = [];

  const rawLines = body
    .split(/\r?\n/)
    .map((l) => l)
    .filter((l, i) => !(i > 0 && l.trim() === "")); // keep header, drop blank data lines

  if (rawLines.length === 0 || rawLines[0].trim() === "") {
    return { rows, errors: [{ line: 0, errors: ["empty CSV"] }] };
  }

  const header = splitCsvLine(rawLines[0]).map((h) => h.toLowerCase());
  const headerOk =
    header.length === EXPECTED_HEADER.length &&
    EXPECTED_HEADER.every((h, i) => header[i] === h);
  if (!headerOk) {
    return {
      rows,
      errors: [
        {
          line: 0,
          errors: [`header must be exactly: ${EXPECTED_HEADER.join(",")}`],
        },
      ],
    };
  }

  for (let i = 1; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (line.trim() === "") continue;
    const dataLine = i; // 1-based data line number
    const cols = splitCsvLine(line);
    const rowErrors: string[] = [];

    if (cols.length !== EXPECTED_HEADER.length) {
      rowErrors.push(
        `expected ${EXPECTED_HEADER.length} columns, got ${cols.length}`,
      );
      errors.push({ line: dataLine, errors: rowErrors });
      continue;
    }

    const [name, team, position, marketRaw, sportsbook, lineStr, overStr, underStr] =
      cols;

    if (!name) rowErrors.push("name is required");
    if (!team) rowErrors.push("team is required");

    const pos = position.toUpperCase();
    if (!VALID_POSITIONS.has(pos)) {
      rowErrors.push(`position "${position}" must be one of QB, RB, WR, TE`);
    }

    const market = normalizeMarketKey(marketRaw);
    if (!market || !isMarketKey(market)) {
      rowErrors.push(`market "${marketRaw}" is not a recognized market key`);
    }

    if (!sportsbook) rowErrors.push("sportsbook is required");

    const lineNum = Number(lineStr.trim());
    if (lineStr.trim() === "" || !Number.isFinite(lineNum)) {
      rowErrors.push(`line "${lineStr}" must be a number`);
    }

    const over = parseOdds(overStr);
    if (over.error) rowErrors.push(over.error);
    const under = parseOdds(underStr);
    if (under.error) rowErrors.push(under.error);

    if (rowErrors.length > 0) {
      errors.push({ line: dataLine, errors: rowErrors });
      continue;
    }

    rows.push({
      rawName: name,
      team: team.toUpperCase(),
      position: pos,
      market: market!,
      sportsbook,
      line: lineNum,
      overOdds: over.value,
      underOdds: under.value,
      lastUpdated: uploadedAt,
    });
  }

  return { rows, errors };
}
