// One-off importer: loads the BettingPros 2026 season-long player futures
// dataset (data-imports/bettingpros_season_props_2026.csv, converted to the
// standard admin-upload CSV at /tmp/bettingpros-admin.csv) through the SAME
// code path as the admin upload endpoint (parse → validate → match → upsert →
// unmatched diagnostics). After a successful import it removes STALE
// admin_upload season rows (the previous reference-workbook import), which the
// BettingPros dataset supersedes at the same source tier. Run with:
//   pnpm --filter @workspace/api-server exec tsx scripts/import-bettingpros-props.ts
import { readFileSync } from "node:fs";
import { db, playerPropLinesTable } from "@workspace/db";
import { and, eq, lt } from "drizzle-orm";
import { SEASON } from "../src/lib/playerProps/config.js";
import { parseCsvUpload } from "../src/lib/playerProps/csvUpload.js";
import {
  buildAdminInsertRows,
  recordUnmatched,
  upsertLines,
} from "../src/lib/playerProps/refresh.js";

async function main() {
  const body = readFileSync("/tmp/bettingpros-admin.csv", "utf8");
  const uploadedAt = new Date();
  const { rows, errors } = parseCsvUpload(body, uploadedAt);
  if (errors.length > 0) {
    console.error("CSV errors:", JSON.stringify(errors, null, 2));
    process.exit(1);
  }
  const built = buildAdminInsertRows(rows);
  await upsertLines(built.lines);
  await recordUnmatched(built.unmatched);
  console.log(
    `inserted=${built.lines.length} unmatched=${built.unmatched.length}`,
  );
  for (const u of built.unmatched) {
    console.log(`  unmatched: ${u.rawName} (${u.market}) — ${u.reason}`);
  }
  // The BettingPros import supersedes the earlier workbook rows at the same
  // admin_upload tier: drop season admin_upload rows NOT touched by this
  // import (lastUpdated older than this run).
  const stale = await db
    .delete(playerPropLinesTable)
    .where(
      and(
        eq(playerPropLinesTable.season, SEASON),
        eq(playerPropLinesTable.scope, "season"),
        eq(playerPropLinesTable.source, "admin_upload"),
        lt(playerPropLinesTable.lastUpdated, uploadedAt),
      ),
    );
  console.log("stale admin_upload rows removed:", (stale as any)?.rowCount ?? "(driver has no rowCount)");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
