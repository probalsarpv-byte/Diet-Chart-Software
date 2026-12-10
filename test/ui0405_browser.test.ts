/** UI04/05 real-app smoke/regression checks. Requires fresh static export and a synthetic/local workspace. */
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
  assert.ok(fs.existsSync(path.join(out,'index.html')),'Build static export first; use demo/local synthetic configuration only.');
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
    await page.locator('button:has-text("ডেমো কেস লোড করুন"), button:has-text("Load Demo")').first().click();
    async function nav(id:string){
      if((page.viewportSize()?.width||0)<1024){await page.getByRole('button',{name:'Toggle navigation menu'}).click();}
      await page.locator(`[data-testid="nav-tab-${id}"]:visible`).click();
    }
    async function visible(selector:string){await page.locator(selector).first().waitFor({state:'visible',timeout:10000});}
    async function noOverflow(p:Page,label:string){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`${label}: document overflow`);}
    await nav('protocol_studio');
    // A fresh demo may not contain a protocol; generate a draft only if the existing screen permits it.
    await visible('[data-testid="protocol-studio-root"]');
    if(!(await page.locator('.ui04-protocol').count())){
      const draft=page.locator('[data-testid="protocol-studio-root"] button').first();
      assert.ok(await draft.count(),'No protocol draft action available');await draft.click();
    }
    await visible('.ui04-protocol');
    assert.equal(await page.locator('.ui04-nav-group').count(),3);
    assert.equal(await page.locator('[data-testid^="ui04-protocol-tab-"]').count(),9);
    await page.locator('[data-testid="ui04-protocol-tab-hydration"]').click();
    assert.equal(await page.locator('[data-testid="ui04-protocol-tab-hydration"]').getAttribute('aria-pressed'),'true');
    await page.locator('[data-testid="ui04-protocol-tab-safety"]').click();
    assert.equal(await page.locator('[data-testid="ui04-protocol-tab-safety"]').getAttribute('aria-pressed'),'true');
    await noOverflow(page,'protocol desktop');
    await nav('report');await visible('.ui04-reports');
    await page.locator('[data-testid="btn-mode-patient"]').click();await visible('.ui04-release-status');
    const ready=await page.locator('.ui04-release-status').getAttribute('data-ready');
    assert.equal(await page.locator('[data-testid="btn-print-report"]').isDisabled(),ready!=='true');
    // Never click release or approval controls during this UI-only test.
    await page.locator('[data-testid="btn-mode-clinician"]').click();await visible('.ui04-report-tabs');
    assert.equal(await page.locator('[data-testid="btn-mode-clinician"]').getAttribute('aria-pressed'),'true');
    await noOverflow(page,'report desktop');
    await nav('followup');await visible('.ui04-followup');
    assert.equal(await page.locator('.ui04-followup-nav button').count(),6);
    await page.locator('[data-testid="subtab-r11-practice"]').click();await visible('[data-testid="r11-practice-studio"]');
    assert.equal(await page.locator('[data-testid="subtab-r11-practice"]').getAttribute('aria-pressed'),'true');
    await nav('pre_intervention_report');await visible('.ui04-pre-report');
    await page.setViewportSize({width:390,height:844});
    const toggle=page.getByRole('button',{name:'Toggle navigation menu'});
    await toggle.click();await visible('.ui05-mobile-drawer');
    const drawer=page.locator('.ui05-mobile-drawer');
    assert.equal(await drawer.getAttribute('aria-modal'),'true');
    assert.ok(await drawer.evaluate(e=>e.contains(document.activeElement)),'Initial drawer focus');
    for(let n=0;n<25;n++){await page.keyboard.press('Tab');assert.ok(await drawer.evaluate(e=>e.contains(document.activeElement)),'Tab focus must remain in drawer');}
    for(let n=0;n<3;n++){await page.keyboard.press('Shift+Tab');assert.ok(await drawer.evaluate(e=>e.contains(document.activeElement)),'Reverse focus must remain in drawer');}
    await page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'});
    assert.ok(await toggle.evaluate(e=>document.activeElement===e),'Restore focus to navigation trigger');
    await nav('report');await visible('.ui04-reports');await noOverflow(page,'report mobile');
    await nav('followup');await visible('.ui04-followup');await noOverflow(page,'followup mobile');
    await nav('protocol_studio');await visible('.ui04-protocol');await noOverflow(page,'protocol mobile');
    await page.emulateMedia({reducedMotion:'reduce'});
    await toggle.click();await visible('.ui05-mobile-drawer');await page.setViewportSize({width:1440,height:900});await drawer.waitFor({state:'hidden'});
    assert.ok(await page.evaluate(()=>document.body.style.overflow!=='hidden'),'Scroll lock restored on resize');
    assert.deepEqual(runtimeErrors,[],'Browser runtime errors');
    console.log('PASS: UI04/05 local synthetic workflow, mobile focus and responsive navigation; not clinical validation.');
  }finally{await browser?.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
