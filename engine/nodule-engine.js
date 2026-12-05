/*
 * Lung nodule calculation engine
 * Pure functions, no DOM. Works in a browser (window.NoduleEngine) and in Node (require).
 * Sources and verification: /mnt/project-files/source-pack/SOURCE-PACK.md (v2, 2026-12-05).
 *
 * Decisions recorded with Dugal (2026-12-05):
 *  - Brock: full model with spiculation (official spreadsheet V1-2SEP13 coefficients) is primary;
 *    parsimonious with spiculation (V1b-2SEP13) offered as an option; no-spiculation models dropped.
 *  - Lung-RADS v2026 mean diameter: x.5 rounds UP.
 *  - Lung-RADS v2022 growing GGN >= 30 mm: category 3, flagged with an asterisk and note.
 *  - Herder takes the Mayo probability as a fraction (0-1).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NoduleEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '0.1.0';
  var EPS = 1e-9;

  function logistic(x) { return 1 / (1 + Math.exp(-x)); }
  function roundHalfUp(x) { return Math.floor(x + 0.5 + EPS); }
  function round1(x) { return Math.floor(x * 10 + 0.5 + EPS) / 10; }
  function req(cond, msg) { if (!cond) throw new Error(msg); }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function b01(x) { return x ? 1 : 0; }

  /* ------------------------------------------------------------------ */
  /* Risk models                                                         */
  /* ------------------------------------------------------------------ */

  var BROCK = {
    full: { // Tammemagi V1-2SEP13 "Full with spiculation" (McWilliams 2013 model 2b)
      label: 'Brock (PanCan) full model with spiculation',
      c: -6.78917, age: 0.0286687, female: 0.6010727, familyHistory: 0.296109,
      emphysema: 0.2953112, size: -5.385484, ggn: -0.1276173, partSolid: 0.3769578,
      upperLobe: 0.6581383, count: -0.0824156, spiculation: 0.7729335
    },
    parsimonious: { // Tammemagi V1b-2SEP13 "Parsimonious with spiculation" (model 1b)
      label: 'Brock (PanCan) parsimonious model with spiculation',
      c: -6.614352, age: 0, female: 0.6466538, familyHistory: 0, emphysema: 0,
      size: -5.553715, ggn: 0, partSolid: 0, upperLobe: 0.600924, count: 0, spiculation: 0.9308593
    }
  };

  /**
   * i: {age, female, familyHistory, emphysema, sizeMm (maximal axial diameter), type: 'solid'|'partSolid'|'ggn',
   *     upperLobe, count (all visible nodules), spiculation, perifissural?, lymphadenopathy?, setting?: 'screening'|'incidental'}
   */
  function brock(i, model) {
    model = model || 'full';
    var k = BROCK[model];
    req(k, 'Unknown Brock model: ' + model);
    req(isNum(i.sizeMm) && i.sizeMm > 0, 'Brock: nodule size (mm) is required');
    var full = model === 'full';
    if (full) {
      req(isNum(i.age), 'Brock full: age is required');
      req(isNum(i.count) && i.count >= 1, 'Brock full: nodule count (>= 1) is required');
      req(['solid', 'partSolid', 'ggn'].indexOf(i.type) >= 0, 'Brock full: type must be solid, partSolid or ggn');
    }
    var sizeT = Math.pow(i.sizeMm / 10, -0.5) - 1.58113883;
    var terms = {
      constant: k.c,
      age: full ? k.age * (i.age - 62) : 0,
      female: k.female * b01(i.female),
      familyHistory: k.familyHistory * b01(i.familyHistory),
      emphysema: k.emphysema * b01(i.emphysema),
      size: k.size * sizeT,
      type: full ? (i.type === 'ggn' ? k.ggn : i.type === 'partSolid' ? k.partSolid : 0) : 0,
      upperLobe: k.upperLobe * b01(i.upperLobe),
      count: full ? k.count * (i.count - 4) : 0,
      spiculation: k.spiculation * b01(i.spiculation)
    };
    var xb = 0; for (var t in terms) xb += terms[t];
    var w = [];
    if (isNum(i.age) && (i.age < 50 || i.age > 75)) w.push('Brock was derived in people aged 50-75; age ' + i.age + ' is outside that range.');
    if (i.perifissural) w.push('Perifissural nodules: 0 of 571 were malignant in the Brock cohorts; the model should not be applied.');
    if (i.lymphadenopathy) w.push('Brock does not apply when there is hilar or mediastinal lymphadenopathy.');
    if (i.setting === 'incidental') w.push('Brock was derived on baseline screening CT; applying it to incidental nodules is BTS practice but outside its derivation population.');
    if (i.sizeMm > 30) w.push('Nodule larger than 30 mm (a mass); BTS calculator limits size to 1-30 mm.');
    return { model: k.label, probability: logistic(xb), xb: xb, terms: terms, warnings: w,
      source: 'McWilliams et al, NEJM 2013;369:910; coefficients from official Brock spreadsheets (Tammemagi, 2 Sep 2013).' };
  }

  /** i: {age, smoker (ever), extrathoracicCancerOver5y, diameterMm, spiculation, upperLobe,
   *      priorLungCancer?, extrathoracicCancerWithin5y?, solitary?} */
  function mayo(i) {
    req(isNum(i.age) && isNum(i.diameterMm), 'Mayo: age and diameter are required');
    var x = -6.8272 + 0.0391 * i.age + 0.7917 * b01(i.smoker) + 1.3388 * b01(i.extrathoracicCancerOver5y) +
      0.1274 * i.diameterMm + 1.0407 * b01(i.spiculation) + 0.7838 * b01(i.upperLobe);
    var w = [];
    if (i.diameterMm < 4 || i.diameterMm > 30) w.push('Mayo was derived on nodules 4-30 mm.');
    if (i.priorLungCancer) w.push('Mayo excluded patients with prior lung cancer.');
    if (i.extrathoracicCancerWithin5y) w.push('Mayo excluded extrathoracic cancer diagnosed within 5 years.');
    if (i.solitary === false) w.push('Mayo was derived on solitary nodules.');
    return { model: 'Mayo Clinic (Swensen 1997)', probability: logistic(x), xb: x, warnings: w,
      source: 'Swensen et al, Arch Intern Med 1997;157:849 (equation as in Schultz et al, Thorax 2008).' };
  }

  /** i: {age, smoker (ever), diameterMm, yearsSinceQuit (0 if current or never smoker), solitary?} */
  function va(i) {
    req(isNum(i.age) && isNum(i.diameterMm), 'VA: age and diameter are required');
    var yq = i.smoker && isNum(i.yearsSinceQuit) ? i.yearsSinceQuit : 0;
    var x = -8.404 + 2.061 * b01(i.smoker) + 0.779 * (i.age / 10) + 0.112 * i.diameterMm - 0.567 * (yq / 10);
    var w = [];
    if (i.diameterMm < 7 || i.diameterMm > 30) w.push('VA model was derived on nodules 7-30 mm.');
    if (i.solitary === false) w.push('VA model was derived on solitary nodules.');
    w.push('VA cohort had 54% malignancy (mostly male veterans); it tends to overestimate in lower-prevalence settings.');
    return { model: 'VA (Gould 2007)', probability: logistic(x), xb: x, warnings: w,
      source: 'Gould et al, Chest 2007;131:383 (equation as in Schultz et al, Thorax 2008).' };
  }

  var HERDER_PET = { none: 0, faint: 2.322, moderate: 4.617, intense: 4.771 };
  /** i: mayo inputs + pet: 'none'|'faint'|'moderate'|'intense'. Optionally i.mayoProbability (fraction). */
  function herder(i) {
    req(HERDER_PET.hasOwnProperty(i.pet), 'Herder: PET uptake must be none, faint, moderate or intense');
    var m = isNum(i.mayoProbability) ? { probability: i.mayoProbability, warnings: [] } : mayo(i);
    req(m.probability >= 0 && m.probability <= 1, 'Herder: Mayo probability must be a fraction 0-1');
    var x = -4.739 + 3.691 * m.probability + HERDER_PET[i.pet];
    var w = m.warnings.slice();
    if (isNum(i.diameterMm) && i.diameterMm > 30) w.push('Herder was derived on nodules up to 30 mm.');
    return { model: 'Herder (2005)', probability: logistic(x), xb: x, mayoProbability: m.probability, warnings: w,
      note: 'PET grading (BTS): faint = uptake <= mediastinal blood pool; moderate = > blood pool; intense = markedly > blood pool.',
      source: 'Herder et al, Chest 2005;128:2490. Mayo term entered as a fraction (reproduces the BTS worked example).' };
  }

  /* ------------------------------------------------------------------ */
  /* Measurement and growth                                              */
  /* ------------------------------------------------------------------ */

  /** Mean diameter as each guideline defines it. Returns {value, display, method}. */
  function meanDiameter(guideline, longMm, shortMm) {
    req(isNum(longMm) && isNum(shortMm), 'Long and short axis (mm) are required');
    switch (guideline) {
      case 'fleischner': // average of long and short axes, rounded to nearest mm
        return { value: roundHalfUp((longMm + shortMm) / 2), method: 'Average of axes, rounded to nearest mm (Fleischner 2017)' };
      case 'lungrads2022':
      case 'nlcsp': // axes to 1 dp, mean to 1 dp
        return { value: round1((round1(longMm) + round1(shortMm)) / 2), method: 'Axes and mean to 1 decimal place' };
      case 'lungrads2026': // axes rounded to whole mm, mean rounded to whole mm (x.5 up)
        return { value: roundHalfUp((roundHalfUp(longMm) + roundHalfUp(shortMm)) / 2),
          method: 'Axes rounded to whole mm, mean rounded to whole mm (x.5 rounds up)' };
      default: throw new Error('Unknown guideline: ' + guideline);
    }
  }

  /**
   * Lung-RADS growth status from two mean diameters (already measured per version) and interval in months.
   * Returns 'growing' | 'stable' | 'decreased' plus a note. Slow growth over multiple exams must be set by the user.
   */
  function lungRadsGrowth(version, priorMean, currentMean, months) {
    req(isNum(priorMean) && isNum(currentMean) && isNum(months), 'Prior size, current size and interval are required');
    var d = currentMean - priorMean;
    var grew = version === '2026' ? d >= 2 - EPS : d > 1.5 + EPS;
    var thr = version === '2026' ? '>= 2 mm' : '> 1.5 mm';
    if (grew && months <= 12 + EPS) return { status: 'growing', change: d, note: 'Increase ' + thr + ' within 12 months.' };
    if (grew) return { status: 'stable', change: d, needsReview: true,
      note: 'Increase ' + thr + ' but over more than 12 months: not "growth" by definition. Consider slow growth (Note 8) if growth is seen over multiple exams.' };
    if (d < -1.5) return { status: 'decreased', change: d, note: 'Decreased in size.' };
    return { status: 'stable', change: d, note: d > 0 ? 'Increase below the growth threshold; consider slow growth if seen over multiple exams.' : 'No significant change.' };
  }

  /** NLCSP growth from mean diameters (1 dp) and months between scans. */
  function nlcspGrowthDiameter(priorMean, currentMean, months) {
    var d = round1(currentMean - priorMean);
    if (d > 1.5 + EPS) return months <= 24 + EPS ? { status: 'growing', change: d } : { status: 'slowGrowing', change: d };
    if (d <= -1.5 + EPS) return { status: 'decreased', change: d };
    return { status: 'stable', change: d };
  }

  /** NLCSP growth from volumes (mm3), days between scans, and whether growth spans more than one interval. */
  function nlcspGrowthVolume(v1, v2, days, multipleIntervals) {
    req(v1 > 0 && v2 > 0 && days > 0, 'Volumes and interval are required');
    var pct = (v2 - v1) / v1 * 100;
    var vdt = v2 > v1 ? days * Math.LN2 / Math.log(v2 / v1) : Infinity;
    if (pct <= -25 + EPS) return { status: 'decreased', percentChange: pct, vdtDays: vdt };
    if (pct > 25 + EPS && vdt < 600) return { status: 'growing', percentChange: pct, vdtDays: vdt };
    if (pct > 25 + EPS && vdt > 600 && multipleIntervals) return { status: 'slowGrowing', percentChange: pct, vdtDays: vdt };
    return { status: 'stable', percentChange: pct, vdtDays: vdt };
  }

  /* ------------------------------------------------------------------ */
  /* Routing                                                             */
  /* ------------------------------------------------------------------ */

  /** ctx: {setting: 'screening'|'incidental', age, immunocompromised, knownPrimaryCancer, lungCancerDiagnosed, petDone, solitary} */
  function route(ctx) {
    var out = { ruleSets: [], riskModels: [], notes: [] };
    if (ctx.lungCancerDiagnosed) {
      out.notes.push('Lung cancer already diagnosed: further imaging is staging or surveillance, not screening or incidental-nodule management.');
      return out;
    }
    if (ctx.setting === 'screening') {
      out.ruleSets = ['nlcsp', 'lungrads2026', 'lungrads2022'];
      out.riskModels = ['brockFull', 'brockParsimonious'];
    } else {
      if (isNum(ctx.age) && ctx.age < 35) out.notes.push('Fleischner 2017 does not apply under age 35.');
      else if (ctx.immunocompromised) out.notes.push('Fleischner 2017 does not apply to immunocompromised patients.');
      else if (ctx.knownPrimaryCancer) out.notes.push('Fleischner 2017 does not apply to patients with known primary cancer.');
      else out.ruleSets = ['fleischner'];
      out.riskModels = ['brockFull', 'mayo', 'va'];
      if (ctx.petDone) out.riskModels.push('herder');
      if (ctx.solitary === false) out.notes.push('Mayo, VA and Herder were derived on solitary nodules.');
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Fleischner 2017                                                     */
  /* ------------------------------------------------------------------ */

  /** i: {age, immunocompromised, knownPrimaryCancer, screening, multiple, type: 'solid'|'ggn'|'partSolid',
   *      sizeMm (rounded mean), solidComponentMm?, risk: 'low'|'high'} */
  function fleischner(i) {
    if (i.screening) return { applicable: false, reason: 'Fleischner does not apply to lung cancer screening: use Lung-RADS or NLCSP.' };
    if (isNum(i.age) && i.age < 35) return { applicable: false, reason: 'Fleischner does not apply under age 35.' };
    if (i.immunocompromised) return { applicable: false, reason: 'Fleischner does not apply to immunocompromised patients.' };
    if (i.knownPrimaryCancer) return { applicable: false, reason: 'Fleischner does not apply to patients with known primary cancer.' };
    req(isNum(i.sizeMm), 'Fleischner: size is required');
    var s = roundHalfUp(i.sizeMm);
    var r = { applicable: true, sizeUsedMm: s, notes: [] };
    if (i.type === 'solid') {
      req(i.risk === 'low' || i.risk === 'high', 'Fleischner solid: risk must be low or high');
      var band = s < 6 ? '<6 mm' : s <= 8 ? '6-8 mm' : '>8 mm';
      r.row = (i.multiple ? 'Multiple' : 'Single') + ' solid, ' + i.risk + ' risk, ' + band;
      var T = {
        single: {
          low: ['No routine follow-up', 'CT at 6-12 months, then consider CT at 18-24 months', 'Consider CT at 3 months, PET/CT, or tissue sampling'],
          high: ['Optional CT at 12 months', 'CT at 6-12 months, then CT at 18-24 months', 'Consider CT at 3 months, PET/CT, or tissue sampling']
        },
        multiple: {
          low: ['No routine follow-up', 'CT at 3-6 months, then consider CT at 18-24 months', 'CT at 3-6 months, then consider CT at 18-24 months'],
          high: ['Optional CT at 12 months', 'CT at 3-6 months, then at 18-24 months', 'CT at 3-6 months, then at 18-24 months']
        }
      };
      r.recommendation = T[i.multiple ? 'multiple' : 'single'][i.risk][s < 6 ? 0 : s <= 8 ? 1 : 2];
      if (!i.multiple && i.risk === 'high' && s < 6) r.notes.push('Certain high-risk patients with suspicious morphology, upper lobe location, or both may warrant 12-month follow-up.');
      if (i.multiple) r.notes.push('Use the most suspicious nodule as a guide to management. Follow-up intervals may vary according to size and risk.');
    } else if (i.type === 'ggn' || i.type === 'partSolid') {
      var big = s >= 6;
      if (i.multiple) {
        r.row = 'Multiple subsolid, ' + (big ? '>=6 mm' : '<6 mm');
        r.recommendation = big ? 'CT at 3-6 months. Subsequent management based on the most suspicious nodule(s).'
          : 'CT at 3-6 months. If stable, consider CT at 2 and 4 years.';
        if (!big) r.notes.push('Multiple <6 mm pure ground-glass nodules are usually benign; consider follow-up at 2 and 4 years in selected high-risk patients.');
      } else if (i.type === 'ggn') {
        r.row = 'Single ground glass, ' + (big ? '>=6 mm' : '<6 mm');
        r.recommendation = big ? 'CT at 6-12 months to confirm persistence, then CT every 2 years until 5 years' : 'No routine follow-up';
        r.notes.push(big ? 'If a solid component or growth develops, consider resection.'
          : 'In certain suspicious nodules <6 mm, consider follow-up at 2 and 4 years. If solid component(s) or growth develops, consider resection.');
      } else {
        r.row = 'Single part solid, ' + (big ? '>=6 mm' : '<6 mm');
        r.recommendation = big ? 'CT at 3-6 months to confirm persistence. If unchanged and solid component remains <6 mm, annual CT should be performed for 5 years.'
          : 'No routine follow-up';
        if (!big) r.notes.push('In practice, part-solid nodules cannot be defined as such until 6 mm.');
        if (isNum(i.solidComponentMm) && roundHalfUp(i.solidComponentMm) >= 6) r.notes.push('Persistent part-solid nodules with solid components >= 6 mm should be considered highly suspicious.');
      }
    } else throw new Error('Fleischner: type must be solid, ggn or partSolid');
    r.notes.push('Risk category (ACCP): low < 5% estimated cancer risk; high >= 5% (intermediate and high combined).');
    r.source = 'MacMahon et al, Radiology 2017;284:228, Table.';
    return r;
  }

  /* ------------------------------------------------------------------ */
  /* Lung-RADS v2022 and v2026                                           */
  /* ------------------------------------------------------------------ */

  var CAT_ORDER = ['1', '2', '3', '4A', '4B', '4X', '0'];
  function catRank(c) { return c === '0' ? -1 : CAT_ORDER.indexOf(c); }

  var LR_MGMT = {
    '2022': {
      '0': 'Comparison to prior chest CT; additional lung cancer screening CT imaging needed; or 1-3 month LDCT (suspected infection/inflammation)',
      '1': '12-month screening LDCT', '2': '12-month screening LDCT', '3': '6-month LDCT',
      '4A': '3-month LDCT; PET/CT may be considered if there is a >= 8 mm solid nodule or solid component',
      '4B': 'Diagnostic chest CT with or without contrast; PET/CT may be considered if there is a >= 8 mm solid nodule or solid component; tissue sampling; and/or referral for further clinical evaluation. Management depends on clinical evaluation, patient preference, and the probability of malignancy (Note 13: use the Brock calculator).',
      '4X': 'As for 4B: diagnostic CT, PET/CT, tissue sampling and/or referral (management depends on clinical evaluation, patient preference, and probability of malignancy)'
    },
    '2026': {
      '0': 'Comparison to prior chest CT; additional lung cancer screening CT imaging needed; or 1-3 month LDCT',
      '1': '12-month screening CT', '2': '12-month screening CT', '3': '6-month LDCT',
      '4A': '3-month LDCT and/or referral for further clinical evaluation',
      '4B': 'Transition from screening to diagnostic evaluation: PET/CT if there is a >= 8 mm solid nodule or solid component and/or tissue sampling and/or referral for further clinical evaluation. Management depends on clinical evaluation, patient preference, and the probability of malignancy (Note 13: use the Brock calculator).',
      '4X': 'Follows 4B management recommendations'
    }
  };

  function stepDown(version, prior, kindLabel) {
    // Stepped management for stable or decreased findings at follow-up.
    switch (prior) {
      case '1': return { cat: '1', rule: kindLabel + ': previously category 1, stable' };
      case '2': return { cat: '2', rule: kindLabel + ': previously category 2, stable' };
      case '3': return { cat: '2', rule: 'Category 3 finding stable or decreased at 6-month follow-up CT -> 2' };
      case '4A': return { cat: '3', rule: 'Category 4A finding stable or decreased at 3-month follow-up CT -> 3' };
      case '4B':
        if (version === '2026') return { cat: '4A', rule: 'Category 4B finding stable or decreased at 3-month follow-up CT in a patient not pursuing diagnostic evaluation -> 4A' };
        return { cat: '4B', rule: 'v2022 has no stepped downgrade for 4B (only "proven benign -> 2"); remains 4B pending diagnostic evaluation', review: true };
      default: return null;
    }
  }

  /**
   * Classify one finding.
   * n: {kind: 'none'|'benign'|'solid'|'partSolid'|'ggn'|'juxtapleural'|'airway'|'cyst'|'consolidation',
   *     status: 'baseline'|'new'|'growing'|'slowGrowing'|'stable'|'decreased'|'resolved',
   *     sizeMm (mean diameter, measured per version), solidMm (part-solid solid component),
   *     priorCategory ('1','2','3','4A','4B') for stable/decreased findings,
   *     juxtaCriteriaMet (solid, smooth, oval/lentiform/triangular, [2026: visceral pleura contact, no tenting]),
   *     airwayLevel: 'subsegmental'|'segmental', persistsAt3Months,
   *     cystFinding: see below, infectionSuspected, afterCategory0 (new nodule at 1-3 mo follow-up after LR 0),
   *     priorWasCategory0, suspiciousFeatures (4X), provenBenign}
   */
  function lungRadsFinding(version, n) {
    req(version === '2022' || version === '2026', 'Lung-RADS version must be "2022" or "2026"');
    var v26 = version === '2026';
    var st = n.status || 'baseline';
    var s = n.sizeMm, sc = n.solidMm;
    var res = function (cat, rule, extra) {
      var o = { category: cat, rule: rule, notes: [] };
      if (extra) for (var k in extra) o[k] = extra[k];
      return o;
    };
    var r;

    if (n.provenBenign || st === 'resolved') {
      r = v26 ? res('1', 'Category 2-4X finding that resolves or is proven benign following diagnostic workup -> 1')
        : res('2', 'Category 4B lesion proven benign following diagnostic workup -> 2 (resolved findings may be downgraded based on other findings)');
      return finish(version, r, n);
    }

    switch (n.kind) {
      case 'none': r = res('1', 'No lung nodules'); break;
      case 'benign': r = res('1', 'Nodule with benign features (complete, central, popcorn or concentric ring calcification, or fat-containing)'); break;

      case 'consolidation':
        r = res('0', 'Segmental or lobar consolidation (suspected infectious or inflammatory process): 1-3 month LDCT'); break;

      case 'juxtapleural':
        req(isNum(s), 'Size required');
        if (n.juxtaCriteriaMet && s < 10 && (st === 'baseline' || st === 'new' || (v26 && (st === 'growing' || st === 'stable')) || (!v26 && st === 'stable'))) {
          r = v26 ? res('1', 'Juxtapleural nodule < 10 mm (baseline, new, or growing), in contact with visceral pleura, solid, smooth, oval/lentiform/triangular, no pleural tenting -> 1')
            : res('2', 'Juxtapleural nodule < 10 mm mean diameter at baseline or new, solid, smooth margins, oval/lentiform/triangular -> 2');
        } else {
          r = classifySolid(version, n);
          r.notes.push('Juxtapleural criteria not met (or >= 10 mm / growing in v2022): classified as a solid nodule.');
        }
        break;

      case 'solid': r = classifySolid(version, n); break;

      case 'partSolid':
        req(isNum(s), 'Part-solid: total mean diameter required');
        if (st === 'baseline') {
          if (s < 6) r = res('2', 'Part-solid < 6 mm total mean diameter at baseline');
          else {
            req(isNum(sc), 'Part-solid >= 6 mm: solid component size required');
            if (sc < 6) r = res('3', 'Part-solid >= 6 mm total with solid component < 6 mm at baseline');
            else if (sc < 8) r = res('4A', 'Part-solid >= 6 mm total with solid component >= 6 to < 8 mm at baseline');
            else r = res('4B', 'Part-solid with solid component >= 8 mm at baseline');
          }
        } else if (st === 'new' || st === 'growing') {
          if (st === 'new' && s < 6) r = res('3', 'New part-solid < 6 mm total mean diameter');
          else {
            req(isNum(sc), 'Solid component size required');
            r = sc < 4 ? res('4A', 'New or growing < 4 mm solid component')
              : res('4B', 'New or growing >= 4 mm solid component');
          }
        } else if (st === 'slowGrowing') {
          if (!v26 || (isNum(sc) && sc >= 4)) r = res('4B', 'Slow-growing part-solid nodule with growth over multiple screening exams (Note 8)' + (v26 ? ' (solid component >= 4 mm)' : ''));
          else r = res('3', 'Slow growth with solid component < 4 mm is not defined in v2026; classified by baseline size criteria', { review: true });
        } else { // stable / decreased
          if (v26 && s < 6) r = res('2', 'Part-solid < 6 mm total mean diameter, stable');
          else r = stepped(version, n, 'Part-solid nodule');
        }
        break;

      case 'ggn':
        req(isNum(s), 'GGN size required');
        if (v26) {
          if (s < 6 && (st === 'baseline' || st === 'new' || st === 'stable' || st === 'decreased')) r = res('1', 'Ground-glass nodule < 6 mm at baseline or new (stable small GGN remains 1)');
          else if (s < 30) r = res('2', 'Ground-glass nodule >= 6 to < 30 mm at baseline, new, decreased, stable, slow-growing, or growing'
            + (s < 6 ? ' (growing GGN < 6 mm: classified as 2)' : ''), s < 6 ? { review: true } : null);
          else if (st === 'stable' || st === 'slowGrowing' || st === 'decreased') r = res('2', 'Ground-glass nodule >= 30 mm stable or slow-growing (Note 8)');
          else if (st === 'growing') r = res('4B', 'Ground-glass nodule >= 30 mm, growing');
          else r = res('3', 'Ground-glass nodule >= 30 mm at baseline or new');
        } else {
          if (s < 30) r = res('2', 'Non-solid nodule (GGN) < 30 mm at baseline, new, or growing (or stable)');
          else if (st === 'stable' || st === 'slowGrowing' || st === 'decreased') r = res('2', 'GGN >= 30 mm stable or slowly growing (Note 7)');
          else if (st === 'growing') {
            r = res('3*', 'GGN >= 30 mm and growing: not explicitly covered by v2022. Classified 3 by the size-threshold rule (Note 5).', { review: true });
            r.notes.push('* Asterisk: Lung-RADS v2022 does not list a growing GGN >= 30 mm. Category 3 is the agreed interpretation (Note 5 size thresholds); v2026 classifies this as 4B. Consider clinical review.');
          } else r = res('3', 'GGN >= 30 mm at baseline or new');
        }
        break;

      case 'airway':
        if (n.airwayLevel === 'segmental') {
          if (n.persistsAt3Months || (!v26 && (st === 'stable' || st === 'growing')))
            r = res('4B', v26 ? 'Segmental or more proximal airway nodule that persists at 3-month follow-up CT -> 4B (referral for further clinical evaluation, typically bronchoscopy)'
              : 'Airway nodule, segmental or more proximal, stable or growing -> 4B (referral for further clinical evaluation)');
          else r = res('4A', 'Airway nodule, segmental or more proximal, at baseline' + (v26 ? ' or new' : ''));
        } else {
          if (v26 && st === 'growing') r = res('4B', 'Growing subsegmental airway nodule -> 4B');
          else r = res('2', 'Airway nodule, subsegmental, at baseline, new, or stable' + (!v26 && st === 'growing' ? ' (growing subsegmental not specified in v2022)' : ''), (!v26 && st === 'growing') ? { review: true } : null);
        }
        break;

      case 'cyst':
        r = classifyCyst(version, n.cystFinding); break;

      default: throw new Error('Unknown finding kind: ' + n.kind);
    }
    return finish(version, r, n);
  }

  function stepped(version, n, label) {
    var sd = stepDown(version, n.priorCategory, label);
    if (sd) { var o = { category: sd.cat, rule: sd.rule, notes: [] }; if (sd.review) o.review = true; return o; }
    return { category: '2', rule: label + ' stable or decreased; prior category not given, assumed 2. Enter the prior category for stepped management.', notes: [], review: true };
  }

  function classifySolid(version, n) {
    var v26 = version === '2026';
    var s = n.sizeMm, st = n.status || 'baseline';
    req(isNum(s), 'Solid nodule: mean diameter required');
    var R = function (c, t, x) { var o = { category: c, rule: t, notes: [] }; if (x) for (var k in x) o[k] = x[k]; return o; };
    if (n.infectionSuspected) {
      if (n.priorWasCategory0) return R('2', 'Lung-RADS 0 must not be assigned on consecutive exams; reassigned on current findings. ' + (v26 ? 'If chronic infection suspected: 2 with referral for clinical evaluation.' : ''), { review: true });
      if (!v26) return R('0', 'Findings suggestive of an inflammatory or infectious process (Note 10): 1-3 month LDCT');
      if (s >= 8) return R('0', 'Solid nodule >= 8 mm with high suspicion of an infectious or inflammatory etiology (Note 12): 1-3 month LDCT');
    }
    if (v26 && n.afterCategory0 && st === 'new') return R('2', 'New solid nodule (any size) at 1-3 month follow-up CT from prior Lung-RADS 0 (Note 12)');
    switch (st) {
      case 'baseline':
        if (s < 6) return R('2', 'Solid nodule < 6 mm at baseline');
        if (s < 8) return R('3', 'Solid nodule >= 6 to < 8 mm at baseline');
        if (s < 15) return R('4A', 'Solid nodule >= 8 to < 15 mm at baseline');
        return R('4B', 'Solid nodule >= 15 mm at baseline');
      case 'new':
        if (s < 4) return R('2', 'New solid nodule < 4 mm');
        if (s < 6) return R('3', 'New solid nodule 4 to < 6 mm');
        if (s < 8) return R('4A', 'New solid nodule 6 to < 8 mm');
        return R('4B', 'New solid nodule >= 8 mm');
      case 'growing':
        return s < 8 ? R('4A', 'Growing solid nodule < 8 mm') : R('4B', 'Growing solid nodule >= 8 mm');
      case 'slowGrowing':
        if (v26 && s < 8) return R('2', 'Slow-growing solid nodule < 8 mm (Note 8): may be classified as 2; reclassify 4B once >= 8 mm');
        return R('4B', 'Slow-growing solid nodule demonstrating growth over multiple screening exams (Note 8)' + (v26 ? ', >= 8 mm' : ''));
      default: // stable / decreased
        if (v26 && s < 6 && !n.priorCategory) return R('2', 'Solid nodule < 6 mm, stable');
        return stepped(version, n, 'Solid nodule');
    }
  }

  function classifyCyst(version, f) {
    var R = function (c, t) { return { category: c, rule: 'Atypical pulmonary cyst: ' + t, notes: [] }; };
    var M22 = {
      growingCysticComponent: ['3', 'growing cystic component (mean diameter) of a thick-walled cyst'],
      thickWalled: ['4A', 'thick-walled cyst'],
      multilocularNoSolid: ['4A', 'multilocular cyst at baseline'],
      multilocularSolid: ['4A', 'multilocular cyst at baseline (v2022 does not split by solid component)'],
      becameMultilocular: ['4A', 'thin- or thick-walled cyst that becomes multilocular'],
      growingWall: ['4B', 'thick-walled cyst with growing wall thickness/nodularity'],
      growingMultilocular: ['4B', 'growing multilocular cyst (mean diameter)'],
      multilocularNewGrowingGG: ['4B', 'multilocular cyst with new/increased opacity (ground glass)'],
      multilocularNewSolid: ['4B', 'multilocular cyst with increased loculation or new/increased opacity (nodular or consolidation)'],
      increasedLoculation: ['4B', 'multilocular cyst with increased loculation']
    };
    var M26 = {
      growingCysticComponent: ['3', 'growing cystic component (mean diameter) of a thick-walled cyst'],
      multilocularNoSolid: ['3', 'multilocular cyst without a solid component at baseline'],
      becameMultilocular: ['3', 'thin- or thick-walled cyst that becomes multilocular'],
      thickWalled: ['4A', 'thick-walled cyst'],
      multilocularNewGrowingGG: ['4A', 'multilocular cyst with a new or growing ground-glass component'],
      growingMultilocular: ['4A', 'growing multilocular cyst (mean diameter)'],
      growingWall: ['4B', 'thick-walled cyst with growing wall thickness or nodularity'],
      multilocularSolid: ['4B', 'multilocular cyst with a solid component of any size at baseline'],
      multilocularNewSolid: ['4B', 'multilocular cyst with a new or enlarging solid component'],
      increasedLoculation: ['3', 'cyst that becomes (more) multilocular']
    };
    var m = (version === '2026' ? M26 : M22)[f];
    req(m, 'Unknown cyst finding: ' + f);
    return R(m[0], m[1]);
  }

  function finish(version, r, n) {
    var base = r.category.replace('*', '');
    if (n.suspiciousFeatures && (base === '3' || base === '4A' || base === '4B')) {
      r.notes.push('Upgraded from ' + r.category + ': category 3 or 4 finding with additional features increasing suspicion for lung cancer (spiculation, lymphadenopathy, metastatic disease, GGN doubling in 1 year) (Note 14).');
      r.category = '4X';
    } else if (n.suspiciousFeatures) {
      r.notes.push('4X applies only to category 3 or 4 findings.');
    }
    r.management = LR_MGMT[version][r.category.replace('*', '')];
    r.version = 'Lung-RADS v' + version;
    return r;
  }

  /**
   * Exam-level Lung-RADS: exam = {findings: [...], priorPending, notEvaluable, sModifier}
   * Category is driven by the most suspicious finding (Note 1).
   */
  function lungRadsExam(version, exam) {
    var findings = (exam.findings && exam.findings.length) ? exam.findings : [{ kind: 'none' }];
    var results = findings.map(function (f) { return lungRadsFinding(version, f); });
    var worst = results[0];
    results.forEach(function (r) {
      var a = catRank(r.category.replace('*', '')), b = catRank(worst.category.replace('*', ''));
      if (a > b) worst = r;
    });
    var category = worst.category, rule = worst.rule;
    var notes = [];
    if (exam.priorPending || exam.notEvaluable) {
      category = '0';
      rule = exam.priorPending ? 'Prior chest CT being located for comparison (temporary category 0)' : 'Part or all of lungs cannot be evaluated';
      notes.push('Category 0 overrides until resolved; the finding-based category would be ' + worst.category + '.');
    } else if (results.some(function (r) { return r.category === '0'; }) && catRank(worst.category.replace('*', '')) < catRank('4B')) {
      var z = results.filter(function (r) { return r.category === '0'; })[0];
      category = '0'; rule = z.rule;
    }
    var display = category + (exam.sModifier && category !== '4X' ? 'S' : (exam.sModifier ? ' (S)' : ''));
    return { version: 'Lung-RADS v' + version, category: category, display: display, rule: rule,
      management: LR_MGMT[version][category.replace('*', '')], findings: results, notes: notes,
      review: results.some(function (r) { return r.review; }) };
  }

  /* ------------------------------------------------------------------ */
  /* NLCSP (Australia) Nodule Management Protocol                         */
  /* ------------------------------------------------------------------ */

  var NLCSP_LABEL = { '0': 'Incomplete', '1': 'Very low risk', '2': 'Low risk', '3': 'Low to moderate risk',
    '4': 'Moderate risk', '5': 'High risk', '6': 'Very high risk' };
  var NLCSP_MGMT = {
    '0': '1-, 2-, or 3-month LDCT (radiologist stipulates interval)',
    '1': '24-month LDCT',
    '2': '12-month LDCT (low-risk participants need two 12-month scans before extending to 24 months)',
    '3': '6-month LDCT',
    '4': '3-month LDCT',
    '5': 'Refer to Respiratory Physician linked to a lung cancer multidisciplinary team',
    '6': 'Refer to Respiratory Physician linked to a lung cancer multidisciplinary team'
  };

  function pancanBand(p) {
    var pct = p * 100;
    if (pct < 1.5) return { cat: '1', band: 'PanCan < 1.5%' };
    if (pct < 6) return { cat: '2', band: 'PanCan 1.5% to < 6%' };
    if (pct < 10) return { cat: '3', band: 'PanCan 6% to < 10%' };
    if (pct < 30) return { cat: '4', band: 'PanCan 10% to < 30%' };
    return { cat: '5', band: 'PanCan >= 30%' };
  }

  /**
   * n: {round: 'baseline'|'followup', kind: 'none'|'benign'|'solid'|'partSolid'|'ggn'|'juxtapleural'|'airway'|'cyst'|'infection',
   *     brock: {...brock full inputs} (baseline nodules), status (follow-up), sizeMm, solidMm, priorCategory,
   *     stableMonths, juxtaCriteriaMet, airwayLevel, typicalSecretions, persistsAt3Months,
   *     cystFinding: 'thickWalled'|'multilocular'|'growingCysticComponent'|'becameMultilocular'|'newCyst'|'growingWall'|'growingMultilocular'|'increasedLoculation',
   *     suspiciousFeatures (cat 6), preScreeningStableMonths (Note 7 / Note 16)}
   */
  function nlcspFinding(n) {
    var R = function (c, t, x) { var o = { category: c, rule: t, notes: [] }; if (x) for (var k in x) o[k] = x[k]; return o; };
    var r, st = n.status, s = n.sizeMm, sc = n.solidMm;
    if (n.suspiciousFeatures) r = R('6', 'Further features or imaging findings that increase suspicion for lung cancer');
    else if (n.kind === 'infection') r = R('0', 'Findings suggestive of an inflammatory or infectious process (Note 8)');
    else if (n.kind === 'none') r = R('1', 'No lung nodules');
    else if (n.kind === 'benign') r = R('1', 'Nodule with benign features (calcification pattern or fat)');
    else if (isNum(n.preScreeningStableMonths)) r = stabilityRule(n.preScreeningStableMonths, n.priorCategory);
    else if (n.round === 'baseline') r = nlcspBaseline(n);
    else r = nlcspFollowUp(n);
    r.label = NLCSP_LABEL[r.category];
    r.management = NLCSP_MGMT[r.category];
    r.protocol = 'NLCSP Nodule Management Protocol';
    return r;

    function nlcspBaseline(n) {
      if (n.kind === 'juxtapleural' && n.juxtaCriteriaMet && isNum(s) && s < 10)
        return R('1', 'Juxtapleural nodule < 10 mm (< 524 mm3), solid, smooth, oval/lentiform/triangular (Note 9)');
      if (n.kind === 'airway') {
        if (n.airwayLevel === 'segmental') return R('4', 'Airway nodule, segmental or more proximal (Note 10)');
        if (n.typicalSecretions) return R('1', 'Typical subsegmental retained secretions (Note 10)');
        return R('2', 'Airway nodule, subsegmental');
      }
      if (n.kind === 'cyst') {
        if (n.cystFinding === 'thickWalled' || n.cystFinding === 'multilocular') return R('4', 'Atypical pulmonary cyst: thick-walled or multilocular');
        throw new Error('NLCSP baseline cyst must be thickWalled or multilocular');
      }
      req(n.brock, 'NLCSP baseline nodule: Brock (PanCan) inputs are required');
      var b = brock(n.brock, 'full');
      var band = pancanBand(b.probability);
      var o = R(band.cat, 'Baseline nodule with ' + band.band + ' (PanCan ' + (b.probability * 100).toFixed(1) + '%)', { brock: b });
      if (n.kind === 'juxtapleural') o.notes.push('Juxtapleural criteria not met: risk calculated with PanCan.');
      return o;
    }

    function nlcspFollowUp(n) {
      switch (n.kind) {
        case 'juxtapleural':
          if (n.juxtaCriteriaMet && isNum(s) && s < 10 && st === 'new') return R('2', 'New juxtapleural nodule < 10 mm meeting criteria (Note 9)');
          return solidFU();
        case 'airway':
          if (n.airwayLevel === 'segmental') return n.persistsAt3Months || st === 'stable' || st === 'growing'
            ? R('5', 'Airway nodule, segmental or more proximal, stable or growing / persists at 3-month LDCT')
            : R('4', 'Airway nodule, segmental or more proximal, new');
          if (st === 'growing') return solidFU('Growing subsegmental airway nodule, categorised as a solid nodule (Note 10): ');
          return n.typicalSecretions ? R('1', 'Typical subsegmental retained secretions') : R('2', 'Airway nodule, subsegmental, new');
        case 'cyst':
          var c = { growingCysticComponent: ['3', 'growing cystic component of a unilocular thick-walled cyst'],
            becameMultilocular: ['4', 'newly multilocular cyst that was previously unilocular'],
            newCyst: ['4', 'new atypical pulmonary cyst of any morphology'],
            growingWall: ['5', 'thick-walled cyst with growing wall thickness/nodularity'],
            growingMultilocular: ['5', 'growing multilocular cyst'],
            increasedLoculation: ['5', 'multilocular cyst with increased loculation or new/increased opacity'] }[n.cystFinding];
          req(c, 'Unknown NLCSP cyst follow-up finding');
          return R(c[0], 'Atypical pulmonary cyst: ' + c[1]);
        case 'partSolid':
          if (st === 'new' && s < 6) return R('3', 'New part-solid nodule < 6 mm total mean diameter (< 113 mm3)');
          if (st === 'new' || st === 'growing') {
            req(isNum(sc), 'Solid component size required');
            return sc < 4 ? R('4', 'New or growing part-solid nodule with < 4 mm (< 34 mm3) solid component')
              : R('5', 'New or growing part-solid nodule with >= 4 mm (>= 34 mm3) solid component');
          }
          if (st === 'slowGrowing') return R('5', 'Slowly growing part-solid nodule');
          return stableFU();
        case 'ggn':
          if (st === 'new' || st === 'growing') return s < 30 ? R('2', 'Non-solid nodule < 30 mm, new or growing') : R('3', 'Non-solid nodule >= 30 mm, new or growing');
          if (st === 'slowGrowing') return s >= 30 ? R('2', 'Non-solid nodule >= 30 mm, slowly growing') : R('2', 'Non-solid nodule < 30 mm, slowly growing (treated as growing < 30 mm)', { review: true });
          return stableFU();
        case 'solid': return solidFU();
        default: throw new Error('Unknown NLCSP finding kind: ' + n.kind);
      }
    }

    function solidFU(prefix) {
      prefix = prefix || '';
      req(isNum(s), 'Solid nodule size required');
      if (st === 'new') {
        if (s < 4) return R('1', prefix + 'New solid nodule < 4 mm (< 34 mm3)');
        if (s < 6) return R('3', prefix + 'New solid nodule 4 to < 6 mm (34 to < 113 mm3)');
        if (s < 8) return R('4', prefix + 'New solid nodule 6 to < 8 mm (113 to < 268 mm3)');
        return R('5', prefix + 'New solid nodule >= 8 mm (>= 268 mm3)');
      }
      if (st === 'growing') return s < 8 ? R('4', prefix + 'Growing solid nodule < 8 mm (< 268 mm3)') : R('5', prefix + 'Growing solid nodule >= 8 mm (>= 268 mm3)');
      if (st === 'slowGrowing') return R('5', prefix + 'Slowly growing solid nodule');
      return stableFU();
    }

    function stableFU() {
      var p = n.priorCategory;
      if (p === '1') return R('1', 'Previous category 1 lesion, stable or decreased');
      if (p === '2') return isNum(n.stableMonths) && n.stableMonths >= 24
        ? R('1', 'Previous category 2 lesion stable or decreased over 24 months or more')
        : R('2', 'Previous category 2 lesion stable or decreased over less than 24 months');
      if (p === '3') return R('2', 'Previous category 3 lesion stable or decreased at 6-month follow-up LDCT');
      if (p === '4') return R('3', 'Previous category 4 lesion stable or decreased at 3-month follow-up LDCT');
      if (p === '5' || p === '6') return R(p, 'Previous category ' + p + ': management by respiratory physician / MDT, who determine return to screening (Note 12). If proven benign, resume screening at 24-month LDCT (Note 14).', { review: true });
      return R('2', 'Stable or decreased; prior category not given (assumed 2). Enter the prior category.', { review: true });
    }
  }

  // NLCSP Note 7 (comparison with pre-NLCSP CT) and Note 16 (delayed scans), for stable nodules.
  function stabilityRule(months, prior) {
    var R = function (c, t, x) { var o = { category: c, rule: t, notes: [] }; if (x) for (var k in x) o[k] = x[k]; return o; };
    if (months > 24) return R('1', 'Nodule stable for more than 24 months (Note 7/16)');
    if (months >= 9) return R('2', 'Nodule stable for 9 to 24 months (Note 7/16)');
    switch (prior) {
      case '1': return R('1', 'Stable < 9 months, previous category 1');
      case '2': return R('2', 'Stable < 9 months, previous category 2');
      case '3': return months >= 6 ? R('2', 'Stable 6 to < 9 months, previous category 3') : R('3', 'Stable < 6 months, previous category 3');
      case '4': return months >= 3 ? R('3', 'Stable 3 to < 9 months, previous category 4') : R('4', 'Stable < 3 months, previous category 4');
      case '5': case '6': return R(prior, 'Previous category ' + prior + ': consider referral unless stability is strongly radiologically reassuring', { review: true });
      default: throw new Error('Stable < 9 months: previous category (from PanCan on the earlier CT) is required');
    }
  }

  function nlcspExam(exam) {
    var findings = (exam.findings && exam.findings.length) ? exam.findings : [{ kind: 'none', round: exam.round }];
    var results = findings.map(function (f) { if (!f.round) f.round = exam.round; return nlcspFinding(f); });
    var worst = results[0];
    results.forEach(function (r) {
      var rank = function (c) { return c === '0' ? 0.5 : +c; };
      if (rank(r.category) > rank(worst.category)) worst = r;
    });
    var cat = worst.category;
    if (cat !== '5' && cat !== '6' && results.some(function (r) { return r.category === '0'; })) cat = '0';
    return { protocol: 'NLCSP Nodule Management Protocol', category: cat, label: NLCSP_LABEL[cat],
      display: cat + (exam.additionalFindings ? 'A' : ''), management: NLCSP_MGMT[cat],
      rule: cat === worst.category ? worst.rule : 'Category 0 (suspected infection/inflammation) takes precedence for short-interval follow-up',
      findings: results, review: results.some(function (r) { return r.review; }) };
  }

  return {
    VERSION: VERSION,
    util: { roundHalfUp: roundHalfUp, round1: round1, logistic: logistic },
    risk: { brock: brock, mayo: mayo, va: va, herder: herder, BROCK_COEFFICIENTS: BROCK },
    measure: { meanDiameter: meanDiameter, lungRadsGrowth: lungRadsGrowth,
      nlcspGrowthDiameter: nlcspGrowthDiameter, nlcspGrowthVolume: nlcspGrowthVolume },
    route: route,
    fleischner: fleischner,
    lungRads: { finding: lungRadsFinding, exam: lungRadsExam },
    nlcsp: { finding: nlcspFinding, exam: nlcspExam, pancanBand: pancanBand }
  };
});
