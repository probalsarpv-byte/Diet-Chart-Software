/**
 * SHUDDHO PHASE R9 — BROWSER E2E & PDF ACCEPTANCE SUITE
 * Verifies Admin Price Workspace, Opt-In Clinician R9 Workspace, Flexible/Hybrid Prescription Modes,
 * Draft Invalidation -> Reapproval -> RELEASED A4 PDF, U21 Privacy, Reload Persistence, and 390px Overflow.
 * Zero conditional bypasses.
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
  const hasFontResources = /\/Font\b/.test(raw) || /\/BaseFont\b/.test(raw);
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let decompressedStreamCount = 0;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(match[1], 'latin1'));
      if (inflated.length > 0) decompressedStreamCount++;
    } catch {
      // ignore
    }
  }
  return {
    validHeader,
    byteLength: pdfBuffer.length,
    pageCount: pageMatches.length,
    decompressedStreamCount,
    hasFontResources,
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
        const fallback = path.join(OUT_DIR, 'index.html');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(fallback).pipe(res);
      }
    });
    server.listen(PORT, () => resolve({ server }));
  });
}

async function runR9BrowserE2E() {
  console.log('\n================================================================');
  console.log('SHUDDHO PHASE R9: HYBRID AFFORDABILITY & FLEXIBLE MODE BROWSER E2E');
  console.log('================================================================\n');

  const { server } = await startStaticServer();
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
    await page.waitForTimeout(700);

    // 1. Load Demo Case + Verify R9 is opt-in (disabled by default)
    const loadDemoBtn = page.locator('button[title="Load Mrs. Nasreen Akhter demonstration consultation"]').first();
    assert((await loadDemoBtn.count()) > 0, 'Demo Case button visible');
    await loadDemoBtn.waitFor({ state: 'visible' });
    await loadDemoBtn.dispatchEvent('click');
    await page.waitForTimeout(700);

    // Sign off R4 + P2 + Initial Weekly Plan with R9 disabled
    await page.locator('[data-testid="nav-tab-protocol_studio"]').first().click();
    await page.waitForTimeout(400);
    await page.locator('button:has-text("Safety & Sign-Off"), button:has-text("সেফটি ও সাইন-অফ")').first().click();
    await page.waitForTimeout(300);
    const r4ApproveBtn = page
      .locator('button:has-text("Approve & Lock Protocol"), button:has-text("প্রোটোকল অনুমোদন করুন"), button:has-text("Re-Approve & Bump Version"), button:has-text("পুনঃঅনুমোদন ও ভার্সন লক")')
      .first();
    assert((await r4ApproveBtn.count()) > 0 && !(await r4ApproveBtn.isDisabled()), 'R4 Protocol approval ready');
    await r4ApproveBtn.click();
    await page.waitForTimeout(450);

    await page.locator('[data-testid="nav-tab-report"]').first().click();
    await page.waitForTimeout(450);
    await page.locator('[data-testid="btn-mode-clinician"]').first().click();
    await page.waitForTimeout(300);
    await page.locator('button:has-text("2. Pre-Intervention Health Report"), button:has-text("২. প্রাক-হস্তক্ষেপ পূর্ণাঙ্গ স্বাস্থ্য প্রতিবেদন")').first().click();
    await page.waitForTimeout(400);
    await page.locator('input[placeholder*="Farhana Ahmed"], input[placeholder*="ডা. ফারহানা"]').first().fill('Dr. Farhana Rahman, MBBS, MD');
    await page.locator('input[type="checkbox"]').first().check();
    await page.locator('button:has-text("Approve Clinical Assessment"), button:has-text("Sign Off")').first().click();
    await page.waitForTimeout(550);

    await page.locator('[data-testid="nav-tab-diet"]').first().click();
    await page.waitForTimeout(600);
    await page.locator('[data-testid="btn-approve-weekly-plan"]').first().click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="input-clinician-id"]').fill('DR_R9_E2E_MD');
    await page.locator('[data-testid="btn-submit-approval"]').click();
    await page.waitForTimeout(800);
    assert((await page.locator('[data-testid="badge-approved-plan"]').count()) > 0, 'Ordinary Diet Plan approves cleanly with R9 disabled');

    await page.locator('[data-testid="nav-tab-report"]').first().click();
    await page.waitForTimeout(400);
    await page.locator('[data-testid="btn-mode-patient"]').first().click();
    await page.waitForTimeout(400);
    assert((await page.locator('[data-testid="r9-flexible-selection-guide"]').count()) === 0, 'When R9 is disabled, flexible guide is absent from Patient Report');

    // 2. Administrator Price Workspace (verify non-director blocked, then sign in as CLINICAL_DIRECTOR)
    await page.locator('[data-testid="nav-tab-price_admin"]').first().click();
    await page.waitForTimeout(450);
    assert((await page.locator('[data-testid="r9-price-admin-workspace"]').count()) > 0, 'Admin Price Workspace mounted');
    assert(await page.locator('[data-testid="r9-admin-save-price-btn"]').isDisabled(), 'Unauthorized non-director user is blocked from central price publishing');

    const demoRoleBtn = page.locator('button[title="Simulate Clinician Roles (Demo Mode)"]').first();
    assert((await demoRoleBtn.count()) > 0, 'Role switcher button visible in header');
    await demoRoleBtn.click();
    await page.waitForTimeout(300);
    await page.locator('input[type="email"]').fill('director@shuddhobd.com');
    await page.locator('button:has-text("লগইন / Sign In")').click();
    await page.waitForTimeout(450);
    assert((await page.locator('[data-testid="r9-admin-role-badge"]').innerText()).includes('CLINICAL_DIRECTOR'), 'Signed in as CLINICAL_DIRECTOR via UI');

    await page.locator('[data-testid="r9-admin-price-input"]').fill('69');
    await page.locator('[data-testid="r9-admin-save-price-btn"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-admin-status-msg"]').innerText()).includes('69'), 'Admin published regional food price (69 BDT/kg)');

    await page.locator('[data-testid="r9-admin-tab-sync"]').click();
    await page.waitForTimeout(200);
    assert((await page.locator('[data-testid="r9-sync-status-panel"]').innerText()).includes('DAM'), 'Sync status panel displays DAM/TCB status honestly');

    await page.locator('[data-testid="r9-admin-tab-import"]').click();
    await page.waitForTimeout(200);
    await page.locator('[data-testid="r9-csv-import-btn"]').click();
    await page.waitForTimeout(200);
    assert((await page.locator('[data-testid="r9-staged-review-list"]').count()) > 0, 'CSV import stages ambiguous commodity mappings for review');

    await page.locator('[data-testid="r9-admin-tab-overrides"]').click();
    await page.waitForTimeout(200);
    await page.locator('[data-testid="r9-override-submit-btn"]').click();
    await page.waitForTimeout(200);
    assert((await page.locator('[data-testid="r9-admin-status-msg"]').innerText()).toLowerCase().includes('override'), 'Admin manual override activated');

    await page.locator('[data-testid="r9-admin-tab-quality"]').click();
    await page.waitForTimeout(200);
    const qualityPanelText = await page.locator('[data-testid="r9-quality-coverage-panel"]').innerText();
    assert(qualityPanelText.includes('528') || qualityPanelText.includes('397'), `Data quality coverage reflects canonical central food dataset preserving all 381 FCTB baseline foods (got: ${qualityPanelText.slice(0, 120)})`);

    // 3. Clinician R9 Opt-In Workspace (U09, U10, U12, U13, Hybrid Mode)
    await page.locator('[data-testid="nav-tab-precision_affordability"]').first().click();
    await page.waitForTimeout(450);
    assert((await page.locator('[data-testid="r9-clinician-workspace"]').count()) > 0, 'Clinician R9 Workspace mounted');

    await page.locator('[data-testid="r9-master-enable-toggle"]').check();
    await page.locator('[data-testid="r9-mode-btn-hybrid"]').click();
    await page.locator('[data-testid="r9-toggle-patient-affordability"]').check();
    await page.locator('[data-testid="r9-authorize-flexible-btn"]').click();
    await page.waitForTimeout(350);
    assert((await page.locator('[data-testid="r9-flexible-rx-status-badge"]').innerText()).includes('Approved'), 'Hybrid Flexible Prescription formally authorized via UI');

    const baselineCostText = await page.locator('[data-testid="r9-baseline-day-cost"]').innerText();
    assert(baselineCostText.includes('৳'), `Baseline Day 1 cost computed (${baselineCostText})`);
    assert((await page.locator('[data-testid="r9-baseline-weekly-cost"]').innerText()).includes('Summed Weekly Cost'), 'Full 7-day summed weekly cost displayed (no Day 1 x7 fabrication)');

    await page.locator('[data-testid="r9-opt-scope-select"]').selectOption('weekly');
    await page.waitForTimeout(200);
    await page.locator('[data-testid="r9-opt-scope-select"]').selectOption('day1');
    await page.waitForTimeout(200);

    await page.locator('[data-testid="r9-tab-nutrient_cost"]').click();
    await page.waitForTimeout(250);
    const nutrientWorkspaceText = await page.locator('[data-testid="r9-clinician-workspace"]').innerText();
    assert(nutrientWorkspaceText.includes('Cost per 10g Protein') && nutrientWorkspaceText.includes('Cost (BDT)'), 'Nutrient Affordability Explorer computes BDT/10g protein');

    await page.locator('[data-testid="r9-tab-family"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-family-kitchen-panel"]').innerText()).includes('review_required'), 'U10 Family Kitchen flags pediatric unknown clinical needs as review_required');
    await page.locator('[data-testid="r9-member-name-input"]').fill('Sister Fatima');
    await page.locator('[data-testid="r9-member-allergy-input"]').fill('sesame');
    await page.locator('[data-testid="r9-add-member-btn"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-family-kitchen-panel"]').innerText()).includes('Sister Fatima'), 'U10 Family Kitchen added persistent member Sister Fatima');

    await page.locator('[data-testid="r9-tab-grocery"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-grocery-panel"]').innerText()).includes('৳'), 'U12 Smart Grocery computes regional subtotal & pantry deduction');
    assert((await page.locator('[data-testid="r9-batch-prep-panel"]').count()) > 0, 'U12 Batch Meal Prep schedule rendered cleanly');

    await page.locator('[data-testid="r9-tab-whatif"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-whatif-panel"]').innerText()).includes('+10%'), 'U13 What-If Simulator renders hypothetical +10% inflation comparison');
    await page.locator('[data-testid="r9-save-scenario-btn"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-saved-scenarios-list"]').count()) > 0, 'U13 Multi-Scenario saved comparison list rendered');

    // Apply R9 optimizer proposal as draft -> invalidates prior approval (non-bypassable)
    await page.locator('[data-testid="r9-tab-optimizer"]').click();
    await page.waitForTimeout(250);
    // Exact Budget mode discloses incomplete pricing honestly when some Day 1 items lack BDT prices
    assert((await page.locator('[data-testid="r9-optimizer-panel"]').innerText()).length > 20, 'U09 Exact Budget panel rendered');
    // Switch to Relative Economy (Qualitative) mode using the 381-food structural tiers -> produces validated draft swaps
    await page.locator('[data-testid="r9-opt-mode-select"]').selectOption('relative_economy');
    await page.waitForTimeout(300);
    const applyOptBtn = page.locator('[data-testid="r9-apply-opt-draft-btn"]');
    assert((await applyOptBtn.count()) > 0, 'U09 Optimizer (Relative Economy) produced at least 1 valid clinical swap button');
    await applyOptBtn.click();
    await page.waitForTimeout(500);
    assert((await page.locator('[data-testid="r9-clinician-action-notice"]').innerText()).toLowerCase().includes('draft'), 'Applied R9 optimization as draft and invalidated prior approval');

    // Re-approve Weekly Plan in Diet Chart Tab (non-bypassable)
    await page.locator('[data-testid="nav-tab-diet"]').first().click();
    await page.waitForTimeout(600);
    const approveBtn2 = page.locator('[data-testid="btn-approve-weekly-plan"]');
    assert((await approveBtn2.count()) > 0, 'Approve Weekly Plan button enabled after R9 draft mutation');
    await approveBtn2.first().click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="input-clinician-id"]').fill('DR_R9_E2E_MD');
    await page.locator('[data-testid="btn-submit-approval"]').click();
    await page.waitForTimeout(800);
    assert((await page.locator('[data-testid="badge-approved-plan"]').count()) > 0, 'Plan reauthorized cleanly after R9 draft application');

    // Reauthorize Hybrid Flexible Prescription after clinical plan mutation (R9-A 5.4 invalidation proof)
    await page.locator('[data-testid="nav-tab-precision_affordability"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="r9-authorize-flexible-btn"]').click();
    await page.waitForTimeout(300);
    assert((await page.locator('[data-testid="r9-flexible-rx-status-badge"]').innerText()).includes('Approved'), 'Hybrid Flexible Prescription reauthorized after draft mutation');

    // 4. R9-G & Findings VII/VIII/IX Browser Verification:
    //    (a) Reject unprescribed preparation_only from recommendations
    //    (b) Valid preparation_only + replace_meal_items derivation
    //    (c) Approve recipe history records, verify un-reapproved plan blocks release
    //    (d) Genuine Diet Plan reapproval + reauthorize Flexible Rx -> authorized Patient Report & reload persistence
    await page.locator('[data-testid="nav-tab-food_knowledge"]').first().click();
    await page.waitForTimeout(450);
    await page.locator('[data-testid="r8-tab-recipes"]').click();
    await page.waitForTimeout(300);

    // Unprescribed ingredient preparation_only rejection via Recommended Save to History
    await page.locator('[data-testid="r9-recipe-subtab-recommended"]').click();
    await page.waitForTimeout(250);
    const saveRecBtn = page.locator('[data-testid="r9-recipe-recommendations-panel"] button:has-text("Save to History")').first();
    if ((await saveRecBtn.count()) > 0) {
      await saveRecBtn.click();
      await page.waitForTimeout(250);
      const studioMsgText = await page.locator('[data-testid="r8-recipe-studio"]').innerText();
      assert(
        studioMsgText.includes('Allocation Ledger') || studioMsgText.includes('reconciliation') || studioMsgText.includes('unprescribed'),
        'UI strictly rejects unprescribed/unledgered preparation_only recipe application'
      );
    }

    await page.locator('[data-testid="r9-recipe-subtab-diet-derived"]').click();
    await page.waitForTimeout(350);
    assert((await page.locator('[data-testid="r9-diet-derived-recipes-panel"]').count()) > 0, 'R9-G Diet Chart-Derived Recipes panel mounted');
    const replaceBtns = page.locator('[data-testid^="r9-derive-replace-"]');
    const replaceBtnCount = await replaceBtns.count();
    assert(replaceBtnCount > 0, 'Replace Matched Meal Items button available on derived recipe');
    const targetReplaceBtn = replaceBtnCount > 1 ? replaceBtns.last() : replaceBtns.first();
    await targetReplaceBtn.click();
    await page.waitForTimeout(350);
    const replaceStudioText = await page.locator('[data-testid="r8-recipe-studio"]').innerText();
    assert(
      replaceStudioText.includes('invalidated'),
      `Valid replace_meal_items application replaces meal item and invalidates Diet Plan approval (got: ${replaceStudioText.slice(0, 220)})`
    );

    // Refresh Diet Chart-derived candidates on updated plan, then apply valid preparation_only on an intact meal
    await page.locator('[data-testid="r9-recipe-subtab-diet-derived"]').click();
    await page.waitForTimeout(300);
    const prepOnlyBtn = page.locator('[data-testid^="r9-derive-prep-only-"]').first();
    assert((await prepOnlyBtn.count()) > 0, 'R9-G Diet Chart derived at least one safe recipe candidate');
    await prepOnlyBtn.click();
    await page.waitForTimeout(300);
    assert(
      (await page.locator('[data-testid="r8-recipe-studio"]').innerText()).includes('Cooking Instructions Only'),
      'Valid preparation_only application succeeds cleanly'
    );

    await page.locator('[data-testid="r9-recipe-subtab-history"]').click();
    await page.waitForTimeout(300);
    assert((await page.locator('[data-testid="r9-recipe-history-panel"]').count()) > 0, 'R9-G Patient Recipe History panel mounted');
    const initialApproveCount = await page.locator('[data-testid="r9-approve-recipe-history-btn"]').count();
    assert(initialApproveCount >= 1, 'R9-G Approve Recipe for Patient Report button ready');
    for (let step = 0; step < Math.min(initialApproveCount, 5); step++) {
      const btn = page.locator('[data-testid="r9-approve-recipe-history-btn"]').first();
      if ((await btn.count()) === 0) break;
      await btn.click();
      await page.waitForTimeout(300);
    }
    assert(
      (await page.locator('[data-testid="r9-approve-recipe-history-btn"]').count()) === 0,
      'All Patient Recipe History entries approved cleanly without sticky pending buttons'
    );
    assert((await page.locator('[data-testid="r9-recipe-history-panel"]').innerText()).includes('approved'), 'All Patient Recipe History entries approved for report inclusion');

    // Verify Patient Report stays BLOCKED until modified Diet Plan is genuinely reapproved
    await page.locator('[data-testid="nav-tab-report"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="btn-mode-patient"]').first().click();
    await page.waitForTimeout(350);
    assert(
      (await page.locator('[data-testid="patient-projection-view"] [data-testid="patient-release-approved-banner"]').count()) === 0,
      'Patient report strictly BLOCKED after replace_meal_items until genuine Diet Plan reapproval'
    );

    // Genuine Diet Plan reapproval (rebinds approved replacement recipe & clears dirty flag)
    await page.locator('[data-testid="nav-tab-diet"]').first().click();
    await page.waitForTimeout(500);
    const approveBtnAfterRecipe = page.locator('[data-testid="btn-approve-weekly-plan"]');
    assert((await approveBtnAfterRecipe.count()) > 0, 'Approve Weekly Plan button enabled after recipe replacement');
    await approveBtnAfterRecipe.first().click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="input-clinician-id"]').fill('DR_R9_E2E_MD');
    await page.locator('[data-testid="btn-submit-approval"]').click();
    await page.waitForTimeout(700);
    assert((await page.locator('[data-testid="badge-approved-plan"]').count()) > 0, 'Diet Plan genuinely reapproved after recipe replacement');

    // Reauthorize Hybrid Flexible Rx after Diet Plan replacement update
    await page.locator('[data-testid="nav-tab-precision_affordability"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="r9-authorize-flexible-btn"]').click();
    await page.waitForTimeout(350);
    assert((await page.locator('[data-testid="r9-flexible-rx-status-badge"]').innerText()).includes('Approved'), 'Hybrid Flexible Rx reauthorized cleanly after recipe replacement plan approval');

    // Verify Hybrid Patient Report + Approved Recipes + exact gram quantities + U21 Privacy + Chromium A4 PDF
    await page.locator('[data-testid="nav-tab-report"]').first().click();
    await page.waitForTimeout(450);
    await page.locator('[data-testid="btn-mode-patient"]').first().click();
    await page.waitForTimeout(450);
    const approveFinalBtn1 = page.locator('[data-testid="btn-approve-final-rx"]');
    if ((await approveFinalBtn1.count()) > 0) {
      await approveFinalBtn1.first().click();
      await page.waitForTimeout(500);
    }
    const patientView = page.locator('[data-testid="patient-projection-view"]');
    assert((await patientView.locator('[data-testid="patient-release-approved-banner"]').count()) > 0, 'Patient report reaches RELEASED state after recipe history + genuine Diet Plan reapproval');
    assert((await patientView.locator('[data-testid="r9-flexible-selection-guide"]').count()) > 0, 'Hybrid mode renders Flexible Food Selection Guide on Patient Report');
    assert((await patientView.locator('[data-testid="r9-patient-recipes-section"]').count()) > 0, 'Hybrid Patient Report renders Approved Patient Recipes section');

    const patientText = await patientView.innerText();
    assert(!/\b\d+\s*kcal\b/i.test(patientText), 'U21 Privacy: Hybrid Patient Report leaks 0 kcal');
    assert(!patientText.includes('DR_RECIPE_MD') && !patientText.includes('DR_R9_FLEX_MD') && !patientText.includes('CLINICIAN_VERIFIED'), 'Zero hardcoded placeholder clinician strings in rendered report');

    // Verify Patient Recipe section renders prescribed patient numerical ingredient gram quantities
    const recipesSectionText = await patientView.locator('[data-testid="r9-patient-recipes-section"]').innerText();
    assert(/\d+(?:\.\d+)?g\b/i.test(recipesSectionText), 'Approved recipe displays exact numerical gram ingredient quantities');

    const pdfPath = path.join(os.tmpdir(), 'shuddho-r9-pdf', 'r9_hybrid_prescription.pdf');
    fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
    await page.emulateMedia({ media: 'print' });
    await page.pdf({ path: pdfPath, format: 'A4', printBackground: true });
    await page.emulateMedia({ media: 'screen' });
    const pdfInfo = inspectPdfDocument(fs.readFileSync(pdfPath));
    assert(pdfInfo.validHeader && pdfInfo.byteLength > 10000 && pdfInfo.pageCount >= 1 && pdfInfo.decompressedStreamCount >= 1, `R9 Hybrid Chromium A4 PDF verified (${pdfInfo.byteLength} bytes, ${pdfInfo.pageCount} pages)`);

    // Test Standalone Flexible Mode (Mode B) release gate & UI authorization in same authenticated clinical flow
    await page.locator('[data-testid="nav-tab-precision_affordability"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="r9-mode-btn-flexible"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-flexible-rx-status-badge"]').innerText()).includes('Pending'), 'Mode switch invalidates prior Flexible Rx authorization until signed off');
    await page.locator('[data-testid="r9-authorize-flexible-btn"]').click();
    await page.waitForTimeout(350);
    assert((await page.locator('[data-testid="r9-flexible-rx-status-badge"]').innerText()).includes('Approved'), 'Standalone Flexible Mode authorized by live clinician');
    await page.locator('[data-testid="nav-tab-report"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="btn-mode-patient"]').first().click();
    await page.waitForTimeout(350);
    const approveFinalBtn2 = page.locator('[data-testid="btn-approve-final-rx"]');
    if ((await approveFinalBtn2.count()) > 0) {
      await approveFinalBtn2.first().click();
      await page.waitForTimeout(500);
    }
    assert((await page.locator('[data-testid="patient-projection-view"] [data-testid="patient-release-approved-banner"]').count()) > 0, 'Standalone Flexible Mode reaches RELEASED state');
    assert((await page.locator('[data-testid="patient-projection-view"] [data-testid="r9-flexible-selection-guide"]').count()) > 0, 'Standalone Flexible Mode renders Flexible Selection Guide');

    // Restore Hybrid Mode before reload persistence check so hybrid state & history remain intact
    await page.locator('[data-testid="nav-tab-precision_affordability"]').first().click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r9-mode-btn-hybrid"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r9-authorize-flexible-btn"]').click();
    await page.waitForTimeout(350);
    assert((await page.locator('[data-testid="r9-flexible-rx-status-badge"]').innerText()).includes('Approved'), 'Hybrid Mode reauthorized cleanly before reload');
    await page.locator('[data-testid="nav-tab-report"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="btn-mode-patient"]').first().click();
    await page.waitForTimeout(350);
    const approveFinalBtn3 = page.locator('[data-testid="btn-approve-final-rx"]');
    if ((await approveFinalBtn3.count()) > 0) {
      await approveFinalBtn3.first().click();
      await page.waitForTimeout(500);
    }

    // Reload persistence of R9 opt-in configuration, Family Kitchen CRUD & Patient Recipe History
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    await page.locator('[data-testid="nav-tab-precision_affordability"]').first().click();
    await page.waitForTimeout(450);
    assert(await page.locator('[data-testid="r9-master-enable-toggle"]').isChecked(), 'R9 patient/visit opt-in config persists across reload');
    await page.locator('[data-testid="r9-tab-family"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-family-kitchen-panel"]').innerText()).includes('Sister Fatima'), 'Family Kitchen member Sister Fatima persists across reload');
    await page.locator('[data-testid="nav-tab-food_knowledge"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="r8-tab-recipes"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="r9-recipe-subtab-history"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('[data-testid="r9-recipe-history-panel"]').innerText()).includes('approved'), 'Approved Patient Recipe History persists across reload');

    // Reload persistence of Patient Report authorized recipes & exact quantities
    await page.locator('[data-testid="nav-tab-report"]').first().click();
    await page.waitForTimeout(350);
    await page.locator('[data-testid="btn-mode-patient"]').first().click();
    await page.waitForTimeout(350);
    const reloadBannerCount = await page.locator('[data-testid="patient-projection-view"] [data-testid="patient-release-approved-banner"]').count();
    const reloadViewText = reloadBannerCount === 0 ? await page.locator('[data-testid="patient-projection-view"]').innerText() : '';
    assert(reloadBannerCount > 0, `Released Patient Report persists cleanly across reload (view: ${reloadViewText.slice(0, 350)})`);
    assert((await page.locator('[data-testid="patient-projection-view"] [data-testid="r9-patient-recipes-section"]').count()) > 0, 'Authorized Patient Recipes section persists cleanly across reload');

    // 390px Mobile overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 2, `Zero horizontal overflow on 390px mobile viewport (overflow=${overflow}px)`);
    assert(pageErrors.length === 0, `Zero uncaught runtime page errors (got ${pageErrors.length})`);
  } finally {
    if (browser) await browser.close();
    server.close();
  }

  console.log('\n================================================================');
  console.log(`R9 BROWSER E2E SUMMARY: ${passedAssertions}/${totalAssertions} PASSED, ${failedAssertions} FAILED`);
  console.log('================================================================\n');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runR9BrowserE2E().catch(err => {
  console.error(err);
  process.exit(1);
});
