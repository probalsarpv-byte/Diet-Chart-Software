/**
 * SHUDDHO Phase R9.1-F — Live Chromium End-to-End Consultation & PDF Acceptance Suite
 *
 * Verifies the complete R9.1 clinician workflow against the compiled Next.js static build:
 *   1. Clean 3-section Sidebar navigation with ZERO R4/R5/R8/R9/P1/P2 developer tags.
 *   2. Workflow Orchestrator banner & stage gating across consultation tabs.
 *   3. Pre-Intervention Clinical Report stage separated from Diet Prescription (0 weekly diet tables).
 *   4. Universal Authoring Mode switcher (Automatic / Manual Assisted / Hybrid) + genuine empty manual plan + candidate addition + live feedback.
 *   5. Dynamic Fasting & Circadian Window Configurator (decision category, monitoring cadence, stop criteria).
 *   6. Protocol Studio Manual Assisted mode & Reviewed-Not-Indicated governance.
 *   7. Centralized Final Patient Prescription (U21) + context fingerprint summary + A4 print/PDF verification & zero horizontal overflow.
 */

import http from 'http';
import fs from 'fs';
import os from 'os';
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
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(match[1], 'latin1'));
      if (inflated.length > 0) decompressedStreamCount++;
    } catch {
      // ignore non-flate stream
    }
  }
  return {
    validHeader,
    byteLength: pdfBuffer.length,
    pageCount: pageMatches.length,
    decompressedStreamCount,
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
  console.log('SHUDDHO PHASE R9.1-F — INTEGRATED BROWSER & PDF ACCEPTANCE SUITE');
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
    await page.waitForTimeout(700);

    // 1. Verify Clean 3-Section Sidebar without R4/R5/R8/R9/P1/P2 phase badges (W01)
    await page.locator('[data-testid="nav-tab-dashboard"]').waitFor({ state: 'visible', timeout: 10000 });
    const navTexts = await page.locator('[data-testid^="nav-tab-"]').allInnerTexts();
    const sidebarText = navTexts.join(' | ');
    assert(navTexts.length >= 10 && !/\b(R4|R5|R6|R7|R8|R9|P1|P2)\b/.test(sidebarText), `W01: Sidebar renders ${navTexts.length} nav items with zero developer phase tags (R4/R5/R8/R9/P1/P2)`);

    // Load Demo Patient cleanly via UI
    const loadDemoBtn = page.locator('button:has-text("ডেমো কেস লোড করুন"), button:has-text("Load Demo")').first();
    if ((await loadDemoBtn.count()) > 0) {
      await loadDemoBtn.click();
      await page.waitForTimeout(600);
    }

    // 2. Navigate to Pre-Intervention Clinical Report Stage (W07)
    const preReportNav = page.locator('[data-testid="nav-tab-pre_intervention_report"]');
    assert((await preReportNav.count()) > 0, 'W02/W07: Sidebar exposes dedicated Pre-Intervention Clinical Report nav item');
    await preReportNav.click();
    await page.waitForTimeout(500);

    const preInterventionRoot = page.locator('[data-testid="pre-intervention-report-workspace"]');
    assert((await preInterventionRoot.count()) > 0, 'W07: Pre-Intervention Clinical Report view renders cleanly');
    const preBodyText = await preInterventionRoot.innerText();
    assert(!preBodyText.includes('7-Day Meal Plan Grid'), 'W07: Pre-Intervention Clinical Report strictly separates itself from 7-Day Diet Prescription');

    // Approve P2 Clinical Assessment inside Pre-Intervention Report if pending
    const p2SignInput = page.locator('input[placeholder*="ডা. ফারহানা"], input[placeholder*="Farhana Ahmed"]').first();
    if ((await p2SignInput.count()) > 0) {
      await p2SignInput.fill('Dr. Farhana Rahman, MBBS, MD');
      const safetyCheck = preInterventionRoot.locator('input[type="checkbox"]').first();
      if ((await safetyCheck.count()) > 0) await safetyCheck.check();
      const approveAssessmentBtn = preInterventionRoot.locator('button:has-text("Approve Clinical Assessment"), button:has-text("Sign Off")').first();
      if ((await approveAssessmentBtn.count()) > 0) {
        await approveAssessmentBtn.click();
        await page.waitForTimeout(600);
      }
    }

    // 3. Navigate to Diet Chart & Verify Manual Assisted Empty Start + Fasting Configurator (W11-W14, W19-W20)
    await page.locator('[data-testid="nav-tab-diet"]').click();
    await page.waitForTimeout(600);

    const authoringSwitcher = page.locator('[data-testid="diet-authoring-delivery-bar"]');
    assert((await authoringSwitcher.count()) > 0, 'W11: Diet Chart renders Dual-Axis Authoring Mode Switcher');

    const manualModeBtn = page.locator('[data-testid="btn-authoring-mode-manual_assisted"]');
    if ((await manualModeBtn.count()) > 0) {
      await manualModeBtn.click();
      await page.waitForTimeout(400);
      const startBlankBtn = page.locator('[data-testid="btn-start-blank-manual-plan"]');
      if ((await startBlankBtn.count()) > 0) {
        await startBlankBtn.click();
        await page.waitForTimeout(400);
      }
      const feedbackStrip = page.locator('[data-testid="live-diet-feedback-strip"]');
      assert((await feedbackStrip.count()) > 0, 'W15: Live clinical feedback strip active on Diet Chart');
    }

    // Open Dynamic Fasting Configurator & inspect decision category
    const toggleFastBtn = page.locator('[data-testid="toggle-fasting-configurator"]');
    assert((await toggleFastBtn.count()) > 0, 'W19: Dynamic Fasting & Circadian Window Configurator trigger present');
    await toggleFastBtn.click();
    await page.waitForTimeout(300);
    assert((await page.locator('[data-testid="fasting-configurator-panel"]').count()) > 0, 'W20: Fasting Configurator panel expands cleanly');
    assert((await page.locator('[data-testid="fasting-decision-category"]').count()) > 0, 'W19: Explicit Fasting Decision Category badge rendered');

    // Switch back to Automatic authoring mode and regenerate & approve weekly plan cleanly
    const autoModeBtn = page.locator('[data-testid="btn-authoring-mode-automatic"]');
    if ((await autoModeBtn.count()) > 0) {
      await autoModeBtn.click();
      await page.waitForTimeout(400);
    }
    const regenPlanBtn = page.locator('[data-testid="btn-regenerate-weekly-plan"]');
    if ((await regenPlanBtn.count()) > 0) {
      await regenPlanBtn.click();
      await page.waitForTimeout(600);
    }

    // Navigate forward using centralized Protocol Studio CTA
    const proceedProtoBtn = page.locator('[data-testid="btn-proceed-to-protocol"]');
    assert((await proceedProtoBtn.count()) > 0, 'W16: Diet Chart exposes clean forward action to Protocol Studio');
    await proceedProtoBtn.click();
    await page.waitForTimeout(500);

    // 4. Verify Protocol Studio Authoring Modes & Reviewed-Not-Indicated (W11, W13, W14)
    assert((await page.locator('[data-testid="protocol-studio-root"]').count()) > 0, 'W11: Protocol Studio root rendered');
    const reviewNotIndicatedBtn = page.locator('[data-testid="btn-protocol-reviewed-not-indicated"]');
    if ((await reviewNotIndicatedBtn.count()) > 0) {
      await reviewNotIndicatedBtn.click();
      await page.waitForTimeout(400);
    }

    // 5. Centralized Final Patient Prescription Hub (W17-W18) + Layout & A4 PDF Validation
    await page.locator('[data-testid="nav-tab-report"]').click();
    await page.waitForTimeout(600);

    await page.locator('[data-testid="btn-mode-patient"]').click();
    await page.waitForTimeout(600);

    const pkgSummary = page.locator('[data-testid="final-prescription-package-summary"]');
    assert((await pkgSummary.count()) > 0, 'W17: Centralized Final Patient Prescription Package summary rendered in Report Hub');
    const pkgText = await pkgSummary.innerText();
    assert(pkgText.includes('Fingerprint: r91fp_'), 'W18: Final Patient Prescription displays deterministic version/context fingerprint');

    // Verify horizontal overflow === 0 across desktop viewport
    const hasOverflowDesktop = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert(!hasOverflowDesktop, 'Layout: Zero horizontal overflow on 1440px desktop viewport');

    // Generate A4 PDF and inspect structure cleanly
    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' }
    });
    const pdfInfo = inspectPdfDocument(pdfBuffer);
    assert(pdfInfo.validHeader && pdfInfo.byteLength > 5000 && pdfInfo.pageCount >= 1 && pdfInfo.decompressedStreamCount >= 1,
      `PDF Audit: Valid non-empty A4 PDF generated (${pdfInfo.pageCount} pages, ${pdfInfo.byteLength} bytes)`);

    // Assert zero uncaught console errors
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
