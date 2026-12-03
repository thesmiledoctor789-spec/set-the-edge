import {chromium} from 'playwright';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const browser=await chromium.launch({headless:true,executablePath:execFileSync('which',['chromium'],{encoding:'utf8'}).trim(),args:['--no-sandbox']});
try {
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const body=await readFile('generated-artifacts/phase15/public-ledger.json','utf8');
  await page.route('**/api/public/ledger',route=>route.fulfill({contentType:'application/json',body}));
  await page.goto('http://127.0.0.1:80/props');
  await page.getByTestId('select-prop-game').selectOption('2026_09_JAX_BAL');
  await page.getByTestId('select-prop-type').selectOption('rec_yds');
  await page.screenshot({path:'generated-artifacts/phase15/props-filtered-type.png',fullPage:true});
  await page.getByTestId('button-prop-clear').click();
  await page.getByTestId('select-prop-position').selectOption('QB');
  await page.getByTestId('select-prop-type').selectOption('pass_yds');
  await page.screenshot({path:'generated-artifacts/phase15/props-filtered-position.png',fullPage:true});
} finally {await browser.close();}
