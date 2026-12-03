import {readFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {renderRecap,recapPages} from '../artifacts/sunday-ledger-public/scripts/recap-template.mjs';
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
  for(const height of [1350]) for(const kind of ['games','props','td','season']) {
    const pages=Array.from({length:recapPages(data,kind,1080,height)},(_,i)=>renderRecap(data,kind,1080,height,i+1));
    for(let i=0;i<pages.length;i++){
      if(rendered>=maxPages){await browser.close();browser=await launch();rendered=0;}
      const page=await browser.newPage({viewport:{width:1080,height},deviceScaleFactor:1});
      try {
      await page.setContent(pages[i],{waitUntil:'networkidle'});
      await page.evaluate(()=>document.fonts.ready);
      const fits = await page.evaluate(() => {
        const body = document.querySelector('.bd');
        const boundary = document.querySelector('.note') || document.querySelector('.ft');
        const rows = [...body.querySelectorAll('.g,.row,.seg,.two,.empty')];
        return rows.every(row => row.getBoundingClientRect().bottom <= boundary.getBoundingClientRect().top)
          && document.querySelector('.ft').getBoundingClientRect().bottom <= document.querySelector('.card').getBoundingClientRect().bottom;
      });
      if (!fits) throw new Error(`Recap layout overflow: ${kind}, page ${i+1}`);
      await page.screenshot({path:resolve(destination,`${kind}-1080x${height}${pages.length>1?`-${i+1}`:''}.png`)});
      } finally {await page.close();}
      rendered++;
    }
  }
} finally {await browser.close();}
