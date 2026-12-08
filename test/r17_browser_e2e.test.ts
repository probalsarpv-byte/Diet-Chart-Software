import http from 'http';
import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';

const OUT_DIR = path.resolve(process.cwd(), 'out');

function createStaticServer(rootDir: string): Promise<{ server: http.Server; url: string }> {
  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
  };
  const server = http.createServer((req, res) => {
    let urlPath = (req.url || '/').split('?')[0];
    if (urlPath.startsWith('/Diet-Chart-Software')) {
      urlPath = urlPath.slice('/Diet-Chart-Software'.length) || '/';
    }
    let filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }
    if (!fs.existsSync(filePath)) {
      filePath = path.join(rootDir, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${addr.port}/Diet-Chart-Software/` });
    });
  });
}

let passed = 0;
let failed = 0;
function check(cond: boolean, msg: string) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ PASS: ${msg}`);
  } else {
    failed += 1;
    console.error(`  ✗ FAIL: ${msg}`);
  }
}

async function run() {
  console.log('\n================================================================');
  console.log('SHUDDHO R17 BROWSER E2E: NUTRIENT INTELLIGENCE STUDIO (U35-U39)');
  console.log('================================================================\n');

  const { server, url } = await createStaticServer(OUT_DIR);
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  } catch {
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
    } catch {
      browser = await chromium.launch({ headless: true });
    }
  }
  const pageErrors: string[] = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(450);

    // Load demo case
    const demoBtn = page.getByRole('button', { name: /ডেমো কেস লোড|Load Demo/i }).first();
    if ((await demoBtn.count()) > 0) {
      await demoBtn.click();
      await page.waitForTimeout(550);
    }

    // 1. Check R17 advisory strip inside Diet Prescription Studio without breaking modes
    await page.locator('[data-testid="nav-tab-diet"]').click();
    await page.waitForTimeout(450);
    check((await page.locator('[data-testid="diet-r17-advisory"]').count()) === 1, 'R17 Advisory strip rendered in Diet Prescription Studio');
    check((await page.locator('[data-testid="diet-authoring-delivery-bar"]').count()) === 1, 'Authoring & Delivery mode bar preserved intact');

    // 2. Navigate to Conditions -> Nutrient Intelligence (R17)
    const condSubtab = page.locator('[data-testid="nav-subtab-conditions"]').first();
    if ((await condSubtab.count()) === 0) {
      await page.locator('[data-testid="nav-tools-menu"]').first().click();
      await page.waitForTimeout(200);
    }
    await condSubtab.click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="subtab-r17-nutrient-studio"]').click();
    await page.waitForTimeout(400);

    check((await page.locator('[data-testid="r17-nutrient-studio"]').count()) === 1, 'R17 Nutrient Intelligence Studio mounted');
    check((await page.locator('[data-testid="r17-panel-priorities"]').count()) === 1, 'Section 1: Nutrient Priority Overview mounted');
    check((await page.locator('[data-testid="r17-auth-warning"]').count()) === 1, 'Unauthenticated clinician authorization warning displayed');

    // 3. Unauthenticated override rejected
    await page.locator('[data-testid="r17-override-rationale"]').fill('Clinical review adjustment');
    await page.locator('[data-testid="r17-btn-override-iron"]').click();
    await page.waitForTimeout(250);
    const unauthBanner = await page.locator('[data-testid="r17-status-banner"]').innerText();
    check(/Authorized clinician sign-in/i.test(unauthBanner), `Unauthenticated priority override rejected (${unauthBanner})`);

    // 4. Sign in via Demo Clinician role modal
    const roleBtn = page.locator('button[title="Simulate Clinician Roles (Demo Mode)"]').first();
    if ((await roleBtn.count()) > 0) {
      await roleBtn.click();
      await page.waitForTimeout(250);
      await page.locator('input[type="email"]').fill('director@shuddhobd.com');
      await page.locator('button:has-text("লগইন / Sign In")').click();
      await page.waitForTimeout(450);
    }

    // 5. Protected priority override strictly rejected (energy_kcal has BMR floor protection)
    await page.locator('[data-testid="r17-override-rationale"]').fill('Attempt protected override');
    await page.locator('[data-testid="r17-btn-override-energy_kcal"]').click();
    await page.waitForTimeout(250);
    const protectedBanner = await page.locator('[data-testid="r17-status-banner"]').innerText();
    check(/protected|Non-overridable/i.test(protectedBanner), `Protected priority override strictly blocked (${protectedBanner})`);

    // 6. Adjustable priority override accepted & persisted across reload
    await page.locator('[data-testid="r17-override-rationale"]').fill('Clinician prioritized iron tracking');
    await page.locator('[data-testid="r17-btn-override-iron"]').click();
    await page.waitForTimeout(250);
    const okBanner = await page.locator('[data-testid="r17-status-banner"]').innerText();
    check(/Priority updated for iron/i.test(okBanner), `Adjustable priority override saved (${okBanner})`);

    // 7. Inspect remaining 5 sections
    await page.locator('[data-testid="r17-tab-conflicts"]').click();
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="r17-panel-conflicts"]').count()) === 1, 'Section 2: Clinical Conflict Map mounted');

    await page.locator('[data-testid="r17-tab-dependency"]').click();
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="r17-panel-dependency"]').count()) === 1, 'Section 3: Clinical Dependency Graph mounted');

    await page.locator('[data-testid="r17-tab-interactions"]').click();
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="r17-panel-interactions"]').count()) === 1, 'Section 4: Nutrient Interactions mounted');

    await page.locator('[data-testid="r17-tab-matrix"]').click();
    await page.waitForTimeout(200);
    const matrixCountTxt = await page.locator('[data-testid="r17-food-db-count"]').innerText();
    check(matrixCountTxt.includes('528 foods (381 BD + 147 Intl)') || matrixCountTxt.includes('397 foods'), `Section 5: Food Matrix reports canonical DB count (${matrixCountTxt})`);

    await page.locator('[data-testid="r17-tab-contract"]').click();
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="r17-panel-contract"]').count()) === 1, 'Section 6: Integrated Nutrition Contract mounted');

    // 8. Reload persistence check
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const condSubtabReload = page.locator('[data-testid="nav-subtab-conditions"]').first();
    if ((await condSubtabReload.count()) === 0) {
      await page.locator('[data-testid="nav-tools-menu"]').first().click();
      await page.waitForTimeout(200);
    }
    await condSubtabReload.click();
    await page.waitForTimeout(300);
    await page.locator('[data-testid="subtab-r17-nutrient-studio"]').click();
    await page.waitForTimeout(350);
    const ironCardTxt = await page.locator('[data-testid="r17-priority-card-iron"]').innerText();
    check(ironCardTxt.includes('therapeutic_target_priority'), `Priority override persisted across reload (${ironCardTxt.slice(0, 80)})`);

    // 9. Mobile 390px overflow & console clean
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 2, `390px mobile viewport zero horizontal overflow (overflow=${overflow}px)`);
    check(pageErrors.length === 0, `Zero uncaught runtime page errors across R17 Browser E2E (got ${pageErrors.length})`);
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\nR17 BROWSER E2E SUMMARY: ${passed}/${passed + failed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
