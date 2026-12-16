// Usage: node scripts/render-game-card.mjs <data.json> <out.png>
// Renders the site-style game card for one game. The image is cropped to the card.
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {renderGameCard} from '../artifacts/sunday-ledger-public/scripts/game-card-template.mjs';
const [source,out]=process.argv.slice(2);
const data=JSON.parse(await readFile(source,'utf8'));
let executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
if(!executablePath) {
  try { executablePath=execFileSync('which',['chromium'],{encoding:'utf8'}).trim(); } catch {}
}
const browser=await chromium.launch({headless:true,executablePath:executablePath||undefined,args:['--no-sandbox']});
try {
  const page=await browser.newPage({viewport:{width:1200,height:900},deviceScaleFactor:2});
  await page.setContent(renderGameCard(data,1200),{waitUntil:'networkidle'});
  await page.evaluate(()=>document.fonts.ready);
  // Whole padded page, so the card keeps its margin and shadow on any background.
  await page.screenshot({path:out,fullPage:true});
} finally {await browser.close();}
