// Run: node --test /mnt/project-files/engine/engine.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const E = require('./nodule-engine.js');
const PACK = path.join(__dirname, '..', 'source-pack');

const pct = p => p * 100;
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} (tol ${tol})`);

/* ---------------- Brock vs official spreadsheets (40 cases) ---------------- */
test('Brock matches official Brock spreadsheets (LibreOffice recalculation) to 1e-12', () => {
  const ref = require(path.join(PACK, 'brock-spreadsheet-reference-outputs.json'));
  assert.equal(ref.length, 40);
  let checked = 0, skipped = 0;
  for (const c of ref) {
    const i = c.inputs;
    const inp = c.model === '2b'
      ? { age: i.age, female: i.female, familyHistory: i.family_hx, emphysema: i.emphysema, sizeMm: i.size_mm,
          type: { solid: 'solid', ps: 'partSolid', ggn: 'ggn' }[i.type], upperLobe: i.upper_lobe, count: i.count, spiculation: i.spiculated }
      : { female: i.female, sizeMm: i.size_mm, upperLobe: i.upper_lobe, spiculation: i.spiculated };
    if (c.model === '2b' && i.count < 1) { // spreadsheet accepts count 0; the engine rejects it (a nodule is present)
      assert.throws(() => E.risk.brock(inp, 'full'), /count/); skipped++; continue;
    }
    const r = E.risk.brock(inp, c.model === '2b' ? 'full' : 'parsimonious');
    close(r.probability, c.spreadsheet_probability, 1e-12, c.file); checked++;
  }
  assert.equal(checked, 39); assert.equal(skipped, 1);
});

/* ---------------- Published worked examples ---------------- */
test('Brock published BTS examples (Radiology Assistant)', () => {
  const a = E.risk.brock({ age: 45, female: 1, familyHistory: 0, emphysema: 0, sizeMm: 8, type: 'solid', upperLobe: 0, count: 1, spiculation: 0 });
  assert.equal(pct(a.probability).toFixed(1), '1.9');
  const b = E.risk.brock({ age: 65, female: 0, familyHistory: 1, emphysema: 1, sizeMm: 26, type: 'solid', upperLobe: 1, count: 1, spiculation: 1 });
  assert.equal(pct(b.probability).toFixed(1), '67.7');
});
test('Mayo and VA published worked example (Schultz 2008): 25% and 29%', () => {
  const m = E.risk.mayo({ age: 54, smoker: 1, extrathoracicCancerOver5y: 0, diameterMm: 16, spiculation: 0, upperLobe: 1 });
  assert.equal(Math.round(pct(m.probability)), 25);
  const v = E.risk.va({ age: 54, smoker: 1, diameterMm: 16, yearsSinceQuit: 10 });
  assert.equal(Math.round(pct(v.probability)), 29);
});
test('Herder published example (BTS, Radiology Assistant): 10.4%', () => {
  const h = E.risk.herder({ age: 65, smoker: 0, extrathoracicCancerOver5y: 0, diameterMm: 26, spiculation: 1, upperLobe: 1, pet: 'none' });
  assert.equal(pct(h.probability).toFixed(1), '10.4');
});
test('Risk models agree with Python reference implementation (self-computed cases)', () => {
  const cases = require(path.join(PACK, 'risk-model-test-cases.json'));
  let n = 0;
  for (const c of cases) {
    const i = c.inputs;
    let p;
    if (c.model === 'Mayo' || c.model.startsWith('Mayo')) p = E.risk.mayo({ age: i.age, smoker: i.smoker, extrathoracicCancerOver5y: i.extrathoracic_cancer_gt5y, diameterMm: i.diameter_mm, spiculation: i.spiculated, upperLobe: i.upper_lobe });
    else if (c.model.startsWith('VA')) p = E.risk.va({ age: i.age, smoker: i.smoker, diameterMm: i.diameter_mm, yearsSinceQuit: i.years_quit });
    else if (c.model === 'Herder' && 'mayo_probability' in i) p = E.risk.herder({ mayoProbability: i.mayo_probability, pet: i.pet });
    else continue;
    close(pct(p.probability), c.reference_value, 1e-3, c.id); n++;
  }
  assert.ok(n >= 12, 'expected at least 12 cases, ran ' + n);
});
test('VA ignores years since quitting for never-smokers', () => {
  const a = E.risk.va({ age: 60, smoker: 0, diameterMm: 10, yearsSinceQuit: 20 });
  const b = E.risk.va({ age: 60, smoker: 0, diameterMm: 10, yearsSinceQuit: 0 });
  assert.equal(a.probability, b.probability);
});
test('Risk model eligibility warnings', () => {
  assert.ok(E.risk.brock({ age: 40, female: 0, sizeMm: 8, type: 'solid', count: 1, perifissural: true }).warnings.length >= 2);
  assert.ok(E.risk.mayo({ age: 60, diameterMm: 35 }).warnings.some(w => /4-30/.test(w)));
  assert.ok(E.risk.va({ age: 60, smoker: 1, diameterMm: 5 }).warnings.some(w => /7-30/.test(w)));
  assert.throws(() => E.risk.herder({ mayoProbability: 25, pet: 'none' }), /fraction/);
});

/* ---------------- Measurement ---------------- */
test('Mean diameter per guideline, including round-half-up for v2026', () => {
  assert.equal(E.measure.meanDiameter('fleischner', 6.4, 4.8).value, 6);      // 5.6 -> 6
  assert.equal(E.measure.meanDiameter('lungrads2022', 6.4, 4.8).value, 5.6);
  assert.equal(E.measure.meanDiameter('lungrads2026', 6.4, 4.8).value, 6);    // 6 and 5 -> 5.5 -> 6
  assert.equal(E.measure.meanDiameter('lungrads2026', 6.5, 4.4).value, 6);    // 7 and 4 -> 5.5 -> 6
  assert.equal(E.measure.meanDiameter('lungrads2026', 6.4, 4.4).value, 5);    // 6 and 4 -> 5
  assert.equal(E.measure.meanDiameter('fleischner', 7.5, 7.5).value, 8);
  assert.equal(E.measure.meanDiameter('nlcsp', 8.25, 6.0).value, 7.2);        // 8.3 (8.25 half-up) and 6.0 -> 7.15 -> 7.2
});
test('Lung-RADS growth thresholds: v2022 > 1.5 mm, v2026 >= 2 mm, within 12 months', () => {
  assert.equal(E.measure.lungRadsGrowth('2022', 5.2, 7.0, 12).status, 'growing');
  assert.equal(E.measure.lungRadsGrowth('2022', 5.5, 7.0, 12).status, 'stable');   // exactly 1.5 is not > 1.5
  assert.equal(E.measure.lungRadsGrowth('2026', 5, 7, 12).status, 'growing');      // exactly 2
  assert.equal(E.measure.lungRadsGrowth('2026', 6, 7, 12).status, 'stable');
  const late = E.measure.lungRadsGrowth('2026', 5, 8, 24);
  assert.equal(late.status, 'stable'); assert.ok(late.needsReview);
});
test('NLCSP growth definitions (diameter and volume)', () => {
  assert.equal(E.measure.nlcspGrowthDiameter(5.0, 6.6, 12).status, 'growing');
  assert.equal(E.measure.nlcspGrowthDiameter(5.0, 6.5, 12).status, 'stable');      // +1.5 is stable
  assert.equal(E.measure.nlcspGrowthDiameter(5.0, 6.6, 36).status, 'slowGrowing');
  assert.equal(E.measure.nlcspGrowthDiameter(6.5, 5.0, 12).status, 'decreased');
  assert.equal(E.measure.nlcspGrowthVolume(100, 150, 180, false).status, 'growing');   // +50%, VDT ~308 d
  assert.equal(E.measure.nlcspGrowthVolume(100, 130, 730, false).status, 'stable');    // VDT ~1929 d, single interval
  assert.equal(E.measure.nlcspGrowthVolume(100, 130, 730, true).status, 'slowGrowing');
  assert.equal(E.measure.nlcspGrowthVolume(100, 120, 90, false).status, 'stable');     // +20%
  assert.equal(E.measure.nlcspGrowthVolume(100, 75, 90, false).status, 'decreased');
});

/* ---------------- Routing ---------------- */
test('Routing', () => {
  assert.deepEqual(E.route({ setting: 'screening' }).ruleSets, ['nlcsp', 'lungrads2026', 'lungrads2022']);
  assert.deepEqual(E.route({ setting: 'incidental', age: 60 }).ruleSets, ['fleischner']);
  assert.deepEqual(E.route({ setting: 'incidental', age: 30 }).ruleSets, []);
  assert.deepEqual(E.route({ setting: 'incidental', age: 60, knownPrimaryCancer: true }).ruleSets, []);
  assert.ok(E.route({ setting: 'incidental', age: 60, petDone: true }).riskModels.includes('herder'));
  assert.deepEqual(E.route({ setting: 'screening', lungCancerDiagnosed: true }).ruleSets, []);
});

/* ---------------- Fleischner: every cell of the table ---------------- */
test('Fleischner solid table (all 12 cells)', () => {
  const F = (multiple, risk, sizeMm) => E.fleischner({ age: 60, type: 'solid', multiple, risk, sizeMm }).recommendation;
  assert.equal(F(false, 'low', 5), 'No routine follow-up');
  assert.equal(F(false, 'low', 6), 'CT at 6-12 months, then consider CT at 18-24 months');
  assert.equal(F(false, 'low', 8), 'CT at 6-12 months, then consider CT at 18-24 months');
  assert.equal(F(false, 'low', 9), 'Consider CT at 3 months, PET/CT, or tissue sampling');
  assert.equal(F(false, 'high', 5), 'Optional CT at 12 months');
  assert.equal(F(false, 'high', 7), 'CT at 6-12 months, then CT at 18-24 months');
  assert.equal(F(false, 'high', 12), 'Consider CT at 3 months, PET/CT, or tissue sampling');
  assert.equal(F(true, 'low', 4), 'No routine follow-up');
  assert.equal(F(true, 'low', 7), 'CT at 3-6 months, then consider CT at 18-24 months');
  assert.equal(F(true, 'low', 10), 'CT at 3-6 months, then consider CT at 18-24 months');
  assert.equal(F(true, 'high', 5), 'Optional CT at 12 months');
  assert.equal(F(true, 'high', 7), 'CT at 3-6 months, then at 18-24 months');
  assert.equal(F(true, 'high', 10), 'CT at 3-6 months, then at 18-24 months');
});
test('Fleischner subsolid table', () => {
  const F = (type, multiple, sizeMm, solidComponentMm) => E.fleischner({ age: 60, type, multiple, sizeMm, solidComponentMm });
  assert.equal(F('ggn', false, 5).recommendation, 'No routine follow-up');
  assert.match(F('ggn', false, 6).recommendation, /6-12 months to confirm persistence, then CT every 2 years until 5 years/);
  assert.equal(F('partSolid', false, 5).recommendation, 'No routine follow-up');
  assert.match(F('partSolid', false, 10).recommendation, /3-6 months.*annual CT should be performed for 5 years/);
  assert.ok(F('partSolid', false, 12, 6).notes.some(n => /highly suspicious/.test(n)));
  assert.match(F('ggn', true, 4).recommendation, /If stable, consider CT at 2 and 4 years/);
  assert.match(F('partSolid', true, 8).recommendation, /most suspicious nodule/);
});
test('Fleischner rounds size to the nearest mm (5.5 -> 6) and exclusions apply', () => {
  assert.equal(E.fleischner({ age: 60, type: 'solid', risk: 'low', sizeMm: 5.5 }).sizeUsedMm, 6);
  assert.equal(E.fleischner({ age: 60, type: 'solid', risk: 'low', sizeMm: 8.4 }).recommendation, 'CT at 6-12 months, then consider CT at 18-24 months');
  assert.equal(E.fleischner({ age: 60, type: 'solid', risk: 'low', sizeMm: 8.5 }).recommendation, 'Consider CT at 3 months, PET/CT, or tissue sampling');
  for (const x of [{ age: 34 }, { age: 60, immunocompromised: true }, { age: 60, knownPrimaryCancer: true }, { age: 60, screening: true }])
    assert.equal(E.fleischner(Object.assign({ type: 'solid', risk: 'low', sizeMm: 7 }, x)).applicable, false);
});

/* ---------------- Lung-RADS ---------------- */
const LR = (v, f) => E.lungRads.finding(v, f).category;
test('Lung-RADS solid thresholds (both versions)', () => {
  for (const v of ['2022', '2026']) {
    assert.equal(LR(v, { kind: 'solid', status: 'baseline', sizeMm: 5.9 }), '2');
    assert.equal(LR(v, { kind: 'solid', status: 'baseline', sizeMm: 6 }), '3');
    assert.equal(LR(v, { kind: 'solid', status: 'baseline', sizeMm: 7.9 }), '3');
    assert.equal(LR(v, { kind: 'solid', status: 'baseline', sizeMm: 8 }), '4A');
    assert.equal(LR(v, { kind: 'solid', status: 'baseline', sizeMm: 14.9 }), '4A');
    assert.equal(LR(v, { kind: 'solid', status: 'baseline', sizeMm: 15 }), '4B');
    assert.equal(LR(v, { kind: 'solid', status: 'new', sizeMm: 3.9 }), '2');
    assert.equal(LR(v, { kind: 'solid', status: 'new', sizeMm: 4 }), '3');
    assert.equal(LR(v, { kind: 'solid', status: 'new', sizeMm: 6 }), '4A');
    assert.equal(LR(v, { kind: 'solid', status: 'new', sizeMm: 8 }), '4B');
    assert.equal(LR(v, { kind: 'solid', status: 'growing', sizeMm: 7.9 }), '4A');
    assert.equal(LR(v, { kind: 'solid', status: 'growing', sizeMm: 8 }), '4B');
  }
  assert.equal(LR('2022', { kind: 'solid', status: 'slowGrowing', sizeMm: 6 }), '4B');
  assert.equal(LR('2026', { kind: 'solid', status: 'slowGrowing', sizeMm: 6 }), '2');
  assert.equal(LR('2026', { kind: 'solid', status: 'slowGrowing', sizeMm: 8 }), '4B');
});
test('Lung-RADS stepped management', () => {
  for (const v of ['2022', '2026']) {
    assert.equal(LR(v, { kind: 'solid', status: 'stable', sizeMm: 7, priorCategory: '3' }), '2');
    assert.equal(LR(v, { kind: 'solid', status: 'stable', sizeMm: 9, priorCategory: '4A' }), '3');
  }
  assert.equal(LR('2026', { kind: 'solid', status: 'stable', sizeMm: 16, priorCategory: '4B' }), '4A');
  assert.equal(LR('2022', { kind: 'solid', status: 'stable', sizeMm: 16, priorCategory: '4B' }), '4B');
  assert.equal(LR('2026', { kind: 'solid', status: 'resolved' }), '1');
  assert.equal(LR('2022', { kind: 'solid', provenBenign: true }), '2');
});
test('Lung-RADS part-solid', () => {
  for (const v of ['2022', '2026']) {
    assert.equal(LR(v, { kind: 'partSolid', status: 'baseline', sizeMm: 5 }), '2');
    assert.equal(LR(v, { kind: 'partSolid', status: 'baseline', sizeMm: 10, solidMm: 5 }), '3');
    assert.equal(LR(v, { kind: 'partSolid', status: 'baseline', sizeMm: 10, solidMm: 6 }), '4A');
    assert.equal(LR(v, { kind: 'partSolid', status: 'baseline', sizeMm: 12, solidMm: 8 }), '4B');
    assert.equal(LR(v, { kind: 'partSolid', status: 'new', sizeMm: 5 }), '3');
    assert.equal(LR(v, { kind: 'partSolid', status: 'new', sizeMm: 9, solidMm: 3 }), '4A');
    assert.equal(LR(v, { kind: 'partSolid', status: 'growing', sizeMm: 9, solidMm: 4 }), '4B');
  }
});
test('Lung-RADS ground glass, including v2022 growing >= 30 mm = 3*', () => {
  assert.equal(LR('2022', { kind: 'ggn', status: 'baseline', sizeMm: 5 }), '2');
  assert.equal(LR('2026', { kind: 'ggn', status: 'baseline', sizeMm: 5 }), '1');
  assert.equal(LR('2026', { kind: 'ggn', status: 'growing', sizeMm: 20 }), '2');
  assert.equal(LR('2022', { kind: 'ggn', status: 'baseline', sizeMm: 30 }), '3');
  assert.equal(LR('2026', { kind: 'ggn', status: 'new', sizeMm: 31 }), '3');
  assert.equal(LR('2022', { kind: 'ggn', status: 'stable', sizeMm: 35 }), '2');
  assert.equal(LR('2026', { kind: 'ggn', status: 'slowGrowing', sizeMm: 35 }), '2');
  const g22 = E.lungRads.finding('2022', { kind: 'ggn', status: 'growing', sizeMm: 33 });
  assert.equal(g22.category, '3*'); assert.ok(g22.review); assert.ok(g22.notes.some(n => n.startsWith('*')));
  assert.match(g22.management, /6-month LDCT/);
  assert.equal(LR('2026', { kind: 'ggn', status: 'growing', sizeMm: 33 }), '4B');
});
test('Lung-RADS juxtapleural', () => {
  const j = { kind: 'juxtapleural', status: 'baseline', sizeMm: 8, juxtaCriteriaMet: true };
  assert.equal(LR('2022', j), '2');
  assert.equal(LR('2026', j), '1');
  assert.equal(LR('2026', Object.assign({}, j, { status: 'growing' })), '1');
  assert.equal(LR('2022', Object.assign({}, j, { juxtaCriteriaMet: false })), '4A');
  assert.equal(LR('2026', Object.assign({}, j, { sizeMm: 10 })), '4A');
});
test('Lung-RADS airway nodules', () => {
  assert.equal(LR('2022', { kind: 'airway', airwayLevel: 'subsegmental', status: 'baseline' }), '2');
  assert.equal(LR('2022', { kind: 'airway', airwayLevel: 'segmental', status: 'baseline' }), '4A');
  assert.equal(LR('2022', { kind: 'airway', airwayLevel: 'segmental', status: 'stable' }), '4B');
  assert.equal(LR('2026', { kind: 'airway', airwayLevel: 'segmental', status: 'new' }), '4A');
  assert.equal(LR('2026', { kind: 'airway', airwayLevel: 'segmental', persistsAt3Months: true }), '4B');
  assert.equal(LR('2026', { kind: 'airway', airwayLevel: 'subsegmental', status: 'growing' }), '4B');
});
test('Lung-RADS atypical cysts differ between versions', () => {
  const C = (v, f) => LR(v, { kind: 'cyst', cystFinding: f });
  assert.equal(C('2022', 'growingCysticComponent'), '3'); assert.equal(C('2026', 'growingCysticComponent'), '3');
  assert.equal(C('2022', 'thickWalled'), '4A');           assert.equal(C('2026', 'thickWalled'), '4A');
  assert.equal(C('2022', 'multilocularNoSolid'), '4A');   assert.equal(C('2026', 'multilocularNoSolid'), '3');
  assert.equal(C('2022', 'becameMultilocular'), '4A');    assert.equal(C('2026', 'becameMultilocular'), '3');
  assert.equal(C('2022', 'growingMultilocular'), '4B');   assert.equal(C('2026', 'growingMultilocular'), '4A');
  assert.equal(C('2022', 'growingWall'), '4B');           assert.equal(C('2026', 'growingWall'), '4B');
  assert.equal(C('2026', 'multilocularSolid'), '4B');
});
test('Lung-RADS category 0, 4X and exam-level coding', () => {
  assert.equal(LR('2026', { kind: 'solid', status: 'new', sizeMm: 9, infectionSuspected: true }), '0');
  assert.equal(LR('2026', { kind: 'solid', status: 'new', sizeMm: 9, afterCategory0: true }), '2');
  assert.equal(LR('2026', { kind: 'solid', status: 'new', sizeMm: 9, infectionSuspected: true, priorWasCategory0: true }), '2');
  assert.equal(LR('2022', { kind: 'consolidation' }), '0');
  assert.equal(LR('2026', { kind: 'solid', status: 'baseline', sizeMm: 7, suspiciousFeatures: true }), '4X');
  assert.equal(LR('2026', { kind: 'solid', status: 'baseline', sizeMm: 5, suspiciousFeatures: true }), '2');
  const ex = E.lungRads.exam('2026', { findings: [
    { kind: 'solid', status: 'baseline', sizeMm: 5 }, { kind: 'partSolid', status: 'baseline', sizeMm: 10, solidMm: 6 }], sModifier: true });
  assert.equal(ex.category, '4A'); assert.equal(ex.display, '4AS');
  assert.equal(E.lungRads.exam('2022', { findings: [{ kind: 'solid', status: 'baseline', sizeMm: 9 }], priorPending: true }).category, '0');
  assert.equal(E.lungRads.exam('2026', {}).category, '1');
  assert.match(E.lungRads.exam('2026', { findings: [{ kind: 'solid', status: 'baseline', sizeMm: 16 }] }).management, /PET\/CT/);
});

/* ---------------- Source-pack boundary cases R1-R12 ---------------- */
test('Source pack boundary cases R1-R12', () => {
  const m22 = (l, s) => E.measure.meanDiameter('lungrads2022', l, s).value;
  const m26 = (l, s) => E.measure.meanDiameter('lungrads2026', l, s).value;
  // R11: axes 6.4 x 4.8 solid baseline
  assert.equal(LR('2022', { kind: 'solid', status: 'baseline', sizeMm: m22(6.4, 4.8) }), '2');
  assert.equal(LR('2026', { kind: 'solid', status: 'baseline', sizeMm: m26(6.4, 4.8) }), '3');
  assert.match(E.fleischner({ age: 60, type: 'solid', risk: 'low', sizeMm: E.measure.meanDiameter('fleischner', 6.4, 4.8).value }).recommendation, /6-12 months/);
  // R10: 5.2 -> 7.0 in 12 months
  const g22 = E.measure.lungRadsGrowth('2022', 5.2, 7.0, 12).status;
  const g26 = E.measure.lungRadsGrowth('2026', E.util.roundHalfUp(5.2), E.util.roundHalfUp(7.0), 12).status;
  assert.equal(LR('2022', { kind: 'solid', status: g22, sizeMm: 7.0 }), '4A');
  assert.equal(LR('2026', { kind: 'solid', status: g26, sizeMm: 7 }), '4A');
  assert.equal(E.nlcsp.finding({ round: 'followup', kind: 'solid', status: E.measure.nlcspGrowthDiameter(5.2, 7.0, 12).status, sizeMm: 7.0 }).category, '4');
  // R12: 6.6 -> 8.0 (+1.4): not growth, crosses 8 mm -> classified by size (Note 5/3) as 4A
  assert.equal(E.measure.lungRadsGrowth('2022', 6.6, 8.0, 12).status, 'stable');
  assert.equal(LR('2022', { kind: 'solid', status: 'baseline', sizeMm: 8.0 }), '4A');
  // R6: GGN 30 -> 33 growing
  assert.equal(E.nlcsp.finding({ round: 'followup', kind: 'ggn', status: 'growing', sizeMm: 33 }).category, '3');
});

/* ---------------- NLCSP ---------------- */
const N = f => E.nlcsp.finding(f).category;
const brockIn = (sizeMm, extra) => Object.assign({ age: 62, female: 0, familyHistory: 0, emphysema: 0, sizeMm, type: 'solid', upperLobe: 0, count: 4, spiculation: 0 }, extra || {});
test('NLCSP PanCan bands and boundaries', () => {
  assert.equal(E.nlcsp.pancanBand(0.01499).cat, '1');
  assert.equal(E.nlcsp.pancanBand(0.015).cat, '2');
  assert.equal(E.nlcsp.pancanBand(0.0599).cat, '2');
  assert.equal(E.nlcsp.pancanBand(0.06).cat, '3');
  assert.equal(E.nlcsp.pancanBand(0.0999).cat, '3');
  assert.equal(E.nlcsp.pancanBand(0.10).cat, '4');
  assert.equal(E.nlcsp.pancanBand(0.2999).cat, '4');
  assert.equal(E.nlcsp.pancanBand(0.30).cat, '5');
});
test('NLCSP baseline uses Brock full model', () => {
  const r = E.nlcsp.finding({ round: 'baseline', kind: 'solid', brock: { age: 64, female: 0, familyHistory: 1, emphysema: 1, sizeMm: 8, type: 'solid', upperLobe: 1, count: 3, spiculation: 0 } });
  assert.equal(r.category, '2');                          // 5.19% (official sheet default example)
  close(r.brock.probability, 0.051866864806092865, 1e-12, 'sheet example');
  assert.equal(N({ round: 'baseline', kind: 'solid', brock: brockIn(4) }), '1');
  assert.equal(N({ round: 'baseline', kind: 'solid', brock: brockIn(26, { upperLobe: 1, spiculation: 1, familyHistory: 1, emphysema: 1, age: 65, count: 1 }) }), '5');
  assert.equal(N({ round: 'baseline', kind: 'juxtapleural', juxtaCriteriaMet: true, sizeMm: 9 }), '1');
  assert.equal(N({ round: 'baseline', kind: 'airway', airwayLevel: 'segmental' }), '4');
  assert.equal(N({ round: 'baseline', kind: 'airway', airwayLevel: 'subsegmental' }), '2');
  assert.equal(N({ round: 'baseline', kind: 'cyst', cystFinding: 'multilocular' }), '4');
  assert.equal(N({ round: 'baseline', kind: 'infection' }), '0');
  assert.equal(N({ round: 'baseline', kind: 'solid', suspiciousFeatures: true, brock: brockIn(8) }), '6');
  assert.throws(() => E.nlcsp.finding({ round: 'baseline', kind: 'solid' }), /Brock/);
});
test('NLCSP follow-up table', () => {
  const F = (kind, status, sizeMm, extra) => N(Object.assign({ round: 'followup', kind, status, sizeMm }, extra || {}));
  assert.equal(F('solid', 'new', 3.9), '1');
  assert.equal(F('solid', 'new', 4), '3');
  assert.equal(F('solid', 'new', 6), '4');
  assert.equal(F('solid', 'new', 8), '5');
  assert.equal(F('solid', 'growing', 7.9), '4');
  assert.equal(F('solid', 'growing', 8), '5');
  assert.equal(F('solid', 'slowGrowing', 5), '5');
  assert.equal(F('partSolid', 'new', 5), '3');
  assert.equal(F('partSolid', 'growing', 9, { solidMm: 3 }), '4');
  assert.equal(F('partSolid', 'new', 9, { solidMm: 4 }), '5');
  assert.equal(F('ggn', 'new', 20), '2');
  assert.equal(F('ggn', 'growing', 30), '3');
  assert.equal(F('ggn', 'slowGrowing', 32), '2');
  assert.equal(F('juxtapleural', 'new', 8, { juxtaCriteriaMet: true }), '2');
  assert.equal(F('airway', 'new', null, { airwayLevel: 'segmental' }), '4');
  assert.equal(F('airway', 'stable', null, { airwayLevel: 'segmental', persistsAt3Months: true }), '5');
  assert.equal(F('cyst', null, null, { cystFinding: 'newCyst' }), '4');
  assert.equal(F('cyst', null, null, { cystFinding: 'growingCysticComponent' }), '3');
  assert.equal(F('cyst', null, null, { cystFinding: 'growingMultilocular' }), '5');
});
test('NLCSP stepped management and pre-screening stability (Note 7/16)', () => {
  const S = (priorCategory, stableMonths) => N({ round: 'followup', kind: 'solid', status: 'stable', sizeMm: 6, priorCategory, stableMonths });
  assert.equal(S('1'), '1');
  assert.equal(S('2', 12), '2');
  assert.equal(S('2', 24), '1');
  assert.equal(S('3'), '2');
  assert.equal(S('4'), '3');
  const P = (m, p) => N({ round: 'baseline', kind: 'solid', preScreeningStableMonths: m, priorCategory: p });
  assert.equal(P(25), '1');
  assert.equal(P(24), '2');
  assert.equal(P(9), '2');
  assert.equal(P(8, '3'), '2');
  assert.equal(P(6, '3'), '2');
  assert.equal(P(5, '3'), '3');
  assert.equal(P(3, '4'), '3');
  assert.equal(P(2, '4'), '4');
});
test('NLCSP exam: most suspicious finding drives category; A modifier', () => {
  const ex = E.nlcsp.exam({ round: 'followup', additionalFindings: true, findings: [
    { kind: 'solid', status: 'new', sizeMm: 5 }, { kind: 'solid', status: 'growing', sizeMm: 9 }] });
  assert.equal(ex.category, '5'); assert.equal(ex.display, '5A'); assert.match(ex.management, /Respiratory Physician/);
  assert.equal(E.nlcsp.exam({ round: 'baseline' }).category, '1');
});
