/* Table-driven tests for the flat-pattern engine.
   Run from the repo root:  node --test
   No test framework is installed and none is needed — node:test ships with Node. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../assets/bend.js");

/* ================================================================== *
 * helpers
 * ================================================================== */

const RAD = Math.PI / 180;

function near(actual, expected, tol, label) {
  const t = tol === undefined ? 1e-9 : tol;
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= t,
    (label || "value") + ": expected " + expected + " +/- " + t + ", got " + actual
  );
}

/* Walk every number in a result and fail on NaN / Infinity / -Infinity.
   The page must never show either, so this runs over whole results. */
function assertNoNaN(value, path) {
  path = path || "result";
  if (typeof value === "number") {
    assert.ok(!Number.isNaN(value), path + " is NaN");
    assert.ok(Number.isFinite(value), path + " is not finite: " + String(value));
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoNaN(v, path + "[" + i + "]"));
    return;
  }
  if (value && typeof value === "object") {
    Object.keys(value).forEach((k) => assertNoNaN(value[k], path + "." + k));
  }
}

const codes = (list) => list.map((e) => e.code);
const has = (list, code) => codes(list).indexOf(code) !== -1;

/* Build a part. Legs and bends are given; everything else has a plain
   default so each test states only what it is about. */
function part(over) {
  return Object.assign(
    {
      unit: "mm",
      thickness: 2,
      material: "mild_steel",
      kMode: "manual",
      kManual: 0.44,
      dimensioning: "outside",
      legs: [50, 30],
      bends: [{ angle: 90, radius: 2, direction: "up" }]
    },
    over || {}
  );
}

/* Convert a part dimensioned one way into the same physical part dimensioned
   the other way, using the engine's own leg conversion. This is what makes
   the two-route identity a real test and not a tautology: the legs change. */
function flip(p) {
  const r = E.compute(p);
  assert.equal(r.errors.length, 0, "flip() needs a part that develops: " + JSON.stringify(codes(r.errors)));
  const to = p.dimensioning === "outside" ? "tangent" : "outside";
  const legs = to === "tangent" ? r.legsTangent : r.legsOutside;
  legs.forEach((l, i) => assert.ok(Number.isFinite(l), "flip(): leg " + i + " did not convert"));
  return Object.assign({}, p, { dimensioning: to, legs: legs.slice() });
}

/* ================================================================== *
 * 1. THE FOUR FORMULAS, AGAINST HAND ARITHMETIC
 * ================================================================== */

test("bend allowance is the neutral-axis arc: BA = angle(rad) x (R + K x T)", () => {
  const cases = [
    { label: "90 deg, R2 T2 K0.44", a: 90, R: 2, T: 2, K: 0.44, want: (90 * RAD) * (2 + 0.44 * 2) },
    { label: "45 deg, R3 T1.5 K0.42", a: 45, R: 3, T: 1.5, K: 0.42, want: (45 * RAD) * (3 + 0.42 * 1.5) },
    { label: "135 deg, R4 T3 K0.45", a: 135, R: 4, T: 3, K: 0.45, want: (135 * RAD) * (4 + 0.45 * 3) },
    { label: "180 deg hem, R0.5 T1 K0.44", a: 180, R: 0.5, T: 1, K: 0.44, want: Math.PI * (0.5 + 0.44) },
    { label: "0 deg is not a bend", a: 0, R: 2, T: 2, K: 0.44, want: 0 },
    { label: "zero inside radius still develops", a: 90, R: 0, T: 2, K: 0.44, want: (90 * RAD) * (0.44 * 2) }
  ];
  for (const c of cases) {
    near(E.bendAllowance(c.a, c.R, c.K, c.T), c.want, 1e-12, c.label);
  }
  /* The hand figure most shops know: 90 deg, R = T = 2 mm, K = 0.44. */
  near(E.bendAllowance(90, 2, 0.44, 2), 4.52389342, 1e-8, "the familiar 90-degree case");
});

test("outside setback is tan(angle/2) x (R + T), and is infinite only at a hem", () => {
  const cases = [
    { label: "90 deg: setback is simply R + T", a: 90, R: 2, T: 2, want: 4 },
    { label: "60 deg", a: 60, R: 3, T: 1.5, want: Math.tan(30 * RAD) * 4.5 },
    { label: "135 deg", a: 135, R: 4, T: 3, want: Math.tan(67.5 * RAD) * 7 },
    { label: "0 deg", a: 0, R: 2, T: 2, want: 0 },
    { label: "R = 0 at 90 deg leaves T", a: 90, R: 0, T: 2, want: 2 }
  ];
  for (const c of cases) near(E.outsideSetback(c.a, c.R, c.T), c.want, 1e-9, c.label);

  assert.equal(E.outsideSetback(180, 0.5, 1), Infinity, "a hem has no outside mould-line intersection");
  assert.equal(E.bendDeduction(180, 0.5, 0.44, 1), Infinity, "so its deduction is infinite too");
  /* Math.tan(pi/2) returns 1.6e16, not Infinity. The engine must not pass
     that number off as a setback. */
  assert.ok(!Number.isFinite(E.outsideSetback(180, 0.5, 1)), "and not 1.6e16 dressed up as a number");
});

