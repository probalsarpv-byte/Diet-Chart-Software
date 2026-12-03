import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium, Browser } from 'playwright';

const PORT = 4596;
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
  console.log('SHUDDHO PHASE 4 BROWSER E2E: DIAGNOSIS UI, OIL SELECTOR & FOOD FILTER');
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

    // 1. Assessment Step 1: Confirmed Clinical Diagnoses Selector
    await page.locator('[data-testid="nav-tab-assessment"]').first().click();
    await page.waitForTimeout(450);
    const pathwaySelectorsCount = await page.locator('[data-testid="r5-pathway-selector"]').count();
    check(pathwaySelectorsCount === 1, `Step 1 preserves single [data-testid="r5-pathway-selector"] (count=${pathwaySelectorsCount})`);

    const diagSelector = page.locator('[data-testid="confirmed-clinical-diagnoses-selector"]');
    check((await diagSelector.count()) === 1, 'Step 1 renders confirmed-clinical-diagnoses-selector');

    const ckdToggle = page.locator('[data-testid="diagnosis-toggle-ckd_stage_1_3b"]');
    const beforePressed = await ckdToggle.getAttribute('aria-pressed');
    await ckdToggle.click();
    await page.waitForTimeout(300);
    const afterPressed = await ckdToggle.getAttribute('aria-pressed');
    check(beforePressed === 'false' && afterPressed === 'true', `Diagnosis toggle switches aria-pressed ${beforePressed} -> ${afterPressed}`);

    // 2. Conditions Tab: Extra Categories & Dual-Category Ghee Badges
    await page.locator('[data-testid="nav-tools-menu"]').first().click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="nav-subtab-conditions"]').first().click();
    await page.waitForTimeout(450);
    const bodyText = await page.locator('body').innerText();
    const hasSpices = await page.locator('button:has-text("Spices"), button:has-text("মসলা")').count();
    check(hasSpices > 0 && bodyText.length > 0, 'Conditions Tab renders spice_herb category filter pill');

    // 3. Diet Chart Tab: Preferred Cooking Oil Selector & Cross-Listed Cow Ghee in Add Food Modal
    await page.locator('[data-testid="nav-tab-diet"]').first().click();
    await page.waitForTimeout(600);
    const gheeOilBtn = page.locator('[data-testid="btn-preferred-oil-desi_ghee"]');
    check((await gheeOilBtn.count()) === 1, 'Diet Chart renders Desi Cow Ghee preferred oil button');
    await gheeOilBtn.click();
    await page.waitForTimeout(300);
    check((await gheeOilBtn.getAttribute('aria-pressed')) === 'true', 'Desi Cow Ghee cooking oil selector toggles active');

    await page.locator('button:has-text("খাবার যুক্ত"), button:has-text("Add Food")').first().click();
    await page.waitForTimeout(400);
    const modal = page.locator('[data-testid="add-food-modal"]');
    check((await modal.count()) === 1, 'Add Food modal opened cleanly');

    await page.locator('[data-testid="select-food-category"]').selectOption('dairy');
    await page.locator('[data-testid="input-food-search"]').fill('Ghee');
    await page.waitForTimeout(250);
    const modalDairyText = await modal.innerText();
    check(/Ghee|ঘি/i.test(modalDairyText), 'Cow Ghee is selectable under Dairy category in Add Food Modal');

    await page.locator('[data-testid="select-food-category"]').selectOption('fat_oil');
    await page.waitForTimeout(250);
    const modalOilText = await modal.innerText();
    check(/Ghee|ঘি/i.test(modalOilText), 'Cow Ghee is selectable under Fat/Oil category in Add Food Modal');

    // Reload persistence + zero runtime page errors
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    check(pageErrors.length === 0, `Zero uncaught runtime page errors across Phase 4 browser E2E (got ${pageErrors.length})`);

    console.log(`\nPHASE 4 BROWSER E2E SUMMARY: ${passed}/${passed + failed} PASSED, ${failed} FAILED\n`);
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
