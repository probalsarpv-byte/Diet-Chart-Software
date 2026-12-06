import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const OUT_DIR = path.resolve(process.cwd(), 'out');

function getMime(ext: string) {
  switch (ext) {
    case '.html': return 'text/html; charset=utf-8';
    case '.js': return 'application/javascript; charset=utf-8';
    case '.css': return 'text/css; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    case '.svg': return 'image/svg+xml';
    case '.png': return 'image/png';
    case '.woff2': return 'font/woff2';
    default: return 'application/octet-stream';
  }
}

function createStaticServer(port: number): Promise<http.Server> {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let urlPath = (req.url || '/').split('?')[0];
      if (urlPath.startsWith('/Diet-Chart-Software')) {
        urlPath = urlPath.slice('/Diet-Chart-Software'.length) || '/';
      }
      let filePath = path.join(OUT_DIR, urlPath === '/' ? 'index.html' : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(OUT_DIR, 'index.html');
      }
      res.writeHead(200, { 'Content-Type': getMime(path.extname(filePath)) });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

let passed = 0;
let failed = 0;
function check(cond: boolean, label: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ PASS: ${label}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${label}`);
  }
}

async function run() {
  console.log('\n================================================================');
  console.log('SHUDDHO R16 BROWSER E2E: SAFETY, EVIDENCE, UNCERTAINTY & SANDBOX');
  console.log('================================================================\n');

  const port = 4598;
  const server = await createStaticServer(port);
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  try {
    await page.goto(`http://127.0.0.1:${port}/Diet-Chart-Software/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);

    const demoBtn = page.locator('[data-testid="btn-load-demo-patient"]').first();
    if ((await demoBtn.count()) > 0) {
      await demoBtn.click();
      await page.waitForTimeout(500);
    }

    // Approve Pre-Intervention Clinical Report so Diet Chart & Sandbox have an active weekly plan
    await page.locator('[data-testid="nav-tab-pre_intervention_report"]').first().click();
    await page.waitForTimeout(500);
    const p2SignInput = page.locator('input[placeholder*="ডা. ফারহানা"], input[placeholder*="Farhana Ahmed"]').first();
    if ((await p2SignInput.count()) > 0) {
      await p2SignInput.fill('Dr. Farhana Rahman, MBBS, MD');
      const preRoot = page.locator('[data-testid="pre-intervention-report-workspace"]');
      const safetyCheck = preRoot.locator('input[type="checkbox"]').first();
      if ((await safetyCheck.count()) > 0 && !(await safetyCheck.isChecked())) {
        await safetyCheck.check();
      }
      const approveBtn = preRoot.locator('button:has-text("Approve Clinical Assessment"), button:has-text("অনুমোদন")').first();
      if ((await approveBtn.count()) > 0) {
        await approveBtn.click();
        await page.waitForTimeout(500);
      }
    }

    // Generate weekly diet plan first so Sandbox has an active baseline plan
    await page.locator('[data-testid="nav-tab-diet"]').first().click();
    await page.waitForTimeout(700);
    const regenPlanBtn = page.locator('[data-testid="btn-regenerate-weekly-plan"]').first();
    if ((await regenPlanBtn.count()) > 0 && (await regenPlanBtn.isVisible())) {
      await regenPlanBtn.click();
      await page.waitForTimeout(300);
      const confirmResetBtn = page.locator('[data-testid="btn-confirm-workspace-reset"]').first();
      if ((await confirmResetBtn.count()) > 0 && (await confirmResetBtn.isVisible())) {
        await confirmResetBtn.click();
      }
      await page.waitForTimeout(800);
    }

    // Navigate to Conditions / Systems Safety tab -> R16 Safety Intelligence Studio
    const condSubtab = page.locator('[data-testid="nav-subtab-conditions"]').first();
    if ((await condSubtab.count()) === 0) {
      await page.locator('[data-testid="nav-tools-menu"]').first().click();
      await page.waitForTimeout(250);
    }
    await condSubtab.click();
    await page.waitForTimeout(450);
    await page.locator('[data-testid="subtab-r16-safety-studio"]').click();
    await page.waitForTimeout(350);

    check((await page.locator('[data-testid="r16-safety-studio"]').count()) === 1, 'R16 Safety Intelligence Studio mounted');
    const overviewTxt = await page.locator('[data-testid="r16-overview-panel"]').innerText();
    check(overviewTxt.includes('397') || overviewTxt.includes('Vitamin K null:'), `Overview displays live food nutrient counts (${overviewTxt.slice(0, 80)})`);

    // U31 Sandbox: Run hard-stop 16h fasting on insulin demo patient -> blocked
    await page.locator('[data-testid="r16-tab-sandbox"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r16-sbx-op-type"]').selectOption('fasting_window_modification');
    await page.locator('[data-testid="r16-sbx-fasting-input"]').fill('16');
    await page.locator('[data-testid="r16-btn-run-sandbox"]').click();
    await page.waitForTimeout(800);
    if ((await page.locator('[data-testid="r16-sbx-classification"]').count()) === 0) {
      const bannerTxt = (await page.locator('[data-testid="r16-status-banner"]').count()) > 0
        ? await page.locator('[data-testid="r16-status-banner"]').innerText()
        : 'NO_BANNER';
      console.error('DEBUG sandbox did not render classification. banner=', bannerTxt, 'pageErrors=', pageErrors);
    }
    const blockedClass = await page.locator('[data-testid="r16-sbx-classification"]').first().innerText();
    check(blockedClass.includes('blocked_by_hard_constraint'), `Hard-stop 16h fasting candidate blocked in sandbox (${blockedClass})`);
    const transferBlockedDisabled = await page.locator('[data-testid^="r16-btn-transfer-sandbox-"]').first().isDisabled();
    check(transferBlockedDisabled, 'Hard-stop sandbox candidate transfer button is strictly disabled');

    // Run acceptable green vegetable substitution -> eligible & transfer to unapproved draft
    await page.locator('[data-testid="r16-sbx-op-type"]').selectOption('food_substitution');
    await page.locator('[data-testid="r16-sbx-grams-input"]').fill('100');
    await page.locator('[data-testid="r16-btn-run-sandbox"]').click();
    await page.waitForTimeout(400);
    const secondTransferBtn = page.locator('[data-testid^="r16-btn-transfer-sandbox-"]').last();
    check(!(await secondTransferBtn.isDisabled()), 'Acceptable sandbox candidate transfer button is enabled');
    await secondTransferBtn.click();
    await page.waitForTimeout(350);
    const transferBanner = await page.locator('[data-testid="r16-status-banner"]').innerText();
    check(/draft|খসড়া/i.test(transferBanner), `Sandbox candidate transferred as unapproved draft (${transferBanner})`);

    // U33 Uncertainty Review
    await page.locator('[data-testid="r16-tab-uncertainty"]').click();
    await page.waitForTimeout(250);
    check((await page.locator('[data-testid="r16-uncertainty-panel"]').count()) === 1, 'Uncertainty Review panel mounted');

    // U32 Living Evidence Registry & lifecycle transition
    await page.locator('[data-testid="r16-tab-evidence"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r16-evidence-search"]').fill('Warfarin');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="r16-ev-card-ev_r16_dni_warfarin_01"]').count()) === 1, 'Evidence search filters Warfarin guideline');
    await page.locator('[data-testid="r16-evidence-search"]').fill('');
    await page.locator('[data-testid="r16-evidence-rationale"]').fill('Board verified WHO reference');
    await page.locator('[data-testid="r16-btn-ev-ev_r16_preg_fasting_01-reviewed"]').click();
    await page.waitForTimeout(300);
    const evStatus = await page.locator('[data-testid="r16-ev-status-ev_r16_preg_fasting_01"]').innerText();
    check(evStatus.includes('reviewed'), `Evidence lifecycle transition persisted (${evStatus})`);

    // U34 Stress Tests UI
    await page.locator('[data-testid="r16-tab-stress"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r16-btn-run-stress"]').click();
    await page.locator('[data-testid="r16-stress-results-list"]').waitFor({ state: 'visible', timeout: 30000 });
    const stressTxt = await page.locator('[data-testid="r16-stress-results-list"]').innerText();
    check(stressTxt.includes('32/32 PASSED'), 'U34 Stress Tests UI reports 32/32 PASSED');

    // Reload persistence check
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const condSubtabReload = page.locator('[data-testid="nav-subtab-conditions"]').first();
    if ((await condSubtabReload.count()) === 0) {
      await page.locator('[data-testid="nav-tools-menu"]').first().click();
      await page.waitForTimeout(250);
    }
    await condSubtabReload.click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="subtab-r16-safety-studio"]').click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="r16-tab-evidence"]').click();
    await page.waitForTimeout(250);
    const reloadedEvStatus = await page.locator('[data-testid="r16-ev-status-ev_r16_preg_fasting_01"]').innerText();
    check(reloadedEvStatus.includes('reviewed'), `R16 evidence lifecycle persisted across reload (${reloadedEvStatus})`);

    // Mobile 390px overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(mobileOverflow <= 2, `390px mobile viewport zero horizontal overflow (overflow=${mobileOverflow}px)`);
    check(pageErrors.length === 0, `Zero uncaught runtime page errors across R16 Browser E2E (got ${pageErrors.length})`);
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\nR16 BROWSER E2E SUMMARY: ${passed}/${passed + failed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