test("bend deduction is 2 x setback minus allowance", () => {
  const cases = [
    { a: 90, R: 2, T: 2, K: 0.44 },
    { a: 30, R: 1, T: 1, K: 0.41 },
    { a: 120, R: 5, T: 2.5, K: 0.46 },
    { a: 0, R: 2, T: 2, K: 0.44 },
    { a: 90, R: 0, T: 3, K: 0.33 }
  ];
  for (const c of cases) {
    const want = 2 * E.outsideSetback(c.a, c.R, c.T) - E.bendAllowance(c.a, c.R, c.K, c.T);
    near(E.bendDeduction(c.a, c.R, c.K, c.T), want, 1e-12, c.a + " deg");
  }
  near(E.bendDeduction(90, 2, 0.44, 2), 3.47610658, 1e-8, "the familiar 90-degree deduction");
  assert.equal(E.bendDeduction(0, 2, 0.44, 2), 0, "a 0-degree bend deducts nothing");
});

/* ================================================================== *
 * 2. THE IDENTITY — THE WHOLE CORRECTNESS GUARANTEE
 *    Flat = SUM(outside legs) - SUM(BD) = SUM(tangent legs) + SUM(BA)
 * ================================================================== */

const IDENTITY_PARTS = [
  {
    label: "single 90-degree L-bracket",
    p: part({ legs: [50, 30], bends: [{ angle: 90, radius: 2, direction: "up" }] })
  },
  {
    label: "U-channel, two 90-degree bends",
    p: part({
      thickness: 1.5, kManual: 0.42, legs: [25, 60, 25],
      bends: [{ angle: 90, radius: 1.5, direction: "up" }, { angle: 90, radius: 1.5, direction: "up" }]
    })
  },
  {
    label: "acute and obtuse bends mixed, different radii",
    p: part({
      thickness: 3, kManual: 0.45, legs: [80, 60, 70, 40],
      bends: [
        { angle: 45, radius: 3, direction: "up" },
        { angle: 135, radius: 6, direction: "down" },
        { angle: 30, radius: 4, direction: "up" }
      ]
    })
  },
  {
    label: "box blank, four bends, K from the table",
    p: part({
      kMode: "table", material: "stainless", thickness: 1.2, legs: [20, 120, 80, 120, 20],
      bends: [
        { angle: 90, radius: 1.2, direction: "up" },
        { angle: 90, radius: 1.2, direction: "up" },
        { angle: 90, radius: 1.2, direction: "up" },
        { angle: 90, radius: 1.2, direction: "up" }
      ]
    })
  },
  {
    label: "a 0-degree bend in the middle of a real part",
    p: part({
      legs: [40, 25, 35],
      bends: [{ angle: 90, radius: 2, direction: "up" }, { angle: 0, radius: 2, direction: "up" }]
    })
  },
  {
    label: "sharp bend, zero inside radius",
    p: part({ legs: [45, 45], bends: [{ angle: 90, radius: 0, direction: "up" }] })
  },
  {
    label: "flat strip, no bends at all",
    p: part({ legs: [200], bends: [] })
  },
  {
    label: "inch part",
    p: part({
      unit: "in", thickness: 0.0625, kManual: 0.44, legs: [2, 1.25],
      bends: [{ angle: 90, radius: 0.0625, direction: "up" }]
    })
  }
];

test("both routes agree inside one development", () => {
  for (const c of IDENTITY_PARTS) {
    const r = E.compute(c.p);
    assert.equal(r.errors.length, 0, c.label + ": unexpected errors " + JSON.stringify(codes(r.errors)));
    if (r.totals.bendCount === 0) {
      near(r.flat.value, 200, 1e-12, c.label + ": a flat strip is its own blank");
    }
    assert.ok(Number.isFinite(r.flat.outsideRoute), c.label + ": outside route produced no number");
    assert.ok(Number.isFinite(r.flat.tangentRoute), c.label + ": tangent route produced no number");
    assert.equal(r.flat.agree, true, c.label + ": routes disagree by " + r.routeGap);
    near(r.flat.outsideRoute, r.flat.tangentRoute, 1e-9, c.label + ": route gap");
  }
});

test("the same physical part dimensioned both ways gives the same blank", () => {
  for (const c of IDENTITY_PARTS) {
    const asGiven = E.compute(c.p);
    const flipped = E.compute(flip(c.p));

    assert.equal(flipped.errors.length, 0, c.label + " flipped: " + JSON.stringify(codes(flipped.errors)));
    near(flipped.flat.value, asGiven.flat.value, 1e-9,
      c.label + ": " + c.p.dimensioning + " route gave " + asGiven.flat.value +
      ", the converted " + flipped.dimensioning + " route gave " + flipped.flat.value);

    /* And the legs really did change, so this is not comparing a part with
       itself. (A part with no bends has nothing to convert.) */
    if (asGiven.totals.bendCount > 0) {
      const before = JSON.stringify(c.p.legs);
      const after = JSON.stringify(flip(c.p).legs);
      assert.notEqual(before, after, c.label + ": the leg dimensions should differ between conventions");
    }

    /* Flipping twice must return the original dimensions. */
    const back = E.compute(flip(flip(c.p)));
    near(back.flat.value, asGiven.flat.value, 1e-9, c.label + ": round trip");
    c.p.legs.forEach((l, i) => near(flip(flip(c.p)).legs[i], l, 1e-9, c.label + ": leg " + i + " round trip"));
  }
});

test("the identity holds term by term: SUM(outside) - SUM(tangent) = 2 x SUM(setbacks)", () => {
  for (const c of IDENTITY_PARTS) {
    const r = E.compute(c.p);
    if (r.totals.bendCount === 0) continue;
    near(
      r.totals.sumOutsideLegs - r.totals.sumTangentLegs,
      2 * r.totals.sumOSSB,
      1e-9,
      c.label + ": each bend sets back both of the legs it touches"
    );
    /* which is why BD = 2 x OSSB - BA makes the two routes the same sum. */
    near(r.totals.sumBD, 2 * r.totals.sumOSSB - r.totals.sumBA, 1e-9, c.label + ": SUM(BD)");
  }
});

