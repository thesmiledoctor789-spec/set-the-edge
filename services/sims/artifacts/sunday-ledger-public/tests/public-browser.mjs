/** Anonymous read flow. Fixture interception never writes or publishes data. */
import { chromium, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../../", import.meta.url));
const base = "http://127.0.0.1:80";
const fixture = JSON.parse(execFileSync("python", ["-c", `
import runpy,json
from src.public_publish import snapshot
x=runpy.run_path('tests/test_public_publication.py')
obs=x['observation']()
obs['results']['summary'].update(win_probability_home=.65,home_cover_probability=.54,over_probability=.53)
record=dict(tier='Unlocked',sim_timestamp=obs['saved_at'],ats_result='W',ou_result='W',status='graded',line_spread=7,line_total=44.5,ats_pick_team='ARI',ou_direction='Over')
data=snapshot(x['game'](),obs,record=record,line_history=[dict(timestamp='2026-11-01T17:59:00Z',spread=8,total=45)])
print(json.dumps({'games':[data]}))
`], {cwd: root, encoding: "utf8"}));
await mkdir(root + "/generated-artifacts/public-tests", {recursive: true});
const browser = await chromium.launch({headless:true,args:["--no-sandbox"],
  ...(process.env.TEST_CHROMIUM_PATH ? {executablePath:process.env.TEST_CHROMIUM_PATH} : {})});
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(base);
  await expect(page.getByText("Nothing published yet", {exact:true})).toBeVisible();
  await page.getByRole("link", {name:"Record",exact:true}).click();
  await expect(page.getByRole("heading", {name:"The record",exact:true})).toBeVisible();
  await page.getByRole("link", {name:"Methodology",exact:true}).click();
  await expect(page.locator("footer")).toContainText("1-800-GAMBLER");
  await page.goto(base + "/game/NOT_PUBLISHED");
  await expect(page.getByText("Game not published",{exact:true})).toBeVisible();
  console.log("Real anonymous empty Board, Record, Methodology and missing game: PASS");
  await page.goto(base + "/admin/");
  await expect(page.getByText("Sunday Ledger Access",{exact:true})).toBeVisible({timeout:45000});
  await expect(page.getByRole("button",{name:"Sign In",exact:true})).toBeVisible();
  console.log("Real admin password gate: PASS (no sign-in attempted)");
  await page.route("**/api/public/ledger", route => route.fulfill({json:fixture}));
  for (const width of [1280,390]) {
    await page.setViewportSize({width,height:844});
    await page.goto(base);
    await page.getByTestId("card-game-2026_08_ARI_DAL").click();
    await expect(page.getByText("Player projections",{exact:true})).toBeVisible();
    await expect(page.getByRole("cell",{name:"A Player",exact:true})).toBeVisible();
    await expect(page.getByText("Starting QBs",{exact:true})).toBeVisible();
    await expect(page.getByText("Weather / roof",{exact:true})).toBeVisible();
    await expect(page.getByText("Key injuries",{exact:true})).toBeVisible();
    await expect(page.locator("svg.recharts-surface").first()).toBeVisible();
    const chart = page.locator(".recharts-wrapper").first();
    await chart.hover();
    await expect(page.locator("body")).not.toContainText("NaN");
    await page.screenshot({path:root+`/generated-artifacts/public-tests/game-${width}.png`,fullPage:true});
    await page.getByRole("link",{name:"Record",exact:true}).click();
    await expect(page.getByTestId("row-game-2026_08_ARI_DAL")).toContainText("Unlocked");
    await expect(page.getByTestId("card-tier-Unlocked")).toContainText("1-0");
    await page.getByTestId("select-week").selectOption("8");
    await expect(page.getByTestId("row-game-2026_08_ARI_DAL")).toBeVisible();
    await expect(page.getByRole("button",{name:/Sim this|Lock picks|Publish|Refresh scores/i})).toHaveCount(0);
    console.log(`Browser-only serialized fixture, Board -> Game -> Record ${width}px: PASS`);
  }
  expect(errors).toEqual([]);
  console.log("Application browser errors: none");
} finally {await browser.close();}
