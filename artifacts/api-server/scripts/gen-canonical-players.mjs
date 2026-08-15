import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const srcPath = path.resolve(dir, "..", "..", "redraft", "src", "lib", "draft", "mockPlayers.ts");
const src = fs.readFileSync(srcPath, "utf8");

const rowRe = /name:\s*"([^"]+)",\s*position:\s*"([^"]+)",\s*nflTeam:\s*"([^"]+)"/g;
const players = [];
let m;
while ((m = rowRe.exec(src)) !== null) {
  players.push({ name: m[1], position: m[2], team: m[3] });
}

const header = `// Canonical NFL player list for player-prop matching. Extracted from the
// redraft artifact's 2026 consensus ADP snapshot
// (artifacts/redraft/src/lib/draft/mockPlayers.ts) into a static,
// dependency-free dataset the api-server can read at runtime. Regenerate with
// \`node scripts/gen-canonical-players.mjs\`.

export interface CanonicalPlayer {
  name: string;
  position: string; // QB | RB | WR | TE
  team: string; // NFL team abbreviation, e.g. "SF"
}

export const CANONICAL_PLAYERS: CanonicalPlayer[] = [
`;
const body = players
  .map(
    (p) =>
      `  { name: ${JSON.stringify(p.name)}, position: ${JSON.stringify(p.position)}, team: ${JSON.stringify(p.team)} },`,
  )
  .join("\n");

fs.writeFileSync(
  path.resolve(dir, "..", "src", "lib", "playerProps", "canonicalPlayers.ts"),
  header + body + "\n];\n",
);
console.log(`wrote ${players.length} canonical players`);