test("hand-checked blanks", () => {
  /* 50 + 30 outside, one 90-degree bend, R = T = 2, K = 0.44.
     BA = 4.5238934, OSSB = 4, BD = 3.4761066, blank = 80 - 3.4761066. */
  const l = E.compute(part({}));
  near(l.bends[0].ba, 4.52389342, 1e-8, "BA");
  near(l.bends[0].ossb, 4, 1e-9, "OSSB");
  near(l.bends[0].bd, 3.47610658, 1e-8, "BD");
  near(l.flat.value, 76.52389342, 1e-8, "L-bracket blank");
  near(l.legsTangent[0], 46, 1e-9, "tangent leg 1");
  near(l.legsTangent[1], 26, 1e-9, "tangent leg 2");

  /* U-channel: 25 + 60 + 25 outside, two 90-degree bends, T = R = 1.5,
     K = 0.42. BA = 3.3457962, OSSB = 3, BD = 2.6542038 each. */
  const u = E.compute(part({
    thickness: 1.5, kManual: 0.42, legs: [25, 60, 25],
    bends: [{ angle: 90, radius: 1.5, direction: "up" }, { angle: 90, radius: 1.5, direction: "down" }]
  }));
  near(u.bends[0].ba, 3.34579618, 1e-8, "U BA");
  near(u.bends[0].bd, 2.65420382, 1e-8, "U BD");
  near(u.flat.value, 104.69159235, 1e-8, "U-channel blank");
  near(u.legsTangent[1], 54, 1e-9, "the middle leg loses a setback at each end");
});

test("bend direction changes the bend sheet, never the blank length", () => {
  const up = E.compute(part({
    legs: [40, 60, 40],
    bends: [{ angle: 90, radius: 2, direction: "up" }, { angle: 90, radius: 2, direction: "up" }]
  }));
  const mixed = E.compute(part({
    legs: [40, 60, 40],
    bends: [{ angle: 90, radius: 2, direction: "up" }, { angle: 90, radius: 2, direction: "down" }]
  }));
  near(mixed.flat.value, up.flat.value, 1e-12, "a Z and a U of the same dimensions cut the same blank");
  assert.equal(mixed.bends[1].directionLabel, "Down");
  assert.equal(up.bends[1].directionLabel, "Up");
});

/* ================================================================== *
 * 3. UNITS — mm and inch, exactly 25.4
 * ================================================================== */

test("the inch is exactly 25.4 mm and the conversion is lossless both ways", () => {
  assert.equal(E.MM_PER_INCH, 25.4);
  near(E.convertLength(1, "in", "mm"), 25.4, 0, "one inch");
  near(E.convertLength(25.4, "mm", "in"), 1, 0, "one inch back");
  near(E.convertLength(0.0625, "in", "mm"), 1.5875, 1e-12, "16 gauge-ish");
  assert.equal(E.convertLength(7, "mm", "mm"), 7, "same unit is a no-op");
});

test("the same part in mm and in inches gives the same blank", () => {
  const cases = [
    {
      label: "L-bracket",
      mm: part({ thickness: 2, legs: [50, 30], bends: [{ angle: 90, radius: 2, direction: "up" }] })
    },
    {
      label: "U-channel from the table K",
      mm: part({
        kMode: "table", material: "aluminium_soft", thickness: 1.6, legs: [25, 80, 25],
        bends: [{ angle: 90, radius: 1.6, direction: "up" }, { angle: 90, radius: 1.6, direction: "up" }]
      })
    },
    {
      label: "awkward angles and a tangent-dimensioned part",
      mm: part({
        dimensioning: "tangent", thickness: 3, kManual: 0.46, legs: [40, 35, 55],
        bends: [{ angle: 112.5, radius: 5, direction: "down" }, { angle: 22.5, radius: 2, direction: "up" }]
      })
    }
  ];

  for (const c of cases) {
    const inch = E.convertPart(c.mm, "in");
    assert.equal(inch.unit, "in");
    /* angles and K are dimensionless and must survive untouched */
    assert.equal(inch.bends[0].angle, c.mm.bends[0].angle, c.label + ": angle must not be scaled");
    assert.equal(inch.kManual, c.mm.kManual, c.label + ": K must not be scaled");

    const a = E.compute(c.mm);
    const b = E.compute(inch);
    assert.equal(a.errors.length, 0, c.label + " mm: " + JSON.stringify(codes(a.errors)));
    assert.equal(b.errors.length, 0, c.label + " inch: " + JSON.stringify(codes(b.errors)));

    const rel = Math.abs(b.flat.value * 25.4 - a.flat.value) / a.flat.value;
    assert.ok(rel < 1e-12,
      c.label + ": " + a.flat.value + " mm vs " + b.flat.value + " in (= " +
      (b.flat.value * 25.4) + " mm), relative gap " + rel);

    /* and every intermediate term scales the same way */
    a.bends.forEach((bend, i) => {
      near(b.bends[i].ba * 25.4, bend.ba, 1e-9, c.label + ": BA " + i);
      near(b.bends[i].bd * 25.4, bend.bd, 1e-9, c.label + ": BD " + i);
      assert.equal(b.bends[i].k, bend.k, c.label + ": K is dimensionless, bend " + i);
    });
    /* the back-gauge figures too */
    a.layout.forEach((row, i) => {
      near(b.layout[i].fromLeadEdge * 25.4, row.fromLeadEdge, 1e-9, c.label + ": bend line " + i);
    });
  }
});

