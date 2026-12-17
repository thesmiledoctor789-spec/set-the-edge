// One-off importer: loads the reference workbook's real season prop lines
// (converted to the standard admin-upload CSV at /tmp/workbook-props.csv)
// through the SAME code path as the admin upload endpoint, then removes the
// fabricated 'seed' rows for the season. Run with:
//   pnpm --filter @workspace/api-server exec tsx scripts/import-workbook-props.ts
import { readFileSync } from "node:fs";
import { db, playerPropLinesTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { SEASON } from "../src/lib/playerProps/config.js";
import { parseCsvUpload } from "../src/lib/playerProps/csvUpload.js";
import {
  buildAdminInsertRows,
  recordUnmatched,
  upsertLines,
} from "../src/lib/playerProps/refresh.js";

async function main() {
  const body = readFileSync("/tmp/workbook-props.csv", "utf8");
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
    console.log(`  unmatched: ${u.rawName} (${u.market}) - ${u.reason}`);
  }
  // Workbook data supersedes the fabricated sample: drop seed rows.
  await db
    .delete(playerPropLinesTable)
    .where(
      and(
        eq(playerPropLinesTable.season, SEASON),
        eq(playerPropLinesTable.source, "seed"),
      ),
    );
  console.log("seed rows deleted");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
