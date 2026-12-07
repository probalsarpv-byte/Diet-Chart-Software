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
  console.log('SHUDDHO R18 BROWSER E2E: PRECISION OPTIMIZATION STUDIO (U40-U42)');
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

    const demoBtn = page.locator('button:has-text("ডেমো কেস লোড করুন"), button:has-text("Load Demo")').first();
    if ((await demoBtn.count()) > 0) {
      await demoBtn.click();
      await page.waitForTimeout(550);
    }

    // 1. Open Diet Prescription Studio -> R18 Optimization Studio
    await page.locator('[data-testid="nav-tab-diet"]').click();
    await page.waitForTimeout(450);
    await page.locator('[data-testid="diet-btn-r18-optimizer"]').click();
    await page.waitForTimeout(350);

    check((await page.locator('[data-testid="r18-optimization-studio"]').count()) === 1, 'R18 Optimization Studio mounted inside Diet Studio');
    check((await page.locator('[data-testid="r18-auth-warning"]').count()) === 1, 'Unauthenticated clinician auth warning displayed');

    // 2. Inspect Setup, Constraints, Priorities, Objectives
    check((await page.locator('[data-testid="r18-panel-setup"]').count()) === 1, 'Section 1: Optimization Setup mounted');
    await page.locator('[data-testid="r18-tab-constraints"]').click();
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="r18-panel-constraints"]').count()) === 1, 'Section 2: Clinical Constraints mounted');
    await page.locator('[data-testid="r18-tab-priorities"]').click();
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="r18-panel-priorities"]').count()) === 1, 'Section 3: Nutrient Priorities mounted');
    await page.locator('[data-testid="r18-tab-objectives"]').click();
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="r18-panel-objectives"]').count()) === 1, 'Section 4: Soft Objectives mounted');

    // 3. Run optimization -> verify candidates, chronobiology, simplification, feasibility
    await page.locator('[data-testid="r18-tab-setup"]').click();
    await page.waitForTimeout(150);
    await page.locator('[data-testid="r18-routine-select"]').selectOption('night_shift');
    await page.locator('[data-testid="r18-btn-run"]').click();
    await page.locator('[data-testid="r18-candidate-clinical_priority"]').waitFor({ state: 'visible', timeout: 30000 });
    check((await page.locator('[data-testid="r18-panel-candidates"]').count()) === 1, 'Section 5: Candidate Comparison rendered candidates');

    await page.locator('[data-testid="r18-tab-chronobiology"]').click();
    await page.waitForTimeout(150);
    const chronoTxt = await page.locator('[data-testid="r18-panel-chronobiology"]').innerText();
    check(chronoTxt.includes('night_shift'), 'Section 6: Chronobiology (U42) reflects night_shift routine');

    await page.locator('[data-testid="r18-tab-simplification"]').click();
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="r18-panel-simplification"]').count()) === 1, 'Section 7: Simplification (U41) mounted');

    await page.locator('[data-testid="r18-tab-feasibility"]').click();
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="r18-panel-feasibility"]').count()) === 1, 'Section 8: Feasibility & Explanation mounted');

    // 4. Unauthenticated apply rejected -> Sign in -> Apply as unapproved draft cleanly
    await page.locator('[data-testid="r18-tab-candidates"]').click();
    await page.waitForTimeout(200);
    await page.locator('[data-testid="r18-btn-apply-clinical_priority"]').click();
    await page.waitForTimeout(200);
    const unauthTxt = await page.locator('[data-testid="r18-status-banner"]').innerText();
    check(/Authorized clinician sign-in/i.test(unauthTxt), `Unauthenticated draft apply rejected (${unauthTxt})`);

    const roleBtn = page.locator('button[title="Simulate Clinician Roles (Demo Mode)"]').first();
    if ((await roleBtn.count()) > 0) {
      await roleBtn.click();
      await page.waitForTimeout(250);
      await page.locator('input[type="email"]').fill('director@shuddhobd.com');
      await page.locator('button:has-text("লগইন / Sign In")').click();
      await page.waitForTimeout(450);
    }

    await page.locator('[data-testid="r18-btn-apply-clinical_priority"]').click();
    await page.waitForTimeout(350);
    const appliedTxt = await page.locator('[data-testid="r18-status-banner"]').innerText();
    check(/draft|খসড়া/i.test(appliedTxt), `Candidate applied as unapproved draft (${appliedTxt})`);
    check((await page.locator('[data-testid="badge-approved-plan"]').count()) === 0, 'Applied optimization candidate stays strictly unapproved');

    // 5. Mobile 390px overflow & zero page errors
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 2, `390px mobile viewport zero horizontal overflow (overflow=${overflow}px)`);
    check(pageErrors.length === 0, `Zero uncaught runtime page errors across R18 Browser E2E (got ${pageErrors.length})`);
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\nR18 BROWSER E2E SUMMARY: ${passed}/${passed + failed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