test("inch parts round to ten-thousandths, mm parts to hundredths", () => {
  assert.equal(E.dpFor("in"), 4);
  assert.equal(E.dpFor("mm"), 2);
  assert.equal(E.round(76.523893, 2), 76.52);
  assert.equal(E.round(3.01234567, 4), 3.0123);
  assert.equal(E.round(-0.0001, 2), 0, "no negative zero reaches the page");
});

/* ================================================================== *
 * 4. K-FACTOR TABLE
 * ================================================================== */

test("every K-factor family is inside the physically possible range and labelled indicative", () => {
  assert.ok(E.K_TABLE.length >= 6, "a usable spread of material families");
  for (const fam of E.K_TABLE) {
    for (const band of ["sharp", "normal", "generous"]) {
      const k = fam[band];
      assert.ok(typeof k === "number" && Number.isFinite(k), fam.id + "." + band + " is a number");
      assert.ok(k > E.K_PLAUSIBLE_MIN - 0.01 && k <= E.K_PLAUSIBLE_MAX,
        fam.id + "." + band + " = " + k + " is outside the credible window");
    }
    /* The neutral axis moves outwards as the radius gets generous. */
    assert.ok(fam.sharp < fam.normal, fam.id + ": a tighter radius pulls K down");
    assert.ok(fam.normal < fam.generous, fam.id + ": a generous radius pushes K toward 0.5");
    assert.ok(fam.generous <= 0.5, fam.id + ": K cannot pass mid-thickness");
    assert.ok(fam.minRadiusT > 0, fam.id + ": carries a minimum-radius rule of thumb");
    assert.ok(fam.label.length > 3 && fam.note.length > 20, fam.id + ": is explained in words");
  }
  assert.match(E.K_SOURCE_NOTE, /[Ii]ndicative/, "the table says of itself that it is indicative");
  assert.match(E.K_SOURCE_NOTE, /test bend/, "and points at a test bend");
});

test("K comes from the R/T band, not from the radius or the thickness alone", () => {
  const cases = [
    { label: "R/T = 0.5 is tight", R: 1, T: 2, band: "sharp" },
    { label: "R/T = 1 is ordinary", R: 2, T: 2, band: "normal" },
    { label: "R/T = 1.9 is still ordinary", R: 3.8, T: 2, band: "normal" },
    { label: "R/T = 2 is generous", R: 4, T: 2, band: "generous" },
    { label: "R/T = 10 is generous", R: 20, T: 2, band: "generous" },
    { label: "R = 0 is as tight as it gets", R: 0, T: 2, band: "sharp" }
  ];
  for (const c of cases) {
    assert.equal(E.rtBand(c.R, c.T), c.band, c.label);
    const got = E.kFromTable("mild_steel", c.R, c.T);
    assert.equal(got.value, E.K_TABLE_BY_ID.mild_steel[c.band], c.label + ": value");
    assert.equal(got.indicative, true, c.label + ": flagged indicative");
    assert.ok(got.materialLabel.length > 0 && got.bandLabel.length > 0, c.label + ": says where it came from");
  }

  /* The same 2 mm radius is a different band in different thicknesses —
     which is the whole point of using the ratio. */
  assert.equal(E.rtBand(2, 4), "sharp", "2 mm radius in 4 mm plate is a tight bend");
  assert.equal(E.rtBand(2, 0.8), "generous", "the same radius in 0.8 mm sheet is generous");
  assert.notEqual(E.kFromTable("mild_steel", 2, 4).value, E.kFromTable("mild_steel", 2, 0.8).value);
});

test("the R/T ratio never divides by zero", () => {
  assert.equal(E.rtRatio(2, 0), null, "no thickness, no ratio — and no division");
  assert.equal(E.rtRatio(2, -1), null);
  assert.equal(E.rtBand(2, 0), "normal", "falls back rather than throwing");
  assert.ok(Number.isFinite(E.kFromTable("mild_steel", 2, 0).value));
  assert.equal(E.rtRatio(0, 2), 0, "a zero radius is a real zero ratio, not an error");
});

test("an unknown material falls back to mild steel instead of producing NaN", () => {
  const got = E.kFromTable("unobtanium", 2, 2);
  assert.equal(got.materialId, "mild_steel");
  assert.ok(Number.isFinite(got.value));
  const r = E.compute(part({ kMode: "table", material: "unobtanium" }));
  assert.equal(r.material, "mild_steel");
  assert.ok(Number.isFinite(r.flat.value));
});

test("a user K overrides the table, per part and per bend", () => {
  const tableRun = E.compute(part({ kMode: "table" }));
  const manualRun = E.compute(part({ kMode: "manual", kManual: 0.33 }));
  assert.equal(tableRun.k.indicative, true);
  assert.equal(manualRun.k.indicative, false);
  assert.equal(manualRun.bends[0].k, 0.33);
  assert.equal(manualRun.bends[0].kIndicative, false);
  assert.notEqual(manualRun.flat.value, tableRun.flat.value, "a different K must move the blank");

  /* A per-bend override beats both, so one odd bend on a different die can be
     dialled in on its own. */
  const perBend = E.compute(part({
    kMode: "manual", kManual: 0.44, legs: [40, 60, 40],
    bends: [
      { angle: 90, radius: 2, direction: "up" },
      { angle: 90, radius: 2, direction: "up", kOverride: 0.38 }
    ]
  }));
  assert.equal(perBend.bends[0].k, 0.44);
  assert.equal(perBend.bends[1].k, 0.38);
  assert.equal(perBend.bends[1].kSource, "bend override");
  assert.equal(perBend.flat.agree, true, "mixed K per bend still satisfies the identity");
});

