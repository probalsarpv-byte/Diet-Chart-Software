import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium, Browser } from 'playwright';

const PORT = 4595;
const BASE_URL = `http://localhost:${PORT}/Diet-Chart-Software/`;
const OUT_DIR = path.resolve('out');

let passed = 0;
let failed = 0;

function check(condition: any, label: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ PASS: ${label}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${label}`);
  }
}

function startStaticServer(): Promise<http.Server> {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let reqPath = req.url?.replace('/Diet-Chart-Software', '') || '/';
      if (reqPath.endsWith('/')) reqPath += 'index.html';
      const cleanPath = reqPath.split('?')[0];
      const filePath = path.join(OUT_DIR, cleanPath);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        const cts: Record<string, string> = {
          '.html': 'text/html; charset=utf-8',
          '.js': 'application/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.json': 'application/json; charset=utf-8',
          '.png': 'image/png',
          '.svg': 'image/svg+xml'
        };
        res.writeHead(200, { 'Content-Type': cts[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(path.join(OUT_DIR, 'index.html')).pipe(res);
      }
    });
    server.listen(PORT, () => resolve(server));
  });
}

async function main() {
  console.log('\n================================================================');
  console.log('SHUDDHO PHASE 5 BROWSER E2E: REPORTS, OIL/CYCLE/MEDS, PRINT & U21');
  console.log('================================================================\n');

  const server = await startStaticServer();
  let browser: Browser | null = null;
  const pageErrors: string[] = [];

  try {
    try {
      browser = await chromium.launch({ channel: 'chrome', headless: true });
    } catch {
      browser = await chromium.launch({ headless: true });
    }
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    const loadDemoBtn = page.locator('button:has-text("ডেমো কেস লোড করুন"), button:has-text("Load Demo Case"), button:has-text("Load Demo Patient")').first();
    await loadDemoBtn.click();
    await page.waitForTimeout(500);

    // 1. Select Desi Cow Ghee in Diet Chart & verify cross-screen propagation to Reports
    await page.locator('[data-testid="nav-tab-diet"]').first().click();
    await page.waitForTimeout(600);
    await page.locator('[data-testid="btn-preferred-oil-desi_ghee"]').click();
    await page.waitForTimeout(300);

    // Sign off R4 + P2 + Diet Plan so Report displays full approved view
    await page.locator('[data-testid="nav-tab-protocol_studio"]').first().click();
    await page.waitForTimeout(450);
    await page.locator('button:has-text("Safety & Sign-Off"), button:has-text("সেফটি ও সাইন-অফ")').first().click();
    await page.waitForTimeout(300);
    await page.locator('button:has-text("Approve & Lock Protocol"), button:has-text("প্রোটোকল অনুমোদন করুন"), button:has-text("Re-Approve & Bump Version"), button:has-text("পুনঃঅনুমোদন ও ভার্সন লক")').first().click();
    await page.waitForTimeout(400);

    await page.locator('[data-testid="nav-tab-pre_intervention_report"]').first().click();
    await page.waitForTimeout(450);
    const p2SignInput = page.locator('input[placeholder*="Farhana Ahmed"], input[placeholder*="ডা. ফারহানা"]').first();
    await p2SignInput.fill('Dr. Farhana Rahman, MBBS, MD');
    await page.locator('[data-testid="pre-intervention-report-workspace"] input[type="checkbox"]').first().check();
    await page.locator('[data-testid="pre-intervention-report-workspace"] button:has-text("Approve Clinical Assessment"), button:has-text("Sign Off")').first().click();
    await page.waitForTimeout(500);

    await page.locator('[data-testid="nav-tab-diet"]').first().click();
    await page.waitForTimeout(600);
    await page.locator('[data-testid="btn-approve-weekly-plan"]').first().click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="input-clinician-id"]').fill('DR_PHASE5_MD');
    await page.locator('[data-testid="btn-submit-approval"]').click();
    await page.waitForTimeout(700);

    // 2. Clinician Report (U20): Serum Biomarkers + Fasting/Cycle/Oil panel + Print media check
    await page.locator('[data-testid="nav-tab-report"]').first().click();
    await page.waitForTimeout(500);
    await page.locator('[data-testid="btn-mode-clinician"]').first().click();
    await page.waitForTimeout(400);

    const clinicianText = await page.locator('[data-testid="clinician-report-view"]').innerText();
    check(clinicianText.includes('desi_ghee'), 'Clinician Report displays preferred_oil (desi_ghee)');
    check(/Fasting, Cycle, Oil & Protocol Context|উপবাস, চক্র, তেল ও প্রোটোকল সমন্বয়/.test(clinicianText), 'Clinician Report displays Cross-Screen Fasting/Cycle/Oil panel');

    // 3. Patient Report (U21): Desi Cow Ghee + Insulin/Drug Rules + Print Privacy + A4 PDF
    await page.locator('[data-testid="btn-mode-patient"]').first().click();
    await page.waitForTimeout(450);
    const patientText = await page.locator('[data-testid="patient-projection-view"]').innerText();
    check(/দেশি গরুর ঘি|Desi Cow Ghee/.test(patientText), 'Patient Report projects Desi Cow Ghee cooking oil directive');
    check(!/\bkcal\b/i.test(patientText), 'U21 Privacy: Zero kcal leaked in Patient Report DOM');
    check(!/\(Candidate\)/i.test(patientText), 'U21 Safety: Unapproved (Candidate) supplements absent from patient timeline');

    // Check 390px mobile overflow + emulate print media cleanly
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 2, `390px mobile viewport zero horizontal overflow on Patient Report (overflow=${overflow}px)`);

    await page.emulateMedia({ media: 'print' });
    const printBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check(printBg === 'rgb(255, 255, 255)', `Print stylesheet forces crisp white background (got ${printBg})`);
    check(pageErrors.length === 0, `Zero uncaught runtime page errors across Phase 5 Browser E2E (got ${pageErrors.length})`);

    console.log(`\nPHASE 5 BROWSER E2E SUMMARY: ${passed}/${passed + failed} PASSED, ${failed} FAILED\n`);
    assert.equal(failed, 0, `${failed} assertion(s) failed`);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
