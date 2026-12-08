import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

// Fresh static build and synthetic browser context only.
async function run(){
 const root=path.resolve(process.cwd(),'out');
 assert.ok(fs.existsSync(path.join(root,'index.html')),'Run npm run build first');
 const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.ico':'image/x-icon','.png':'image/png'};
 const server=http.createServer((req,res)=>{
  try{const reqPath=decodeURIComponent((req.url||'/').split('?')[0]).replace(/^\/Diet-Chart-Software(?=\/|$)/,'');let fp=path.resolve(root, '.'+(reqPath.startsWith('/')?reqPath:'/'+reqPath));
   if(fp!==root&&!fp.startsWith(root+path.sep)){res.writeHead(403).end();return;}
   if(fs.existsSync(fp)&&fs.statSync(fp).isDirectory())fp=path.join(fp,'index.html');
   if(!fs.existsSync(fp)){res.writeHead(404).end();return;}
   res.writeHead(200,{'Content-Type':mime[path.extname(fp)]||'application/octet-stream'});fs.createReadStream(fp).pipe(res);
  }catch{res.writeHead(400).end();}
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
 try{
  try{browser=await chromium.launch({channel:'chrome',headless:true});}catch{try{browser=await chromium.launch({channel:'msedge',headless:true});}catch{browser=await chromium.launch({headless:true});}}
  const context=await browser.newContext({viewport:{width:1440,height:900}});const page=await context.newPage();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  const address=server.address() as {port:number};await page.goto(`http://127.0.0.1:${address.port}/Diet-Chart-Software/`,{waitUntil:'networkidle'});
  const demo=page.locator('button:has-text("ডেমো কেস লোড করুন"), button:has-text("Load Demo")').first();if(await demo.count())await demo.click();
  await page.getByTestId('nav-tab-assessment').click();
  await page.getByTestId('assessment-step-nav-step_specialty').click();await page.getByTestId('r1920-step-specialty').waitFor();
  const sports=page.getByTestId('r1920-question-r19_sports_context');await sports.locator('button').nth(0).click();await page.getByTestId('r1920-question-r19_sports_training_pattern').waitFor();
  await sports.locator('button').nth(1).click();assert.equal(await page.getByTestId('r1920-question-r19_sports_training_pattern').count(),0);
  await page.getByTestId('r1920-next-specialty').click();await page.getByTestId('r1920-step-behaviour').waitFor();
  const cost=page.getByTestId('r1920-question-r20_primary_barrier');await cost.locator('button').nth(0).click();await page.getByTestId('r1920-question-r20_barrier_cost_detail').waitFor();
  await page.getByTestId('r1920-question-r20_food_access_worry').locator('button').nth(0).click();
  assert.match(await page.getByTestId('r1920-practical-summary').innerText(),/বাধা|concern/i);
  await page.getByTestId('r1920-next-behaviour').click();await page.getByTestId('assessment-step-nav-step_labs').waitFor();
  await page.getByTestId('assessment-step-nav-step_behaviour').click();assert.equal(await page.getByTestId('r1920-question-r20_primary_barrier').locator('button').nth(0).getAttribute('aria-pressed'),'true');
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),'Assessment mobile horizontal overflow');
  await page.setViewportSize({width:1440,height:900});
  await page.getByTestId('nav-tools-menu').click();
  await page.getByTestId('nav-subtab-conditions').click();
  await page.getByTestId('subtab-r1920-specialty-studio').waitFor();
  await page.getByTestId('subtab-r1920-specialty-studio').click();
  await page.getByTestId('r1920-specialty-studio').waitFor();
  await page.getByTestId('r19-supplement-review').waitFor();
  assert.deepEqual(errors,[],'Browser runtime errors');console.log('R19/R20 browser smoke passed: adaptive branches, navigation, in-session answers, mobile layout, specialty and supplement review.');await context.close();
 }finally{await browser?.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