test("a higher K always makes a bigger blank, and by a predictable amount", () => {
  const p = part({ legs: [60, 40], bends: [{ angle: 90, radius: 2, direction: "up" }] });
  let last = -Infinity;
  for (const k of [0.3, 0.35, 0.4, 0.45, 0.5]) {
    const r = E.compute(Object.assign({}, p, { kManual: k }));
    assert.ok(r.flat.value > last, "K = " + k + " must give a longer blank than the step below");
    last = r.flat.value;
  }
  /* The slope is exactly T x SUM(angles in radians). */
  const a = E.compute(Object.assign({}, p, { kManual: 0.40 }));
  const b = E.compute(Object.assign({}, p, { kManual: 0.45 }));
  near(b.flat.value - a.flat.value, 0.05 * 2 * (90 * RAD), 1e-9, "blank per 0.05 of K");
});

/* ================================================================== *
 * 5. GUARDS — every one of them reports instead of guessing
 * ================================================================== */

const GUARDS = [
  {
    label: "90-degree bend, the ordinary case, no complaints",
    p: part({}),
    expectOk: true, errors: [], warnings: []
  },
  {
    label: "non-90-degree bend develops normally",
    p: part({ legs: [90, 70], bends: [{ angle: 135, radius: 4, direction: "up" }], thickness: 3, kManual: 0.45 }),
    expectOk: true, errors: []
  },
  {
    label: "a 0-degree bend deducts nothing and says so",
    p: part({ legs: [50, 30], bends: [{ angle: 0, radius: 2, direction: "up" }] }),
    expectOk: true, errors: [], notes: ["ZERO_BEND"],
    check(r) {
      near(r.flat.value, 80, 1e-12, "the blank is just the two legs");
      assert.equal(r.bends[0].bd, 0);
      assert.equal(r.bends[0].ba, 0);
      assert.equal(r.bends[0].ossb, 0);
      assert.equal(r.bends[0].isFlat, true);
    }
  },
  {
    label: "a 180-degree hem cannot be dimensioned to the outside",
    p: part({ legs: [20, 8], thickness: 1, bends: [{ angle: 180, radius: 0.5, direction: "up" }] }),
    expectOk: false, errors: ["HEM_NEEDS_TANGENT"], warnings: ["HEM_MODEL_LIMIT"],
    check(r) {
      assert.equal(r.flat.value, null, "no blank is invented for an impossible dimension");
      assert.equal(r.bends[0].ossb, null, "the setback is reported as unavailable, not as 1.6e16");
      assert.equal(r.bends[0].bd, null);
      assert.ok(Number.isFinite(r.bends[0].ba), "but the allowance is perfectly finite");
    }
  },
  {
    label: "the same hem dimensioned to the tangent develops fine",
    p: part({ dimensioning: "tangent", legs: [20, 8], thickness: 1, bends: [{ angle: 180, radius: 0.5, direction: "up" }] }),
    expectOk: true, errors: [], warnings: ["HEM_MODEL_LIMIT"],
    check(r) {
      near(r.flat.value, 28 + Math.PI * (0.5 + 0.44), 1e-9, "legs plus the hem allowance");
      assert.equal(r.flat.outsideRoute, null, "the outside route stays unavailable");
      assert.equal(r.flat.agree, null, "so there is nothing to cross-check against");
      assert.equal(r.hemPresent, true);
    }
  },
  {
    label: "approaching 180 degrees, the setback is flagged as unstable",
    p: part({ legs: [200, 200], bends: [{ angle: 175, radius: 2, direction: "up" }] }),
    expectOk: true, warnings: ["OSSB_STEEP"]
  },
  {
    label: "a bend angle past 180 degrees is not a bend",
    p: part({ bends: [{ angle: 200, radius: 2, direction: "up" }] }),
    expectOk: false, errors: ["ANGLE_OVER_180"],
    check(r) { assert.equal(r.flat.value, null); }
  },
  {
    label: "a negative bend angle is refused, not absolute-valued",
    p: part({ bends: [{ angle: -90, radius: 2, direction: "up" }] }),
    expectOk: false, errors: ["ANGLE_INVALID"]
  },
  {
    label: "zero inside radius: no division by zero, and a warning that no press does it",
    p: part({ legs: [45, 45], bends: [{ angle: 90, radius: 0, direction: "up" }] }),
    expectOk: true, warnings: ["RADIUS_ZERO"],
    check(r) {
      near(r.bends[0].ba, (90 * RAD) * 0.44 * 2, 1e-12, "allowance falls back to angle x K x T");
      near(r.bends[0].ossb, 2, 1e-9, "and the setback to the thickness");
      near(r.flat.value, 90 - (4 - (90 * RAD) * 0.88), 1e-9);
      assert.equal(r.flat.agree, true);
    }
  },
  {
    label: "a negative inside radius is refused",
    p: part({ bends: [{ angle: 90, radius: -2, direction: "up" }] }),
    expectOk: false, errors: ["RADIUS_NEGATIVE"]
  },
  {
    label: "a radius tighter than the material can take is warned about",
    p: part({ material: "aluminium_hard", kMode: "table", thickness: 2, legs: [60, 60], bends: [{ angle: 90, radius: 1, direction: "up" }] }),
    expectOk: true, warnings: ["RADIUS_TIGHT"]
  },
  {
    label: "a radius larger than the flange is flagged but still developed",
    /* Dimensioned to the tangent, 8 mm of straight metal past a 12 mm radius
       is a real (if odd) flange: the arithmetic holds, so the blank is given
       with the oddity called out. */
    p: part({ dimensioning: "tangent", thickness: 1, kManual: 0.44, legs: [60, 8], bends: [{ angle: 90, radius: 12, direction: "up" }] }),
    expectOk: true, warnings: ["RADIUS_EXCEEDS_LEG"],
    check(r) {
      assert.ok(r.flat.value > 0, "the arithmetic is still sound, so a blank is still given");
      near(r.flat.value, 68 + (90 * RAD) * (12 + 0.44), 1e-9);
    }
  },
  {
    label: "the same radius against an OUTSIDE dimension cannot exist at all",
    /* 8 mm to the outside mould line with a 13 mm setback is not a flange. */
    p: part({ thickness: 1, kManual: 0.44, legs: [60, 8], bends: [{ angle: 90, radius: 12, direction: "up" }] }),
    expectOk: false, errors: ["LEG_SHORTER_THAN_SETBACK"],
    check(r) { assert.equal(r.flat.value, null); }
  },
  {
    label: "zero thickness stops the development instead of dividing by it",
    p: part({ thickness: 0 }),
    expectOk: false, errors: ["THICKNESS_INVALID"],
    check(r) { assert.equal(r.flat.value, null); }
  },
  {
    label: "negative thickness stops it too",
    p: part({ thickness: -2 }),
    expectOk: false, errors: ["THICKNESS_INVALID"]
  },
  {
    label: "a deduction bigger than the leg is reported, not turned into a negative blank",
    p: part({
      thickness: 3, kManual: 0.45, legs: [20, 20],
      bends: [{ angle: 135, radius: 6, direction: "up" }]
    }),
    expectOk: false, errors: ["LEG_SHORTER_THAN_SETBACK"],
    check(r) {
      assert.equal(r.flat.value, null, "no negative blank, and no blank at all");
      /* the deduction really is bigger than either leg */
      assert.ok(r.bends[0].bd > 20, "BD of " + r.bends[0].bd + " exceeds the 20 mm leg");
    }
  },
  {
    label: "a deduction that eats the whole part leaves no blank",
    p: part({
      thickness: 3, kManual: 0.45, legs: [12, 12],
      bends: [{ angle: 170, radius: 3, direction: "up" }]
    }),
    expectOk: false,
    check(r) {
      assert.equal(r.flat.value, null);
      assert.ok(r.errors.length > 0, "and it says why");
    }
  },
  {
    label: "a negative flange length is refused",
    p: part({ legs: [50, -30] }),
    expectOk: false, errors: ["LEG_NEGATIVE"]
  },
  {
    label: "a flange too short to hold on the die is warned about",
    p: part({ thickness: 2, legs: [60, 9], bends: [{ angle: 90, radius: 2, direction: "up" }] }),
    expectOk: true, warnings: ["LEG_BELOW_MIN_FLANGE"]
  },
  {
    label: "flange count must match the bend count",
    p: part({ legs: [50, 30, 20], bends: [{ angle: 90, radius: 2, direction: "up" }] }),
    expectOk: false, errors: ["LEGS_BENDS_MISMATCH"]
  },
  {
    label: "no flanges at all",
    p: part({ legs: [], bends: [] }),
    expectOk: false, errors: ["NO_LEGS"]
  },
  {
    label: "a flat strip with no bends is its own blank",
    p: part({ legs: [240], bends: [] }),
    expectOk: true, notes: ["NO_BENDS"],
    check(r) { near(r.flat.value, 240, 1e-12); }
  },
  {
    label: "a K-factor outside the material is refused",
    p: part({ kMode: "manual", kManual: 1.4 }),
    expectOk: false, errors: ["K_OUT_OF_BOUNDS"]
  },
  {
    label: "a K-factor of zero is refused: the neutral axis is not on the surface",
    p: part({ kMode: "manual", kManual: 0 }),
    expectOk: false, errors: ["K_OUT_OF_BOUNDS"]
  },
  {
    label: "an unusual but possible K-factor is allowed with a warning",
    p: part({ kMode: "manual", kManual: 0.55 }),
    expectOk: true, warnings: ["K_UNUSUAL"]
  },
  {
    label: "blank and junk inputs are treated as zero, never as NaN",
    p: { unit: "mm", thickness: "", material: "mild_steel", kMode: "table", dimensioning: "outside", legs: ["", "abc"], bends: [{ angle: "", radius: "", direction: "up" }] },
    expectOk: false, errors: ["THICKNESS_INVALID"]
  }
];

