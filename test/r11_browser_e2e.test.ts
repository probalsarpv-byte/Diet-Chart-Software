import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
async function run(){
 const root=path.resolve('out');assert.ok(fs.existsSync(path.join(root,'index.html')),'Run npm run build first');
 const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.ico':'image/x-icon','.png':'image/png'};
 const server=http.createServer((req,res)=>{try{const pathname=decodeURIComponent((req.url||'/').split('?')[0]).replace(/^\/Diet-Chart-Software(?=\/|$)/,'');let fp=path.resolve(root,'.'+(pathname.startsWith('/')?pathname:'/'+pathname));if(fp!==root&&!fp.startsWith(root+path.sep)){res.writeHead(403).end();return;}if(fs.existsSync(fp)&&fs.statSync(fp).isDirectory())fp=path.join(fp,'index.html');if(!fs.existsSync(fp)){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':mime[path.extname(fp)]||'application/octet-stream'});fs.createReadStream(fp).pipe(res);}catch{res.writeHead(400).end();}});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
 try{try{browser=await chromium.launch({channel:'chrome',headless:true});}catch{try{browser=await chromium.launch({channel:'msedge',headless:true});}catch{browser=await chromium.launch({headless:true});}}
 const context=await browser.newContext({viewport:{width:1440,height:900}});const page=await context.newPage();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));const port=(server.address() as {port:number}).port;
 await page.goto(`http://127.0.0.1:${port}/Diet-Chart-Software/`,{waitUntil:'networkidle'});
 const demo=page.locator('[data-testid="btn-load-demo-patient"]').first();if(await demo.isVisible())await demo.click();
 await page.getByTestId('nav-tab-followup').first().click();await page.getByTestId('subtab-r11-practice').click();await page.getByTestId('r11-practice-studio').waitFor();
 if(await page.getByTestId('r11-blocked').count()){
   assert.ok(await page.getByTestId('r11-blocked').isVisible());assert.equal(await page.getByTestId('r11-schedule').count(),0);assert.equal(await page.getByTestId('r11-add-task').count(),0);
   // A blocked static build is not positive workflow acceptance.
   console.log('R11 fail-closed browser path verified. Positive authenticated workflow not exercised.');
 }else{
   await page.getByTestId('r11-active').waitFor();await page.getByTestId('r11-preset-routine').click();await page.getByTestId('r11-create-template').click();await page.getByTestId('r11-template-draft').waitFor();
   if(await page.getByTestId('r11-approve-template').count()){await page.getByTestId('r11-approve-template').click();await page.getByTestId('r11-template-approved').waitFor();await page.getByTestId('r11-use-template').click();assert.ok(await page.getByTestId('r11-task').count()>0);}
   else{await page.getByTestId('r11-add-task').click();}
   const first=page.getByTestId('r11-task').first();await first.getByTestId('r11-start').click();await first.getByTestId('r11-complete').click();assert.equal(await first.getByTestId('r11-task-state').innerText(),'done');
   console.log('R11 authenticated session template and task lifecycle exercised. Appointment writes not tested by this smoke test.');
 }
 await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),'Mobile horizontal overflow');await page.setViewportSize({width:1440,height:900});await page.getByTestId('subtab-r10-longitudinal').click();assert.equal(await page.getByTestId('r11-practice-studio').count(),0);await page.getByTestId('subtab-r11-practice').click();await page.getByTestId('r11-practice-studio').waitFor();assert.equal(await page.getByTestId('r11-task').count(),0);assert.deepEqual(errors,[],'Browser runtime errors');await context.close();console.log('R11 browser smoke complete.');
 }finally{await browser?.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
