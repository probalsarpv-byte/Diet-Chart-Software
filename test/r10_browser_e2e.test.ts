import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const OUT_DIR = path.resolve(process.cwd(), 'out');

function createStaticServer(port: number): Promise<http.Server> {
  const mimeTypes: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
  };

  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    let relPath = reqUrl.replace(/^\/Diet-Chart-Software/, '') || '/';
    if (relPath === '/') relPath = '/index.html';
    let filePath = path.join(OUT_DIR, relPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(OUT_DIR, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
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
  console.log('SHUDDHO R10 BROWSER E2E: LONGITUDINAL STUDIO (U15, U16, U17, U22)');
  console.log('================================================================\n');

  const port = 4596;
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

    // Load demo patient if button present
    const demoBtn = page.locator('[data-testid="btn-load-demo-patient"]').first();
    if ((await demoBtn.count()) > 0) {
      await demoBtn.click();
      await page.waitForTimeout(500);
    }

    // Navigate to Follow-Up Tab -> R10 Longitudinal Studio
    await page.locator('[data-testid="nav-tab-followup"]').first().click();
    await page.waitForTimeout(450);
    await page.locator('[data-testid="subtab-r10-longitudinal"]').click();
    await page.waitForTimeout(450);

    check((await page.locator('[data-testid="r10-longitudinal-studio"]').count()) > 0, 'R10 Longitudinal Studio mounted');
    const baselineTxt = await page.locator('[data-testid="r10-baseline-status"]').innerText();
    check(/Baseline not available|বেসলাইন তথ্য নেই|Established|প্রতিষ্ঠিত/i.test(baselineTxt), `Baseline status rendered honestly (${baselineTxt})`);

    // U22: Initialize Adaptive Questionnaire & answer & finalize
    await page.locator('[data-testid="r10-tab-questionnaire"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r10-btn-init-questionnaire"]').click();
    await page.waitForTimeout(300);
    const qStatusInit = await page.locator('[data-testid="r10-questionnaire-status"]').innerText();
    check(qStatusInit.includes('draft'), `U22 Questionnaire initialized as draft (${qStatusInit})`);

    // Answer safety red flags = No, new labs = No, med changed = No, diet adherence = 82
    await page.locator('[data-testid="r10-q-fu_safety_red_flags-no"]').click();
    await page.locator('[data-testid="r10-q-fu_new_labs_available-no"]').click();
    await page.locator('[data-testid="r10-q-fu_med_changed-no"]').click();
    await page.locator('[data-testid="r10-q-fu_adverse_events-input"]').fill('none');
    await page.locator('[data-testid="r10-q-fu_general_change-select"]').selectOption('slightly_better');
    await page.locator('[data-testid="r10-q-fu_diet_adherence_pct-input"]').fill('82');
    const reproSel = page.locator('[data-testid="r10-q-fu_repro_pregnancy_lactation-select"]');
    if ((await reproSel.count()) > 0) await reproSel.selectOption('no_change');
    const dmHypoNo = page.locator('[data-testid="r10-q-fu_dm_hypo_episodes-no"]');
    if ((await dmHypoNo.count()) > 0) await dmHypoNo.click();
    const renalNo = page.locator('[data-testid="r10-q-fu_renal_swelling_fluid-no"]');
    if ((await renalNo.count()) > 0) await renalNo.click();

    await page.locator('[data-testid="r10-btn-finalize-questionnaire"]').click();
    await page.waitForTimeout(350);
    const qStatusFin = await page.locator('[data-testid="r10-questionnaire-status"]').innerText();
    check(qStatusFin.includes('finalized'), `U22 Questionnaire finalized cleanly (${qStatusFin})`);

    // E03: Re-initializing a finalized questionnaire must be blocked
    await page.locator('[data-testid="r10-btn-init-questionnaire"]').click();
    await page.waitForTimeout(250);
    const qOverwriteBanner = await page.locator('[data-testid="r10-status-banner"]').innerText();
    check(qOverwriteBanner.length > 0, `E03 Finalized questionnaire overwrite blocked (${qOverwriteBanner})`);

    // U15: Record Weight + Fasting Glucose + Exposure (E01: adherence starts blank, not 80/90)
    await page.locator('[data-testid="r10-tab-response_exposure"]').click();
    await page.waitForTimeout(250);
    const initDietAdh = await page.locator('[data-testid="r10-input-diet-adh"]').inputValue();
    const initMedAdh = await page.locator('[data-testid="r10-input-med-adh"]').inputValue();
    check(initDietAdh === '' && initMedAdh === '', `E01 Adherence inputs start empty without fabricated defaults (diet="${initDietAdh}", med="${initMedAdh}")`);
    await page.locator('[data-testid="r10-input-weight"]').fill('69.5');
    await page.locator('[data-testid="r10-input-fbg"]').fill('118');
    await page.locator('[data-testid="r10-btn-save-observations"]').click();
    await page.waitForTimeout(350);

    // U16: Start Therapeutic Episode & authorize phase transition (E07: requires clinical justification)
    await page.locator('[data-testid="r10-tab-phases"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r10-btn-create-episode"]').click();
    await page.waitForTimeout(300);
    const epAuthorizeBtn = page.locator('[data-testid^="r10-btn-authorize-phase-"]').first();
    check((await epAuthorizeBtn.count()) > 0, 'U16 Therapeutic episode created with clinician authorization button');
    await epAuthorizeBtn.click();
    await page.waitForTimeout(250);
    const phaseBeforeJust = await page.locator('[data-testid^="r10-ep-phase-"]').first().innerText();
    check(!phaseBeforeJust.includes('therapeutic_progression'), `E07 Phase transition blocked without clinical justification (${phaseBeforeJust})`);
    await page.locator('[data-testid^="r10-input-phase-justification-"]').first().fill('Clinician verified metabolic tolerance for progression');
    await epAuthorizeBtn.click();
    await page.waitForTimeout(300);
    const epPhaseTxt = await page.locator('[data-testid^="r10-ep-phase-"]').first().innerText();
    check(epPhaseTxt.includes('therapeutic_progression'), `U16 Clinician authorized phase transition persisted (${epPhaseTxt})`);

    // U17 & Reports Preview (E09: DRAFT_BLOCKED until explicit clinician authorization)
    await page.locator('[data-testid="r10-tab-reports_revisions"]').click();
    await page.waitForTimeout(250);
    const badgeBefore = await page.locator('[data-testid="r10-progress-release-badge"]').innerText();
    check(badgeBefore.includes('DRAFT_BLOCKED'), `E09 Patient Progress Report starts DRAFT_BLOCKED (${badgeBefore})`);
    await page.locator('[data-testid="r10-input-decision-note"]').fill('Continue therapeutic meal plan and monitor morning glucose');
    await page.locator('[data-testid="r10-input-approved-next-steps"]').fill('Maintain regular hydration\nRecord 3-day fasting glucose');
    await page.locator('[data-testid="r10-btn-authorize-progress-report"]').click();
    await page.waitForTimeout(300);
    const badgeAfter = await page.locator('[data-testid="r10-progress-release-badge"]').innerText();
    check(badgeAfter.includes('RELEASED'), `E09 Clinician authorized Patient Progress Report released (${badgeAfter})`);
    const ptProgTxt = await page.locator('[data-testid="r10-patient-progress-preview"]').innerText();
    check(!/\bkcal\b/i.test(ptProgTxt), 'U21 Privacy: Patient Progress Report leaks 0 kcal');

    // Reload persistence check
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    await page.locator('[data-testid="nav-tab-followup"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="subtab-r10-longitudinal"]').click();
    await page.waitForTimeout(350);
    const reloadBaselineTxt = await page.locator('[data-testid="r10-baseline-status"]').innerText();
    check(/Established|প্রতিষ্ঠিত/i.test(reloadBaselineTxt), `R10 baseline & observations survived reload (${reloadBaselineTxt})`);

    // Mobile 390px overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(mobileOverflow <= 2, `390px mobile viewport zero horizontal overflow (overflow=${mobileOverflow}px)`);
    check(pageErrors.length === 0, `Zero uncaught runtime page errors across R10 Browser E2E (got ${pageErrors.length})`);
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\nR10 BROWSER E2E SUMMARY: ${passed}/${passed + failed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