test("guards: each case reports exactly what it should", () => {
  for (const c of GUARDS) {
    const r = E.compute(c.p);
    assert.equal(r.ok, c.expectOk, c.label + ": ok was " + r.ok +
      " (errors " + JSON.stringify(codes(r.errors)) + ")");

    for (const code of c.errors || []) {
      assert.ok(has(r.errors, code), c.label + ": expected error " + code + ", got " + JSON.stringify(codes(r.errors)));
    }
    for (const code of c.warnings || []) {
      assert.ok(has(r.warnings, code), c.label + ": expected warning " + code + ", got " + JSON.stringify(codes(r.warnings)));
    }
    for (const code of c.notes || []) {
      assert.ok(has(r.notes, code), c.label + ": expected note " + code + ", got " + JSON.stringify(codes(r.notes)));
    }
    if (c.expectOk) {
      assert.equal(r.errors.length, 0, c.label + ": should have no errors, got " + JSON.stringify(codes(r.errors)));
      assert.ok(Number.isFinite(r.flat.value) && r.flat.value > 0, c.label + ": a usable blank length");
    } else {
      assert.equal(r.flat.value, null, c.label + ": a failed development must not report a blank");
    }
    if (c.check) c.check(r);

    /* Whatever happens, every message is something an operator can act on. */
    for (const e of r.errors.concat(r.warnings, r.notes)) {
      assert.ok(typeof e.code === "string" && e.code.length > 2, c.label + ": issue has a code");
      assert.ok(typeof e.message === "string" && e.message.length > 25, c.label + ": " + e.code + " explains itself");
      assert.ok(!/NaN|undefined|Infinity/.test(e.message), c.label + ": " + e.code + " message leaks a non-number: " + e.message);
    }
  }
});

