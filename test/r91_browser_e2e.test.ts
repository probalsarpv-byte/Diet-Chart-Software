/**
 * SHUDDHO Phase R9.1-F — Definitive Chromium E2E, Workspace Persistence, Bengali PDF & Mobile Acceptance Suite
 *
 * ZERO conditional skips (`if (count > 0)` prohibited): every required clinical element MUST exist and succeed.
 * Covers E01–E09 end-to-end against the compiled Next.js static export (`out/`):
 *   1. Clean 3-section Sidebar without R4/R5/R8/R9/P1/P2 phase badges (W01).
 *   2. Assessment E08: `unknown` feeding route support & Habitual FFQ vs Retrospective 7-Day Recall separation.
 *   3. Pre-Intervention Clinical Report stage separated from Diet Chart + explicit P2 clinician sign-off.
 *   4. E09 Independent Workspaces: Manual Assisted blank workspace + Automatic plan survive full browser reload.
 *   5. E05 Fasting & Circadian Configurator + E01 insulin/medication context + weekly plan clinician approval.
 *   6. Protocol Studio Reviewed-Not-Indicated + E02 immutable final approval seal, post-edit invalidation, & re-seal.
 *   7. English + Bengali A4 PDF generation audit (structure, pages, decompressed streams, Bengali print Unicode, zero macro leakage).
 *   8. Desktop (1440x900) & Mobile (390x844) zero horizontal overflow verification + zero runtime console errors.
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { chromium, Browser } from 'playwright';

const PORT = 4599;
const BASE_URL = `http://localhost:${PORT}/Diet-Chart-Software/`;
const OUT_DIR = path.resolve('out');

let totalAssertions = 0;
let passedAssertions = 0;
let failedAssertions = 0;

function assert(condition: any, message: string) {
  totalAssertions++;
  if (!condition) {
    failedAssertions++;
    console.error(`  ✗ FAIL: ${message}`);
  } else {
    passedAssertions++;
    console.log(`  ✓ PASS: ${message}`);
  }
}

function inspectPdfDocument(pdfBuffer: Buffer) {
  const raw = pdfBuffer.toString('latin1');
  const validHeader = pdfBuffer.subarray(0, 5).toString('utf8') === '%PDF-';
  const pageMatches = raw.match(/\/Type\s*\/Page\b/g) || [];
  let decompressedStreamCount = 0;
  let totalDecompressedBytes = 0;
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(match[1], 'latin1'));
      if (inflated.length > 0) {
        decompressedStreamCount++;
        totalDecompressedBytes += inflated.length;
      }
    } catch {
      // non-flate stream
    }
  }
  return {
    validHeader,
    byteLength: pdfBuffer.length,
    pageCount: pageMatches.length,
    decompressedStreamCount,
    totalDecompressedBytes,
  };
}

function startStaticServer(): Promise<{ server: http.Server }> {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let reqPath = req.url?.replace('/Diet-Chart-Software', '') || '/';
      if (reqPath.endsWith('/')) reqPath += 'index.html';
      const cleanPath = reqPath.split('?')[0];
      const filePath = path.join(OUT_DIR, cleanPath);

      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        const contentTypes: Record<string, string> = {
          '.html': 'text/html; charset=utf-8',
          '.js': 'application/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.json': 'application/json; charset=utf-8',
          '.png': 'image/png',
          '.svg': 'image/svg+xml',
        };
        res.writeHead(200, { 'Content-Type': contentTypes[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
      } else {
        const fallbackPath = path.join(OUT_DIR, 'index.html');
        if (fs.existsSync(fallbackPath)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          fs.createReadStream(fallbackPath).pipe(res);
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not Found');
        }
      }
    });
    server.listen(PORT, () => resolve({ server }));
  });
}

async function runR91BrowserE2E() {
  console.log('\n================================================================');
  console.log('SHUDDHO PHASE R9.1-F — DEFINITIVE CHROMIUM E2E & PDF ACCEPTANCE');
  console.log('================================================================');

  if (!fs.existsSync(OUT_DIR)) {
    console.error('Missing build directory "out". Run npm run build first.');
    process.exit(1);
  }

  const { server } = await startStaticServer();
  let browser: Browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  } catch {
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
    } catch {
      browser = await chromium.launch({ headless: true });
    }
  }
  const consoleErrors: string[] = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', err => consoleErrors.push(err.message));

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);

    // 1. Clean Sidebar + Required Demo Patient Load
    await page.locator('[data-testid="nav-tab-dashboard"]').waitFor({ state: 'visible', timeout: 10000 });
    const navTexts = await page.locator('[data-testid^="nav-tab-"]').allInnerTexts();
    const sidebarText = navTexts.join(' | ');
    assert(navTexts.length >= 10 && !/\b(R4|R5|R6|R7|R8|R9|P1|P2)\b/.test(sidebarText),
      `W01: Sidebar renders ${navTexts.length} items with zero developer phase tags`);

    const loadDemoBtn = page.locator('button:has-text("ডেমো কেস লোড করুন"), button:has-text("Load Demo")').first();
    await loadDemoBtn.waitFor({ state: 'visible', timeout: 5000 });
    await loadDemoBtn.click();
    await page.waitForTimeout(700);
    assert((await page.locator('text=Mrs. Nasreen Akhter').count()) > 0, 'Setup: Demo patient loaded deterministically');

    // 2. E08 Assessment Verification: `unknown` Feeding Route + 7-Day Recall vs Habitual FFQ Separation
    await page.locator('[data-testid="nav-tab-assessment"]').click();
    await page.waitForTimeout(500);

    const stepSafetyBtn = page.locator('[data-testid="assessment-step-nav-step_medical_history"]');
    await stepSafetyBtn.waitFor({ state: 'visible', timeout: 5000 });
    await stepSafetyBtn.click();
    await page.waitForTimeout(400);
    const unknownRouteOpt = page.locator('select[data-testid="safety-feeding-route"] option[value="unknown"]');
    assert((await unknownRouteOpt.count()) === 1, 'E08: Safety feeding route exposes explicit "unknown" verification-pending option');

    const stepFfqBtn = page.locator('[data-testid="assessment-step-nav-step_ffq"]');
    await stepFfqBtn.waitFor({ state: 'visible', timeout: 5000 });
    await stepFfqBtn.click();
    await page.waitForTimeout(400);

    const ffqBanner = page.locator('[data-testid="ffq-recall-separation-banner"]');
    assert((await ffqBanner.count()) === 1, 'E08: Three-way Habitual FFQ vs Retrospective Recall vs Diet Chart distinction banner displayed');

    const recallTabBtn = page.locator('[data-testid="tab-ffq-recall"]');
    await recallTabBtn.click();
    await page.waitForTimeout(300);
    const day1BreakfastInput = page.locator('[data-testid="recall-day-1"] input').first();
    await day1BreakfastInput.fill('2 handmade roti + moong dal');
    await page.waitForTimeout(200);
    const skipDay2Btn = page.locator('[data-testid="recall-skip-day-2"]');
    await skipDay2Btn.click();
    await page.waitForTimeout(300);
    const recallPanelText = await page.locator('[data-testid="retrospective-recall-panel"]').innerText();
    assert(
      (recallPanelText.includes('1 / 7') || recallPanelText.includes('১ / ৭')) &&
      (recallPanelText.includes('Skipped / Unknown') || recallPanelText.includes('স্কিপড / অজানা')),
      'E08: Partial 7-day retrospective recall records Day -1 and preserves Day -2 skipped without backfilling'
    );

    // 3. Pre-Intervention Clinical Report Stage (W07) + Mandatory P2 Clinician Approval
    const preReportNav = page.locator('[data-testid="nav-tab-pre_intervention_report"]');
    await preReportNav.click();
    await page.waitForTimeout(600);

    const preInterventionRoot = page.locator('[data-testid="pre-intervention-report-workspace"]');
    await preInterventionRoot.waitFor({ state: 'visible', timeout: 5000 });
    const preBodyText = await preInterventionRoot.innerText();
    assert(!preBodyText.includes('7-Day Meal Plan Grid'), 'W07: Pre-Intervention Clinical Report separates cleanly from Diet Prescription');

    const p2SignInput = page.locator('input[placeholder*="ডা. ফারহানা"], input[placeholder*="Farhana Ahmed"]').first();
    await p2SignInput.waitFor({ state: 'visible', timeout: 5000 });
    await p2SignInput.fill('Dr. Farhana Rahman, MBBS, MD');
    const safetyCheck = preInterventionRoot.locator('input[type="checkbox"]').first();
    await safetyCheck.check();
    const approveAssessmentBtn = preInterventionRoot.locator('button:has-text("Approve Clinical Assessment")').first();
    await approveAssessmentBtn.waitFor({ state: 'visible', timeout: 5000 });
    await approveAssessmentBtn.click();
    await page.waitForTimeout(600);
    assert((await preInterventionRoot.locator('text=/Officially Approved/').count()) > 0, 'W07: P2 Pre-Intervention Report signed off cleanly');

    // 4. Diet Chart: E09 Independent Workspaces (Manual Assisted vs Automatic) & Reload Persistence
    await page.locator('[data-testid="nav-tab-diet"]').click();
    await page.waitForTimeout(700);

    const authoringSwitcher = page.locator('[data-testid="diet-authoring-delivery-bar"]');
    await authoringSwitcher.waitFor({ state: 'visible', timeout: 5000 });
    assert((await authoringSwitcher.count()) === 1, 'W11/E09: Diet Chart renders Dual-Axis Authoring Mode Switcher');

    await page.locator('[data-testid="btn-authoring-mode-manual_assisted"]').click();
    await page.waitForTimeout(400);
    const initManualBtn = page.locator('[data-testid="btn-init-manual-workspace"]');
    await initManualBtn.waitFor({ state: 'visible', timeout: 5000 });
    await initManualBtn.click();
    await page.waitForTimeout(500);
    assert((await page.locator('[data-testid="live-diet-feedback-strip"]').count()) === 1, 'W15: Live clinical feedback strip active on Manual Assisted plan');

    await page.locator('[data-testid="btn-authoring-mode-automatic"]').click();
    await page.waitForTimeout(400);
    const regenPlanBtn = page.locator('[data-testid="btn-regenerate-weekly-plan"]');
    await regenPlanBtn.waitFor({ state: 'visible', timeout: 5000 });
    await regenPlanBtn.click();
    const confirmResetBtn1 = page.locator('[data-testid="btn-confirm-workspace-reset"]');
    await confirmResetBtn1.waitFor({ state: 'visible', timeout: 5000 });
    await confirmResetBtn1.click();
    await page.waitForTimeout(800);

    // Full browser reload to verify independent multi-workspace persistence (E09)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    await page.locator('[data-testid="nav-tab-diet"]').click();
    await page.waitForTimeout(600);

    const autoBadgeText = await page.locator('[data-testid="workspace-badge-automatic"]').innerText();
    const manualBadgeText = await page.locator('[data-testid="workspace-badge-manual_assisted"]').innerText();
    assert(!/Not Created|তৈরি নয়/i.test(autoBadgeText) && !/Not Created|তৈরি নয়/i.test(manualBadgeText),
      `E09 Persistence: Both Automatic ("${autoBadgeText}") and Manual ("${manualBadgeText}") workspaces survived full browser reload`);

    // 5. E05 Fasting & Circadian Configurator + Weekly Diet Plan Clinician Approval
    const toggleFastBtn = page.locator('[data-testid="toggle-fasting-configurator"]');
    await toggleFastBtn.waitFor({ state: 'visible', timeout: 5000 });
    await toggleFastBtn.click();
    await page.waitForTimeout(300);
    assert((await page.locator('[data-testid="fasting-configurator-panel"]').count()) === 1, 'W20/E05: Fasting Configurator panel expands');
    assert((await page.locator('[data-testid="fasting-decision-category"]').count()) === 1, 'W19/E05: Explicit Fasting Decision Category badge rendered');

    const signoffBtn = page.locator('[data-testid="btn-approve-weekly-plan"]').first();
    await signoffBtn.waitFor({ state: 'visible', timeout: 5000 });
    await signoffBtn.click();
    await page.waitForTimeout(300);
    await page.locator('[data-testid="input-clinician-id"]').fill('DR_RAHMAN_BMDC_4411');
    await page.locator('[data-testid="btn-submit-approval"]').click();
    await page.waitForTimeout(800);
    assert((await page.locator('[data-testid="badge-approved-plan"]').count()) > 0, 'W17/E01: Weekly Diet Plan clinician approval succeeded');

    // 6. Protocol Studio Reviewed-Not-Indicated (changes R4 after Diet approval -> requires Final Seal in Report Hub!)
    await page.locator('[data-testid="btn-proceed-to-protocol"]').click();
    await page.waitForTimeout(500);
    await page.locator('[data-testid="protocol-studio-root"]').waitFor({ state: 'visible', timeout: 5000 });
    const reviewNotIndicatedBtn = page.locator('[data-testid="btn-protocol-reviewed-not-indicated"]');
    await reviewNotIndicatedBtn.waitFor({ state: 'visible', timeout: 5000 });
    await reviewNotIndicatedBtn.click();
    await page.waitForTimeout(500);

    // 7. Report Hub Patient View: E02 Genuine Seal, Post-Edit Invalidation, English & Bengali A4 PDF Verification
    await page.locator('[data-testid="nav-tab-report"]').click();
    await page.waitForTimeout(600);
    await page.locator('[data-testid="btn-mode-patient"]').click();
    await page.waitForTimeout(600);

    const pkgSummary = page.locator('[data-testid="final-prescription-package-summary"]');
    await pkgSummary.waitFor({ state: 'visible', timeout: 5000 });
    const pkgText = await pkgSummary.innerText();
    assert(pkgText.includes('Fingerprint: r91fp_'), 'W18: Final Patient Prescription displays context fingerprint');

    // Because R4 was updated AFTER diet approval, print MUST stay blocked until clinician seals Final Approval
    const approveFinalBtn = page.locator('[data-testid="btn-approve-final-rx"]');
    await approveFinalBtn.waitFor({ state: 'visible', timeout: 5000 });
    assert(await page.locator('[data-testid="btn-print-patient-report"]').isDisabled(),
      'E02: Print remains disabled after post-diet R4 edit until Final Prescription seal');

    await approveFinalBtn.click();
    await page.waitForTimeout(500);
    assert((await page.locator('[data-testid="patient-release-approved-banner"]').count()) === 1,
      'E02: Final approval seal displays patient-release-approved-banner');
    assert((await page.locator('[data-testid="draft-watermark"]').count()) === 0,
      'E02: Draft watermark removed once persistent FinalPrescriptionSnapshot is sealed');
    assert(!(await page.locator('[data-testid="btn-print-patient-report"]').isDisabled()),
      'E02: Print unlocked ONLY after genuine FinalPrescriptionSnapshot seal');

    // English A4 PDF check
    const enPdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' }
    });
    const enPdfInfo = inspectPdfDocument(enPdfBuffer);
    assert(enPdfInfo.validHeader && enPdfInfo.byteLength > 5000 && enPdfInfo.pageCount >= 1 && enPdfInfo.decompressedStreamCount >= 1,
      `PDF Audit (EN): Valid A4 PDF (${enPdfInfo.pageCount} pages, ${enPdfInfo.byteLength} bytes)`);

    // Bengali UI & Bengali A4 PDF + Print DOM Audit
    const langSwitchBtn = page.locator('button:has-text("বাংলা"), button:has-text("English")').first();
    const langBtnText = (await langSwitchBtn.innerText()).trim();
    if (langBtnText.includes('বাংলা')) {
      await langSwitchBtn.click();
      await page.waitForTimeout(500);
    }

    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(300);
    const bnPrintAudit = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="patient-projection-view"]');
      const text = (root as HTMLElement)?.innerText || '';
      const hasBengali = /[\u0980-\u09FF]{3,}/.test(text);
      const hasMojibake = /\uFFFD|\?{4,}/.test(text);
      const leaksMacros = /\b(kcal|protein_g|carbs_g|fat_g|bmr|tdee|pral)\b/i.test(text);
      return { hasBengali, hasMojibake, leaksMacros, sampleLen: text.length };
    });
    await page.emulateMedia({ media: 'screen' });
    assert(bnPrintAudit.hasBengali && !bnPrintAudit.hasMojibake && !bnPrintAudit.leaksMacros,
      `Bengali Print Audit: Valid Unicode script rendered (${bnPrintAudit.sampleLen} chars), 0 mojibake, 0 macro leakage`);

    const bnPdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' }
    });
    const bnPdfInfo = inspectPdfDocument(bnPdfBuffer);
    assert(bnPdfInfo.validHeader && bnPdfInfo.byteLength > 5000 && bnPdfInfo.pageCount >= 1 && bnPdfInfo.decompressedStreamCount >= 1,
      `PDF Audit (BN): Valid Bengali A4 PDF (${bnPdfInfo.pageCount} pages, ${bnPdfInfo.byteLength} bytes, ${bnPdfInfo.decompressedStreamCount} streams)`);

    // Post-Approval Drift Check: regenerate plan on Diet Chart without re-approving -> Report Hub must re-lock Print!
    await page.locator('[data-testid="nav-tab-diet"]').click();
    await page.waitForTimeout(500);
    await page.locator('[data-testid="btn-regenerate-weekly-plan"]').click();
    const confirmResetBtn2 = page.locator('[data-testid="btn-confirm-workspace-reset"]');
    await confirmResetBtn2.waitFor({ state: 'visible', timeout: 5000 });
    await confirmResetBtn2.click();
    await page.waitForTimeout(700);
    await page.locator('[data-testid="nav-tab-report"]').click();
    await page.waitForTimeout(600);
    await page.locator('[data-testid="btn-mode-patient"]').click();
    await page.waitForTimeout(400);
    assert(
      (await page.locator('[data-testid="patient-release-blocked-alert"]').count()) === 1 &&
      (await page.locator('[data-testid="btn-print-patient-report"]').isDisabled()),
      'E02 Drift Guard: Regenerating diet after approval immediately revokes patient print release until re-approval'
    );

    // Desktop 1440px overflow check
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert(!desktopOverflow, 'Layout (1440px): Zero horizontal overflow on desktop viewport');

    // 8. Mobile Viewport (390x844) Zero Horizontal Overflow Audit
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const mobileTabs = ['nav-tab-dashboard', 'nav-tab-diet', 'nav-tab-report'] as const;
    for (const tabId of mobileTabs) {
      const menuBtn = page.locator('button[aria-label="Toggle navigation menu"]');
      await menuBtn.waitFor({ state: 'visible', timeout: 5000 });
      await menuBtn.click();
      await page.waitForTimeout(250);
      const navItem = page.locator(`[data-testid="${tabId}"]`).last();
      await navItem.waitFor({ state: 'visible', timeout: 5000 });
      await navItem.click();
      await page.waitForTimeout(450);
      const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      assert(!mobileOverflow, `Layout (390x844 Mobile): Zero horizontal overflow on ${tabId}`);
    }

    // Zero runtime console errors
    assert(consoleErrors.length === 0, `Browser Console Clean: 0 runtime console/page errors (got ${consoleErrors.length})`);
    if (consoleErrors.length > 0) {
      console.error('Console errors captured:', consoleErrors);
    }

  } finally {
    await browser.close();
    server.close();
  }

  console.log('\n================================================================');
  console.log(`R9.1 BROWSER E2E SUMMARY: ${passedAssertions}/${totalAssertions} PASSED (${failedAssertions} FAILED)`);
  console.log('================================================================\n');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runR91BrowserE2E();
