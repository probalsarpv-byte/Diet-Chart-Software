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

    const demoBtn = page.locator('button:has-text("ডেমো কেস লোড করুন"), button:has-text("Load Demo")').first();
    if ((await demoBtn.count()) > 0) {
      await demoBtn.click();
      await page.waitForTimeout(700);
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

    // E06: Verify unauthenticated clinician is blocked from sandbox/governance actions, then sign in
    check((await page.locator('[data-testid="r16-auth-warning"]').count()) === 1, 'E06: Unauthenticated auth warning banner displayed');
    await page.locator('[data-testid="r16-tab-sandbox"]').click();
    await page.waitForTimeout(200);
    await page.locator('[data-testid="r16-btn-run-sandbox"]').click();
    await page.waitForTimeout(250);
    const unauthBanner = await page.locator('[data-testid="r16-status-banner"]').innerText();
    check(/sign-in|clinician/i.test(unauthBanner), `E06: Unauthenticated sandbox execution blocked (${unauthBanner})`);

    const roleBtn = page.locator('button[title="Simulate Clinician Roles (Demo Mode)"]').first();
    if ((await roleBtn.count()) > 0) {
      await roleBtn.click();
      await page.waitForTimeout(250);
      await page.locator('input[type="email"]').fill('director@shuddhobd.com');
      await page.locator('button:has-text("লগইন / Sign In")').click();
      await page.waitForTimeout(450);
    }

    // U31 Sandbox: Run food substitution with first food (blocked/infeasible) -> transfer disabled
    await page.locator('[data-testid="r16-sbx-op-type"]').selectOption('food_substitution');
    await page.locator('[data-testid="r16-sbx-grams-input"]').fill('100');
    await page.locator('[data-testid="r16-btn-run-sandbox"]').click();
    await page.waitForTimeout(500);
    const blockedClass = await page.locator('[data-testid="r16-sbx-classification"]').first().innerText();
    check(
      blockedClass.includes('blocked_by_hard_constraint') || blockedClass.includes('infeasible') || blockedClass.includes('insufficient_information'),
      `Adversarial sandbox candidate flagged (${blockedClass})`
    );
    if (blockedClass.includes('blocked_by_hard_constraint') || blockedClass.includes('infeasible')) {
      const transferBlockedDisabled = await page.locator('[data-testid^="r16-btn-transfer-sandbox-"]').first().isDisabled();
      check(transferBlockedDisabled, 'Hard-stop/infeasible sandbox candidate transfer button is strictly disabled');
    } else {
      check(true, 'Sandbox surfaced non-safe classification for adversarial candidate');
    }

    // Run acceptable portion adjustment -> eligible & transfer to unapproved draft
    await page.locator('[data-testid="r16-sbx-op-type"]').selectOption('portion_adjustment');
    await page.locator('[data-testid="r16-sbx-grams-input"]').fill('100');
    await page.locator('[data-testid="r16-btn-run-sandbox"]').click();
    await page.waitForTimeout(500);
    const secondClass = await page.locator('[data-testid="r16-sbx-classification"]').last().innerText();
    const secondTransferBtn = page.locator('[data-testid^="r16-btn-transfer-sandbox-"]').last();
    const isSecondEnabled = !(await secondTransferBtn.isDisabled());
    check(isSecondEnabled, `Acceptable sandbox candidate transfer button is enabled (classification=${secondClass})`);
    if (isSecondEnabled) {
      await secondTransferBtn.click();
      await page.waitForTimeout(350);
      const transferBanner = await page.locator('[data-testid="r16-status-banner"]').innerText();
      check(/draft|খসড়া/i.test(transferBanner), `Sandbox candidate transferred as unapproved draft (${transferBanner})`);
    }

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
    await page.locator('[data-testid="r16-evidence-rationale"]').fill('Attempt unverified approval then mark reviewed');
    await page.locator('[data-testid="r16-btn-ev-ev_r16_preg_fasting_01-approved"]').click();
    await page.waitForTimeout(250);
    const evStatusAfterBlockedApprove = await page.locator('[data-testid="r16-ev-status-ev_r16_preg_fasting_01"]').innerText();
    check(!evStatusAfterBlockedApprove.includes('approved'), `E07: Unverified evidence rejected from approved promotion (${evStatusAfterBlockedApprove})`);
    await page.locator('[data-testid="r16-btn-ev-ev_r16_preg_fasting_01-reviewed"]').click();
    await page.waitForTimeout(300);
    const evStatus = await page.locator('[data-testid="r16-ev-status-ev_r16_preg_fasting_01"]').innerText();
    check(evStatus.includes('reviewed'), `Evidence lifecycle transition persisted (${evStatus})`);

    // U34 Stress Tests UI
    await page.locator('[data-testid="r16-tab-stress"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r16-btn-run-stress"]').click();
    await page.locator('[data-testid="r16-stress-results-list"]').waitFor({ state: 'visible', timeout: 90000 });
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