test("no result ever carries NaN or Infinity in a figure meant for the page", () => {
  for (const c of GUARDS.concat(IDENTITY_PARTS)) {
    const r = E.compute(c.p);
    /* nulls stand in for "cannot be known"; what must never appear is NaN. */
    const strip = JSON.parse(JSON.stringify(r, (k, v) => (v === null ? undefined : v)));
    assertNoNaN(strip, "compute(" + c.label + ")");
  }
  /* Infinity does not survive JSON, so check the hem explicitly. */
  const hem = E.compute(part({ dimensioning: "tangent", legs: [20, 8], thickness: 1, bends: [{ angle: 180, radius: 0.5, direction: "up" }] }));
  assert.equal(hem.bends[0].ossb, null, "an infinite setback is reported as unknown");
  assert.equal(hem.totals.sumBD, null);
  assert.ok(Number.isFinite(hem.flat.value));
});

/* ================================================================== *
 * 6. BEND-LINE LAYOUT / BACK GAUGE
 * ================================================================== */

test("the bend lines land where the straight metal and the allowances put them", () => {
  const r = E.compute(part({
    thickness: 1.5, kManual: 0.42, legs: [25, 60, 25],
    bends: [{ angle: 90, radius: 1.5, direction: "up" }, { angle: 90, radius: 1.5, direction: "down" }]
  }));
  const ba = r.bends[0].ba;      /* 3.3457962 */
  assert.equal(r.layout.length, 2);

  near(r.layout[0].zoneStart, 22, 1e-9, "the first tangent sits a setback in from the outside edge");
  near(r.layout[0].zoneEnd, 22 + ba, 1e-9);
  near(r.layout[0].zoneCentre, 22 + ba / 2, 1e-9, "the line to put over the die centre");
  near(r.layout[1].zoneStart, 22 + ba + 54, 1e-9);
  near(r.layout[1].zoneCentre, 22 + ba + 54 + ba / 2, 1e-9);

  /* The two ends must agree about where each line is. */
  for (const row of r.layout) {
    near(row.fromLeadEdge + row.fromTrailEdge, r.flat.value, 1e-9, "bend " + row.number + " measured from either end");
    assert.ok(row.fromLeadEdge > 0 && row.fromTrailEdge > 0, "and lands on the blank");
  }

  /* Walking the blank must come back to the blank length. */
  const walked = r.legsTangent.reduce((a, l) => a + l, 0) + r.totals.sumBA;
  near(walked, r.flat.value, 1e-9, "straight metal plus allowances is the blank");
  near(r.layout[r.layout.length - 1].zoneEnd + r.legsTangent[2], r.flat.value, 1e-9, "the last leg reaches the far edge");
});

test("a failed development produces no bend-line figures to mis-set a gauge from", () => {
  const r = E.compute(part({ thickness: 0 }));
  assert.equal(r.layout.length, 0);
});

/* ================================================================== *
 * 7. REVERSE SOLVE
 * ================================================================== */

test("the reverse solve recovers the K-factor that produced a blank", () => {
  const cases = [
    { label: "single 90-degree bend", k: 0.44, p: part({ legs: [50, 30] }) },
    { label: "two bends, thin sheet", k: 0.37, p: part({ thickness: 0.9, legs: [25, 60, 25], bends: [{ angle: 90, radius: 1, direction: "up" }, { angle: 90, radius: 1, direction: "up" }] }) },
    { label: "mixed angles and radii", k: 0.48, p: part({ thickness: 3, legs: [80, 60, 70, 40], bends: [{ angle: 45, radius: 3, direction: "up" }, { angle: 135, radius: 6, direction: "down" }, { angle: 30, radius: 4, direction: "up" }] }) },
    { label: "tangent-dimensioned part", k: 0.41, p: part({ dimensioning: "tangent", legs: [46, 26] }) },
    { label: "hem, tangent only", k: 0.35, p: part({ dimensioning: "tangent", thickness: 1, legs: [20, 8], bends: [{ angle: 180, radius: 0.5, direction: "up" }] }) },
    { label: "zero inside radius", k: 0.33, p: part({ legs: [45, 45], bends: [{ angle: 90, radius: 0, direction: "up" }] }) },
    { label: "inch part", k: 0.44, p: part({ unit: "in", thickness: 0.0625, legs: [2, 1.25], bends: [{ angle: 90, radius: 0.0625, direction: "up" }] }) }
  ];

  for (const c of cases) {
    const forward = E.compute(Object.assign({}, c.p, { kMode: "manual", kManual: c.k }));
    assert.ok(Number.isFinite(forward.flat.value), c.label + ": forward pass failed");

    const back = E.solveK(c.p, forward.flat.value);
    assert.equal(back.ok, true, c.label + ": " + JSON.stringify(codes(back.errors)));
    near(back.k, c.k, 1e-9, c.label + ": recovered K");

    /* And the solved K reproduces the blank it was measured from. */
    near(back.check.flat.value, forward.flat.value, 1e-9, c.label + ": solved K reproduces the blank");
  }
});

