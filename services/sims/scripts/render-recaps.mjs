import {readFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {renderRecap,recapKinds} from '../artifacts/sunday-ledger-public/scripts/recap-template.mjs';
const [source,destination]=process.argv.slice(2);
const data=JSON.parse(await readFile(source,'utf8'));
await mkdir(destination,{recursive:true});
let executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
if(!executablePath) {
  try { executablePath=execFileSync('which',['chromium'],{encoding:'utf8'}).trim(); } catch {}
}
const launch=()=>chromium.launch({headless:true,executablePath:executablePath||undefined,args:['--no-sandbox']});
const maxPages=Number(process.env.RENDER_BROWSER_MAX_PAGES||10);
if(!Number.isInteger(maxPages)||maxPages<1) throw new Error('RENDER_BROWSER_MAX_PAGES must be a positive integer');
let browser=await launch();
let rendered=0;
try {
  const height=1350;
  // 1080x1350 cards, numbered in posting order: four, or five for a week that has backup props.
  for(const [index,kind] of recapKinds(data).entries()) {
      if(rendered>=maxPages){await browser.close();browser=await launch();rendered=0;}
      const page=await browser.newPage({viewport:{width:1080,height},deviceScaleFactor:1});
      try {
      await page.setContent(renderRecap(data,kind,1080,height),{waitUntil:'networkidle'});
      await page.evaluate(()=>document.fonts.ready);
      const fits = await page.evaluate(() => {
        const body = document.querySelector('.bd');
        const boundary = document.querySelector('.note') || document.querySelector('.ft');
        const rows = [...body.querySelectorAll('.gr,.pr,.sm,.empty')];
        return rows.every(row => row.getBoundingClientRect().bottom <= boundary.getBoundingClientRect().top + 1)
          && document.querySelector('.ft').getBoundingClientRect().bottom <= document.querySelector('.card').getBoundingClientRect().bottom + 1;
      });
      if (!fits) throw new Error(`Recap layout overflow: ${kind}`);
      await page.screenshot({path:resolve(destination,`${index+1}-${kind}.png`)});
      } finally {await page.close();}
      rendered++;
  }
} finally {await browser.close();}
