// Usage: node scripts/render-prop-sheet.mjs <data.json> <out.png> [recap]
// Renders the prop sheet graphic for one game 1080 wide, up to 1350 tall (2x pixels). With "recap" it draws the results version.
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {renderPropSheet,renderPropSheetRecap} from '../artifacts/sunday-ledger-public/scripts/prop-sheet-template.mjs';
const [source,out,mode]=process.argv.slice(2);
const data=JSON.parse(await readFile(source,'utf8'));
let executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
if(!executablePath) {
  try { executablePath=execFileSync('which',['chromium'],{encoding:'utf8'}).trim(); } catch {}
}
const browser=await chromium.launch({headless:true,executablePath:executablePath||undefined,args:['--no-sandbox']});
try {
  const page=await browser.newPage({viewport:{width:1080,height:1350},deviceScaleFactor:2});
  await page.setContent((mode==='recap'?renderPropSheetRecap:renderPropSheet)(data),{waitUntil:'networkidle'});
  await page.evaluate(()=>document.fonts.ready);
  // The card is 1350 tall when full and shorter when it has fewer rows: shoot exactly the card's own height.
  const height=await page.evaluate(()=>Math.round(document.body.getBoundingClientRect().height));
  await page.setViewportSize({width:1080,height});
  await page.screenshot({path:out});
} finally {await browser.close();}
