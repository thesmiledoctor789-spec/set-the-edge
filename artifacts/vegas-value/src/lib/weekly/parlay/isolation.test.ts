// Spec item 29: season-long data isolation. The Parlay Engine + UI must import
// ONLY weekly-scoped modules — never the season-long projection/rank/ADP/
// draft-profile pipeline (src/lib/vegas, src/lib/market, src/lib/props,
// src/lib/scoring). This guards against a weekly parlay leg ever contaminating a
// season-long calculation.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = [
  "src/lib/weekly/parlay",
  "src/components/weekly/parlay",
  "src/hooks/useParlay.tsx",
];

const FORBIDDEN = [
  "@/lib/vegas",
  "@/lib/market",
  "@/lib/props",
  "@/lib/scoring",
  "/lib/vegas",
  "/lib/market",
  "/lib/props",
  "/lib/scoring",
];

function collectFiles(path: string): string[] {
  const st = statSync(path);
  if (st.isFile()) return path.endsWith(".ts") || path.endsWith(".tsx") ? [path] : [];
  return readdirSync(path).flatMap((entry) => collectFiles(join(path, entry)));
}

describe("parlay season-long isolation (spec item 29)", () => {
  it("no parlay source imports a season-long module", () => {
    const cwd = process.cwd();
    const files = ROOTS.flatMap((r) => collectFiles(join(cwd, r)));
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
      const src = readFileSync(file, "utf8");
      for (const bad of FORBIDDEN) {
        if (src.includes(`"${bad}`) || src.includes(`'${bad}`)) {
          offenders.push(`${file} → ${bad}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
