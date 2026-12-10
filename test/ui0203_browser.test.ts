/** Real UI smoke/regression checks. Requires fresh static export and a synthetic/local workspace. */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
const out = path.resolve('out');
const mime: Record<string,string> = {'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png','.woff2':'font/woff2'};
const server = http.createServer((req,res)=>{
  try {
    let p = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname).replace(/^\/Diet-Chart-Software(?=\/|$)/,'');
    if(p.endsWith('/')) p+='index.html';
    const file=path.resolve(out,'.'+p);
    if(!file.startsWith(out+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);
  } catch {res.writeHead(400);res.end();}
});
async function run(){
  assert.ok(fs.existsSync(path.join(out,'index.html')),'Build static export first. Use synthetic/local test configuration.');
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const url=`http://127.0.0.1:${address.port}/Diet-Chart-Software/`;
  let browser:Browser|undefined;
  try {
    try{browser=await chromium.launch({channel:'chrome',headless:true});}catch{browser=await chromium.launch({headless:true});}
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const runtimeErrors:string[]=[];page.on('pageerror',e=>runtimeErrors.push(e.message));
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.locator('[data-testid="nav-tab-dashboard"]').waitFor({timeout:15000});
    const demo=page.locator('button:has-text("ডেমো কেস লোড করুন"), button:has-text("Load Demo")').first();
    await demo.click();
    async function nav(id:string){
      if((page.viewportSize()?.width||0)<1024){await page.getByRole('button',{name:'Toggle navigation menu'}).click();}
      await page.locator(`[data-testid="nav-tab-${id}"]:visible`).click();
    }
    async function visible(selector:string){await page.locator(selector).first().waitFor({state:'visible',timeout:10000});}
    async function noOverflow(p:Page,label:string){
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`${label}: document overflow; inspect visible layout`);
    }
    await nav('patients');await visible('.ui02-patients');
    await visible('.ui02-directory');await visible('.ui02-dossier');
    assert.equal(await page.locator('.ui02-directory select option[value="lactation"]').count(),1);
    await page.locator('.ui02-directory input[type="text"]').fill('CB01_NO_MATCH_SYNTHETIC');
    await page.locator('.ui02-directory input[type="text"]').fill('');
    await noOverflow(page,'patient registry desktop');
    await nav('assessment');await visible('.ui02-assessment-form');
    await page.locator('[data-testid="assessment-step-nav-step_demographics"]').click();
    assert.equal(await page.locator('[data-testid="assessment-step-nav-step_demographics"]').getAttribute('aria-current'),'step');
    await visible('.ui02-desktop-snapshot');await noOverflow(page,'assessment desktop');
    await nav('clinical_intelligence');await visible('.ui03-intelligence');
    assert.equal(await page.locator('.ui03-analysis-group').count(),3);
    assert.equal(await page.locator('.ui03-analysis-buttons button').count(),11);
    await page.locator('.ui03-analysis-buttons button').nth(1).click();
    assert.equal(await page.locator('.ui03-analysis-buttons [aria-pressed="true"]').count(),1);
    await noOverflow(page,'analysis desktop');
    await nav('diet');await visible('.ui03-diet');await visible('.ui03-inspector');
    assert.equal(await page.locator('[data-testid^="day-tab-"]').count(),7);
    await page.locator('[data-testid="day-tab-2"]').click();
    assert.equal(await page.locator('[data-testid="day-tab-2"]').getAttribute('aria-selected'),'true');
    await page.locator('a[href="#ui03-nutrient-inspector"]').click();
    await noOverflow(page,'diet desktop');
    await page.setViewportSize({width:390,height:844});
    await nav('assessment');await visible('.ui02-snapshot-toggle');
    await page.locator('.ui02-snapshot-toggle').click();await visible('#ui02-mobile-snapshot');
    await page.locator('.ui02-snapshot-toggle').click();
    await noOverflow(page,'assessment mobile');
    await nav('diet');await visible('.ui03-day-tabs');await noOverflow(page,'diet mobile');
    assert.deepEqual(runtimeErrors,[],'Browser runtime errors');
    console.log('PASS: UI02/03 desktop and mobile workspace navigation, sections and basic overflow checks. Not clinical validation.');
  }finally{await browser?.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
