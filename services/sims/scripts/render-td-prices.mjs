// Usage: node scripts/render-td-prices.mjs <data.json> <out.png>
// Renders the TD price check for one day of games 1080 wide, up to 1350 tall (2x pixels).
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {renderTdPrices} from '../artifacts/sunday-ledger-public/scripts/td-prices-template.mjs';
const [source,out]=process.argv.slice(2);
const data=JSON.parse(await readFile(source,'utf8'));
let executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
if(!executablePath) {
  try { executablePath=execFileSync('which',['chromium'],{encoding:'utf8'}).trim(); } catch {}
}
const browser=await chromium.launch({headless:true,executablePath:executablePath||undefined,args:['--no-sandbox']});
try {
  const page=await browser.newPage({viewport:{width:1080,height:1350},deviceScaleFactor:2});
  await page.setContent(renderTdPrices(data),{waitUntil:'networkidle'});
  await page.evaluate(()=>document.fonts.ready);
  // The card is only as tall as its rows need: shoot exactly the card's own height.
  const tall=()=>page.evaluate(()=>Math.round(document.body.getBoundingClientRect().height));
  // A full card tightens its rows until it fits 1350 (never below 34px a row).
  for(let row=44;row>=34&&await tall()>1350;row-=2) await page.addStyleTag({content:`:root{--row:${row}px}`});
  const height=await tall();
  await page.setViewportSize({width:1080,height});
  await page.screenshot({path:out});
} finally {await browser.close();}