test("the solve is a straight line in K, so a measuring error maps to a K error", () => {
  const p = part({ legs: [50, 30] });
  const base = E.solveK(p, E.compute(p).flat.value);
  /* flatPerUnitK = T x SUM(angles in radians) */
  near(base.flatPerUnitK, 2 * (90 * RAD), 1e-12, "slope");
  near(base.flatPerHundredthK, 2 * (90 * RAD) / 100, 1e-12, "what 0.01 of K is worth on this part");

  const off = E.solveK(p, E.compute(p).flat.value + base.flatPerHundredthK);
  near(off.k, 0.44 + 0.01, 1e-9, "a blank 0.0314 mm long reads as K high by 0.01");
});

test("the solve refuses the measurements it cannot learn anything from", () => {
  const cases = [
    { label: "no measured blank", p: part({}), measured: null, code: "MEASURED_FLAT_MISSING" },
    { label: "a measured blank of zero", p: part({}), measured: 0, code: "MEASURED_FLAT_MISSING" },
    { label: "a negative measured blank", p: part({}), measured: -5, code: "MEASURED_FLAT_MISSING" },
    { label: "a coupon with no bend in it", p: part({ legs: [100], bends: [] }), measured: 100, code: "NO_BEND_TO_SOLVE" },
    { label: "a coupon whose bend is 0 degrees", p: part({ legs: [50, 30], bends: [{ angle: 0, radius: 2, direction: "up" }] }), measured: 80, code: "NO_BEND_TO_SOLVE" },
    { label: "no thickness", p: part({ thickness: 0 }), measured: 76.5, code: "THICKNESS_INVALID" },
    { label: "geometry that does not develop", p: part({ thickness: 3, kManual: 0.45, legs: [20, 20], bends: [{ angle: 135, radius: 6, direction: "up" }] }), measured: 30, code: "LEG_SHORTER_THAN_SETBACK" }
  ];
  for (const c of cases) {
    const r = E.solveK(c.p, c.measured);
    assert.equal(r.ok, false, c.label + ": should not have solved");
    assert.equal(r.k, null, c.label + ": and must not report a K");
    assert.ok(has(r.errors, c.code), c.label + ": expected " + c.code + ", got " + JSON.stringify(codes(r.errors)));
    for (const e of r.errors) {
      assert.ok(e.message.length > 25 && !/NaN|Infinity/.test(e.message), c.label + ": " + e.code + " explains itself");
    }
  }
});

test("an impossible solved K is called impossible, not clamped and shipped", () => {
  const p = part({ legs: [50, 30] });
  /* A blank far too long for the geometry implies a neutral axis outside the
     material: the measurement, the radius or the thickness is wrong. */
  const tooLong = E.solveK(p, 200);
  assert.equal(tooLong.ok, false);
  assert.ok(has(tooLong.errors, "K_SOLVED_IMPOSSIBLE"));
  assert.ok(tooLong.k > 1, "the raw number is still reported, so the operator can see how far out it is");

  const tooShort = E.solveK(p, 60);
  assert.equal(tooShort.ok, false);
  assert.ok(has(tooShort.errors, "K_SOLVED_IMPOSSIBLE"));
  assert.ok(tooShort.k < 0);

  /* Possible but unusual: solved, with the reason it might be real. */
  const flat0 = tooLong.flatAtK0;
  const unusual = E.solveK(p, flat0 + 0.6 * 2 * (90 * RAD));
  near(unusual.k, 0.6, 1e-9);
  assert.ok(has(unusual.warnings, "K_SOLVED_UNUSUAL"));
  assert.equal(unusual.ok, true, "possible, so it is given — with the caveat attached");
});

test("the solve gives the same K whichever unit the coupon was measured in", () => {
  const mm = part({ thickness: 2, legs: [50, 30], bends: [{ angle: 90, radius: 2, direction: "up" }] });
  const forward = E.compute(Object.assign({}, mm, { kManual: 0.4312 }));
  const a = E.solveK(mm, forward.flat.value);
  const inch = E.convertPart(mm, "in");
  const b = E.solveK(inch, forward.flat.value / 25.4);
  near(a.k, 0.4312, 1e-9, "mm");
  near(b.k, a.k, 1e-9, "inch gives the same dimensionless K");
});

test("the solve reads measuredFlat off the part when it is not passed separately", () => {
  const p = part({ legs: [50, 30], measuredFlat: 76.52389342116951 });
  const r = E.solveK(p);
  near(r.k, 0.44, 1e-9);
});

/* ================================================================== *
 * 8. PURITY
 * ================================================================== */

test("compute and solveK are pure functions of their input", () => {
  const p = part({ legs: [25, 60, 25], bends: [{ angle: 90, radius: 2, direction: "up" }, { angle: 90, radius: 2, direction: "down" }] });
  const frozen = JSON.stringify(p);

  const a = JSON.stringify(E.compute(p));
  const b = JSON.stringify(E.compute(p));
  assert.equal(JSON.stringify(p), frozen, "compute does not mutate the part");
  assert.equal(a, b, "and gives the same answer twice");

  const s1 = JSON.stringify(E.solveK(p, 100));
  const s2 = JSON.stringify(E.solveK(p, 100));
  assert.equal(JSON.stringify(p), frozen, "solveK does not mutate the part either");
  assert.equal(s1, s2);

  /* convertPart must not write through to the original. */
  const converted = E.convertPart(p, "in");
  converted.legs[0] = 999;
  converted.bends[0].angle = 1;
  assert.equal(JSON.stringify(p), frozen, "convertPart returns its own structure");
});

test("a part with no bends and a part with a 0-degree bend develop identically", () => {
  const flatStrip = E.compute(part({ legs: [80], bends: [] }));
  const zeroBend = E.compute(part({ legs: [50, 30], bends: [{ angle: 0, radius: 2, direction: "up" }] }));
  near(zeroBend.flat.value, flatStrip.flat.value, 1e-12, "80 mm either way");
});
