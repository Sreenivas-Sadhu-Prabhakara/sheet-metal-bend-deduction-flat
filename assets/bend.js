/* Sheet-metal flat-pattern development — pure arithmetic.
   No DOM, no network, no dependencies. Loaded in the browser as
   window.BendEngine and exported as a CommonJS module, so tests/ exercise
   exactly the code the page runs.

   ------------------------------------------------------------------------
   THE FOUR FORMULAS THIS FILE IMPLEMENTS
   ------------------------------------------------------------------------
     T  = material thickness (measured, not nominal gauge)
     R  = inside bend radius (the radius actually formed, not the punch tip)
     B  = bend angle in degrees: the angle the material turns through.
          A square corner is B = 90. A flat strip is B = 0. A hem is B = 180.
     K  = K-factor: where the neutral axis sits, as a fraction of T measured
          from the INSIDE surface. Neutral radius = R + K*T.

     Bend allowance    BA   = B(rad) * (R + K*T)
     Outside setback   OSSB = tan(B/2) * (R + T)
     Bend deduction    BD   = 2*OSSB - BA

     Flat blank length = SUM(outside leg lengths) - SUM(BD)      [outside dim.]
                       = SUM(legs to tangent)    + SUM(BA)      [tangent dim.]

   Those last two lines are the same number for the same physical part, and
   this file proves it rather than assuming it. For any leg, the outside
   dimension exceeds the tangent dimension by the setback of each bend that
   touches it, so

     SUM(outside) = SUM(tangent) + SUM over bends of 2*OSSB

   and substituting that into the outside route gives the tangent route
   exactly. compute() converts between the conventions, runs BOTH routes on
   the converted geometry, and reports whether they agree. If they ever
   disagree by more than floating-point noise, the result says so instead of
   quietly picking one.

   ------------------------------------------------------------------------
   WHY THE K-FACTOR TABLE BELOW IS LABELLED INDICATIVE
   ------------------------------------------------------------------------
   There is no correct universal K-factor. It moves with the material and its
   temper, with R/T (the inside radius as a multiple of thickness), with the
   die's V-opening, with tonnage and whether you are air bending or bottoming,
   with grain direction, and from coil to coil. Published tables disagree with
   each other by 0.02-0.05, which on a 2 mm part is a few tenths of a
   millimetre per bend and compounds across a multi-bend part.

   So the table is a STARTING POINT to get a first blank close, and every
   value is overridable. The honest method, and the one experienced
   fabricators use, is to bend one test coupon on the machine that will run
   the job and measure it: cut a strip of known length, bend it, measure the
   finished legs, and let solveK() hand you back the K-factor your press is
   actually producing. That number beats any table in this file.
   ------------------------------------------------------------------------ */
(function (root) {
  "use strict";

  /* ================================================================== *
   * 1. CONSTANTS
   * ================================================================== */

  /* Exact by definition of the international inch (1959). Not a rounding. */
  var MM_PER_INCH = 25.4;

  var DEG_TO_RAD = Math.PI / 180;

  /* A bend angle of exactly 180 degrees folds the part back on itself. The
     outside mould lines then never meet, so tan(B/2) diverges and the outside
     setback is infinite: outside dimensioning simply does not apply to a hem.
     Approaching 180 the setback grows without bound, so past this threshold a
     figure quoted to the outside is arithmetically true and practically
     useless. */
  var HEM_ANGLE_DEG = 180;
  var OSSB_STEEP_WARN_DEG = 170;

  /* Hard physical bounds on the K-factor: the neutral axis lies somewhere
     within the thickness, so 0 < K < 1. Outside the plausible window we still
     compute, but we say loudly that the number is suspect. */
  var K_HARD_MIN = 0;
  var K_HARD_MAX = 1;
  var K_PLAUSIBLE_MIN = 0.25;
  var K_PLAUSIBLE_MAX = 0.5;

  /* R/T band edges. K-factor tracks the inside radius as a MULTIPLE of
     thickness, not either one on its own: the same 2 mm radius is a tight
     bend in 3 mm plate and a generous one in 0.8 mm sheet. */
  var RT_SHARP_BELOW = 1;     /* R/T < 1  : tight; neutral axis pulled inwards */
  var RT_GENEROUS_FROM = 2;   /* R/T >= 2 : gentle; neutral axis nears mid-thickness */

  /* Shortest flange a press brake can actually hold, as a multiple of
     thickness. Indicative only: the true minimum is set by the die's
     V-opening (roughly V/2 + a little), so a wide die needs a longer flange
     than this and a narrow die tolerates a shorter one. */
  var MIN_FLANGE_T_MULTIPLE = 4;

  /* Display precision. Shops work to a hundredth of a millimetre or a
     ten-thousandth of an inch; beyond that the press is the limit, not the
     arithmetic. */
  var DP_MM = 2;
  var DP_INCH = 4;
  var DP_K = 4;

  /* Tolerance for declaring the two dimensioning routes in agreement. Both
     routes are sums of the same terms in a different order, so the only
     expected difference is floating-point rounding; this is scaled by the
     size of the part. */
  var ROUTE_AGREE_REL_TOL = 1e-9;
  var ROUTE_AGREE_ABS_TOL = 1e-9;

  /* ------------------------------------------------------------------ *
   * The indicative K-factor table.
   *
   * Each family carries three figures, one per R/T band. The middle
   * (normal) figure is the long-standing shop value for that material
   * hardness; the sharp and generous figures move it in the direction the
   * neutral axis is known to travel as R/T changes. None of them is a
   * specification and none is a substitute for a test bend.
   *
   * minRadiusT is the smallest inside radius usually formed in that family
   * without cracking, again as a multiple of thickness, bending across the
   * grain. It drives a warning, never the arithmetic.
   * ------------------------------------------------------------------ */
  var K_SOURCE_NOTE =
    "Indicative starting values. The middle figure of each family is the " +
    "customary shop value for that material hardness; the tight and generous " +
    "figures shift it the way the neutral axis moves with R/T. Override any " +
    "of them, and derive your own from a test bend on the press that will run " +
    "the job.";

  var K_TABLE = [
    {
      id: "mild_steel",
      label: "Mild steel (CRCA / HR, up to ~400 MPa)",
      sharp: 0.39, normal: 0.44, generous: 0.47,
      minRadiusT: 1,
      note: "The workhorse. 0.44 is the value implied by the classic 90-degree bend-allowance rule most shops grew up on."
    },
    {
      id: "galvanised",
      label: "Galvanised steel (GI / GP sheet)",
      sharp: 0.39, normal: 0.44, generous: 0.47,
      minRadiusT: 1.2,
      note: "Bends like CRCA, but the zinc coat flakes and powders on a tight radius — keep R generous and bend coated-side out."
    },
    {
      id: "stainless",
      label: "Stainless steel (304 / 316, 2B annealed)",
      sharp: 0.40, normal: 0.45, generous: 0.48,
      minRadiusT: 1,
      note: "Work-hardens as it forms and springs back hard, so the angle needs overbend; expect the measured K to drift with temper and coil."
    },
    {
      id: "aluminium_soft",
      label: "Aluminium, soft (1100 / 3003-O, annealed)",
      sharp: 0.37, normal: 0.42, generous: 0.46,
      minRadiusT: 0.6,
      note: "Forms easily and marks easily; protect the surface in the die."
    },
    {
      id: "aluminium_hard",
      label: "Aluminium, hard (5052-H32 / 6061-T6)",
      sharp: 0.40, normal: 0.45, generous: 0.48,
      minRadiusT: 2.5,
      note: "6061-T6 cracks on a tight radius. Bend across the grain, keep R well above 2x thickness, or form it in the annealed temper and age it after."
    },
    {
      id: "copper_soft",
      label: "Copper / brass, soft",
      sharp: 0.33, normal: 0.35, generous: 0.40,
      minRadiusT: 0.5,
      note: "The lowest K of the common families: soft copper crushes on the inside of the bend rather than stretching on the outside."
    },
    {
      id: "brass_half_hard",
      label: "Copper / brass, half-hard",
      sharp: 0.37, normal: 0.41, generous: 0.45,
      minRadiusT: 1,
      note: "Half-hard sits between the soft and hard families at the customary 0.41."
    },
    {
      id: "hard_alloy",
      label: "Spring steel / hard CRS / bronze",
      sharp: 0.40, normal: 0.45, generous: 0.48,
      minRadiusT: 2,
      note: "Heavy springback; the angle, not just the K-factor, needs a test bend."
    }
  ];

  var K_TABLE_BY_ID = {};
  for (var ki = 0; ki < K_TABLE.length; ki++) K_TABLE_BY_ID[K_TABLE[ki].id] = K_TABLE[ki];

  var DEFAULT_MATERIAL = "mild_steel";

  /* Fallback when nothing else is known. Deliberately the mild-steel normal
     band, because that is the most common sheet on an MSME shop floor. */
  var K_FALLBACK = 0.44;

  /* ================================================================== *
   * 2. SMALL NUMERIC HELPERS
   * ================================================================== */

  /* Every reading from the page goes through here: blank, junk and NaN all
     become the fallback, so no downstream arithmetic can produce NaN. */
  function num(v, fallback) {
    var f = typeof fallback === "number" ? fallback : 0;
    if (v === null || v === undefined || v === "") return f;
    var n = typeof v === "number" ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : f;
  }

  function round(v, dp) {
    if (!Number.isFinite(v)) return v;
    var p = Math.pow(10, dp === undefined ? 6 : dp);
    /* +0 kills the -0 that Math.round can hand back for tiny negatives. */
    return Math.round(v * p) / p + 0;
  }

  function dpFor(unit) { return unit === "in" ? DP_INCH : DP_MM; }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function sum(list) {
    var t = 0;
    for (var i = 0; i < list.length; i++) if (Number.isFinite(list[i])) t += list[i];
    return t;
  }

  /* ================================================================== *
   * 3. UNITS
   * ================================================================== */

  function normaliseUnit(u) { return u === "in" || u === "inch" ? "in" : "mm"; }

  function toMm(v, unit) { return normaliseUnit(unit) === "in" ? v * MM_PER_INCH : v; }
  function fromMm(v, unit) { return normaliseUnit(unit) === "in" ? v / MM_PER_INCH : v; }

  function convertLength(v, fromUnit, toUnit) {
    var a = normaliseUnit(fromUnit), b = normaliseUnit(toUnit);
    if (a === b) return v;
    return b === "in" ? v / MM_PER_INCH : v * MM_PER_INCH;
  }

  /* Convert a whole part between mm and inch. Angles and the K-factor are
     dimensionless and must NOT be touched. Every formula here is homogeneous
     of degree one in length, so a converted part has to give the converted
     answer — tests/ asserts exactly that. */
  function convertPart(part, toUnit) {
    var p = part || {};
    var from = normaliseUnit(p.unit);
    var to = normaliseUnit(toUnit);
    var out = {
      unit: to,
      material: p.material,
      dimensioning: p.dimensioning,
      kMode: p.kMode,
      kManual: p.kManual,
      thickness: convertLength(num(p.thickness, 0), from, to),
      legs: (p.legs || []).map(function (l) { return convertLength(num(l, 0), from, to); }),
      bends: (p.bends || []).map(function (b) {
        return {
          angle: num(b && b.angle, 0),
          radius: convertLength(num(b && b.radius, 0), from, to),
          direction: b && b.direction,
          kOverride: b && b.kOverride
        };
      })
    };
    if (p.measuredFlat !== undefined && p.measuredFlat !== null && p.measuredFlat !== "") {
      out.measuredFlat = convertLength(num(p.measuredFlat, 0), from, to);
    }
    return out;
  }

  /* ================================================================== *
   * 4. THE FORMULAS
   * ================================================================== */

  /* BA = B(rad) * (R + K*T).
     At B = 0 this is 0: a leg that is not bent is developed at its own
     length, with no allowance. At R = 0 it reduces to B(rad)*K*T, which is
     finite and divides by nothing. */
  function bendAllowance(angleDeg, radius, k, thickness) {
    var b = num(angleDeg, 0);
    if (b === 0) return 0;
    return b * DEG_TO_RAD * (num(radius, 0) + num(k, 0) * num(thickness, 0));
  }

  /* OSSB = tan(B/2) * (R + T).
     At B = 0 this is 0. At B = 180 the two outside mould lines are parallel
     and never meet, so the setback is genuinely infinite; we return Infinity
     rather than the 1.6e16 that Math.tan hands back for a float that is only
     nearly pi/2, so callers can test it with Number.isFinite. */
  function outsideSetback(angleDeg, radius, thickness) {
    var b = num(angleDeg, 0);
    if (b === 0) return 0;
    if (Math.abs(b) >= HEM_ANGLE_DEG) return Infinity;
    return Math.tan((b * DEG_TO_RAD) / 2) * (num(radius, 0) + num(thickness, 0));
  }

  /* BD = 2*OSSB - BA. Infinite exactly where the setback is. */
  function bendDeduction(angleDeg, radius, k, thickness) {
    var ossb = outsideSetback(angleDeg, radius, thickness);
    if (!Number.isFinite(ossb)) return Infinity;
    return 2 * ossb - bendAllowance(angleDeg, radius, k, thickness);
  }

  /* ================================================================== *
   * 5. K-FACTOR SELECTION
   * ================================================================== */

  function rtRatio(radius, thickness) {
    var t = num(thickness, 0);
    if (!(t > 0)) return null;           /* no division by zero, ever */
    return num(radius, 0) / t;
  }

  function rtBand(radius, thickness) {
    var rt = rtRatio(radius, thickness);
    if (rt === null) return "normal";
    if (rt < RT_SHARP_BELOW) return "sharp";
    if (rt >= RT_GENEROUS_FROM) return "generous";
    return "normal";
  }

  var BAND_LABEL = {
    sharp: "tight (R/T below " + RT_SHARP_BELOW + ")",
    normal: "ordinary (R/T " + RT_SHARP_BELOW + " to " + RT_GENEROUS_FROM + ")",
    generous: "generous (R/T " + RT_GENEROUS_FROM + " and above)"
  };

  /* Look up an indicative K for one bend. Returns the value, the band it came
     from and a human label, so the page can show WHERE the number came from
     instead of presenting it as fact. */
  function kFromTable(materialId, radius, thickness) {
    var fam = K_TABLE_BY_ID[materialId] || K_TABLE_BY_ID[DEFAULT_MATERIAL];
    var band = rtBand(radius, thickness);
    var value = fam ? fam[band] : K_FALLBACK;
    var rt = rtRatio(radius, thickness);
    return {
      value: Number.isFinite(value) ? value : K_FALLBACK,
      band: band,
      bandLabel: BAND_LABEL[band],
      rt: rt,
      materialId: fam ? fam.id : DEFAULT_MATERIAL,
      materialLabel: fam ? fam.label : "Mild steel",
      indicative: true,
      source: "table"
    };
  }

  /* ================================================================== *
   * 6. ISSUE PLUMBING
   * ================================================================== */

  function issue(code, message, extra) {
    var o = { code: code, message: message };
    if (extra) for (var key in extra) if (Object.prototype.hasOwnProperty.call(extra, key)) o[key] = extra[key];
    return o;
  }

  /* ================================================================== *
   * 7. RESOLVE THE INPUT
   * ================================================================== */

  function resolve(part) {
    var p = part || {};
    var unit = normaliseUnit(p.unit);
    var dimensioning = p.dimensioning === "tangent" ? "tangent" : "outside";
    var kMode = p.kMode === "manual" ? "manual" : "table";
    var material = K_TABLE_BY_ID[p.material] ? p.material : DEFAULT_MATERIAL;

    var legs = (p.legs || []).map(function (l) { return num(l, 0); });
    var bends = (p.bends || []).map(function (b) {
      return {
        angle: num(b && b.angle, 0),
        radius: num(b && b.radius, 0),
        direction: (b && b.direction) === "down" ? "down" : "up",
        kOverride: (b && b.kOverride !== undefined && b.kOverride !== null && b.kOverride !== "")
          ? num(b.kOverride, NaN) : null
      };
    });

    return {
      unit: unit,
      dp: dpFor(unit),
      dimensioning: dimensioning,
      kMode: kMode,
      kManual: num(p.kManual, K_FALLBACK),
      material: material,
      thickness: num(p.thickness, 0),
      legs: legs,
      bends: bends,
      measuredFlat: (p.measuredFlat === undefined || p.measuredFlat === null || p.measuredFlat === "")
        ? null : num(p.measuredFlat, 0)
    };
  }

  /* ================================================================== *
   * 8. COMPUTE
   * ================================================================== */

  /* compute(part) develops the flat pattern.

     part = {
       unit: "mm" | "in",
       thickness: number,
       material: one of K_TABLE ids,
       kMode: "table" | "manual",
       kManual: number,
       dimensioning: "outside" | "tangent",
       legs:  [L0, L1, ... LN]            (N+1 flange lengths)
       bends: [{angle, radius, direction, kOverride}, ...]   (N bends)
     }

     Legs are given in the stated convention; bend i sits between leg i and
     leg i+1. Both conventions are developed and compared.

     The result never carries NaN or Infinity in a figure meant for the page:
     anything that cannot be computed honestly comes back as null with an
     error beside it. */
  function compute(part) {
    var r = resolve(part);
    var errors = [], warnings = [], notes = [];
    var i, j;

    var N = r.bends.length;
    var legCount = r.legs.length;

    /* ---- structural checks ---- */
    if (legCount === 0) {
      errors.push(issue("NO_LEGS", "Add at least one flange length. A part with no flange has nothing to develop."));
    } else if (legCount !== N + 1) {
      errors.push(issue("LEGS_BENDS_MISMATCH",
        "A part with " + N + " bend" + (N === 1 ? "" : "s") + " has " + (N + 1) +
        " flanges, but " + legCount + " were given. Each bend sits between two flanges."));
    }

    /* ---- thickness ---- */
    var T = r.thickness;
    if (!(T > 0)) {
      errors.push(issue("THICKNESS_INVALID",
        T === 0
          ? "Enter the material thickness. Every term in the development depends on it, so there is no flat length without it."
          : "Thickness must be a positive number — " + T + " is not a sheet. Measure the sheet with a micrometer; gauge tables run thin."));
    }

    /* ---- K-factor, per bend ---- */
    var kManual = r.kManual;
    if (r.kMode === "manual") {
      if (!(kManual > K_HARD_MIN && kManual < K_HARD_MAX)) {
        errors.push(issue("K_OUT_OF_BOUNDS",
          "A K-factor of " + kManual + " puts the neutral axis outside the material. It has to be between " +
          K_HARD_MIN + " and " + K_HARD_MAX + " — ordinary sheet metal sits between " +
          K_PLAUSIBLE_MIN + " and " + K_PLAUSIBLE_MAX + "."));
      } else if (kManual < K_PLAUSIBLE_MIN || kManual > K_PLAUSIBLE_MAX) {
        warnings.push(issue("K_UNUSUAL",
          "K = " + kManual + " is outside the usual " + K_PLAUSIBLE_MIN + "-" + K_PLAUSIBLE_MAX +
          " window. That happens on a coined or heavily bottomed bend, but it is more often a mis-measured test coupon. Check it against a second bend."));
      }
    }

    var fam = K_TABLE_BY_ID[r.material] || K_TABLE_BY_ID[DEFAULT_MATERIAL];

    /* ---- per-bend geometry ---- */
    var bends = [];
    var hemPresent = false;
    var anyBendAngle = 0;          /* total turned angle, radians — used by solveK */

    for (i = 0; i < N; i++) {
      var b = r.bends[i];
      var ang = b.angle;
      var rad = b.radius;
      var bendIssues = [];

      /* --- angle --- */
      var angleOk = true;
      if (!Number.isFinite(ang) || ang < 0) {
        angleOk = false;
        errors.push(issue("ANGLE_INVALID", "Bend " + (i + 1) + ": the bend angle cannot be negative. Use the angle the material turns through — 90 for a square corner — and the up/down setting for which way it goes.", { bend: i }));
      } else if (ang > HEM_ANGLE_DEG) {
        angleOk = false;
        errors.push(issue("ANGLE_OVER_180", "Bend " + (i + 1) + ": " + ang + " degrees is more than a full fold. The bend angle is how far the material turns, so it stops at " + HEM_ANGLE_DEG + " degrees (a hem).", { bend: i }));
      } else if (ang === 0) {
        notes.push(issue("ZERO_BEND", "Bend " + (i + 1) + " is set to 0 degrees, so it is not a bend: no allowance, no deduction, and the two flanges either side develop as one straight length.", { bend: i }));
        bendIssues.push("0 degrees — no bend, no deduction");
      } else if (ang === HEM_ANGLE_DEG) {
        hemPresent = true;
        warnings.push(issue("HEM_MODEL_LIMIT", "Bend " + (i + 1) + " is a " + HEM_ANGLE_DEG + "-degree hem. Outside dimensioning cannot describe it — the outside faces are parallel, so the setback is infinite — and the arc model is at its limit because a closed hem crushes the inside radius. Dimension a hem to the tangent and set the allowance from a test hem on your tooling.", { bend: i }));
        bendIssues.push("hem — dimension to the tangent, not the outside");
      } else if (ang >= OSSB_STEEP_WARN_DEG) {
        warnings.push(issue("OSSB_STEEP", "Bend " + (i + 1) + " at " + ang + " degrees: tan(angle/2) is very steep here, so the outside setback is large and extremely sensitive to the measured angle. Dimension this one to the tangent.", { bend: i }));
      }

      /* --- radius --- */
      if (!Number.isFinite(rad) || rad < 0) {
        errors.push(issue("RADIUS_NEGATIVE", "Bend " + (i + 1) + ": the inside radius cannot be negative.", { bend: i }));
      } else if (rad === 0 && ang > 0) {
        warnings.push(issue("RADIUS_ZERO", "Bend " + (i + 1) + " is set to a zero inside radius, which no press produces: air bending leaves at least the punch-tip radius, and forcing a sharper corner creases and thins the material so the neutral-axis model stops predicting. The arithmetic still runs — the allowance becomes angle x K x thickness — but treat the answer as indicative and measure a test bend.", { bend: i }));
      } else if (rad > 0 && T > 0 && fam && rad < fam.minRadiusT * T && ang > 0) {
        warnings.push(issue("RADIUS_TIGHT", "Bend " + (i + 1) + ": an inside radius of " + round(rad, r.dp) + " " + r.unit +
          " is tighter than the " + fam.minRadiusT + " x thickness (" + round(fam.minRadiusT * T, r.dp) + " " + r.unit +
          ") usually formed in " + fam.label.toLowerCase() + " without cracking. Bend across the grain and crack a coupon before you cut the job.", { bend: i }));
      }

      /* --- K for this bend --- */
      var kInfo;
      if (b.kOverride !== null && Number.isFinite(b.kOverride)) {
        kInfo = { value: b.kOverride, band: null, bandLabel: null, rt: rtRatio(rad, T), indicative: false, source: "bend override" };
        if (!(b.kOverride > K_HARD_MIN && b.kOverride < K_HARD_MAX)) {
          errors.push(issue("K_OUT_OF_BOUNDS", "Bend " + (i + 1) + ": a K-factor of " + b.kOverride + " puts the neutral axis outside the material.", { bend: i }));
        }
      } else if (r.kMode === "manual") {
        kInfo = { value: kManual, band: null, bandLabel: null, rt: rtRatio(rad, T), indicative: false, source: "entered by you" };
      } else {
        kInfo = kFromTable(r.material, rad, T);
      }

      var ba = bendAllowance(ang, rad, kInfo.value, T);
      var ossb = outsideSetback(ang, rad, T);
      var bd = bendDeduction(ang, rad, kInfo.value, T);

      if (angleOk && Number.isFinite(ang)) anyBendAngle += ang * DEG_TO_RAD;

      bends.push({
        index: i,
        number: i + 1,
        angle: ang,
        radius: rad,
        direction: b.direction,
        directionLabel: b.direction === "down" ? "Down" : "Up",
        k: kInfo.value,
        kBand: kInfo.band,
        kBandLabel: kInfo.bandLabel,
        kSource: kInfo.source,
        kIndicative: kInfo.indicative !== false,
        rt: kInfo.rt,
        neutralRadius: Number.isFinite(T) ? rad + kInfo.value * T : null,
        ba: Number.isFinite(ba) ? ba : null,
        ossb: Number.isFinite(ossb) ? ossb : null,
        bd: Number.isFinite(bd) ? bd : null,
        isHem: ang === HEM_ANGLE_DEG,
        isFlat: ang === 0,
        issues: bendIssues
      });
    }

    /* ---- legs: convert between the two conventions ---- *
       For leg j the outside dimension is longer than the tangent dimension by
       the setback of each bend touching it. A hem makes that setback
       infinite, so the conversion is impossible for the legs beside it. */
    var setbackBeside = [];
    for (j = 0; j < legCount; j++) {
      var left = (j > 0 && j - 1 < N) ? bends[j - 1] : null;
      var right = (j < N) ? bends[j] : null;
      var s = 0, infinite = false;
      if (left) { if (left.ossb === null) infinite = true; else s += left.ossb; }
      if (right) { if (right.ossb === null) infinite = true; else s += right.ossb; }
      setbackBeside.push(infinite ? null : s);
    }

    var legsOutside = [], legsTangent = [];
    for (j = 0; j < legCount; j++) {
      var given = r.legs[j];
      if (!Number.isFinite(given) || given < 0) {
        errors.push(issue("LEG_NEGATIVE", "Flange " + (j + 1) + ": a flange length cannot be negative.", { leg: j }));
        legsOutside.push(null); legsTangent.push(null);
        continue;
      }
      var sb = setbackBeside[j];
      if (sb === null) {
        /* A hem sits beside this flange: the outside dimension does not exist. */
        if (r.dimensioning === "outside") {
          errors.push(issue("HEM_NEEDS_TANGENT", "Flange " + (j + 1) + " touches a " + HEM_ANGLE_DEG +
            "-degree hem, so it has no outside dimension to work from — the outside faces are parallel and never meet. Switch this part to tangent dimensioning.", { leg: j }));
          legsOutside.push(null); legsTangent.push(null);
        } else {
          legsTangent.push(given);
          legsOutside.push(null);
        }
        continue;
      }
      if (r.dimensioning === "outside") {
        legsOutside.push(given);
        legsTangent.push(given - sb);
      } else {
        legsTangent.push(given);
        legsOutside.push(given + sb);
      }
    }

    /* ---- leg sanity: the setback can eat the whole flange ---- */
    for (j = 0; j < legCount; j++) {
      var lt = legsTangent[j];
      if (lt === null || !Number.isFinite(lt)) continue;
      if (lt < 0) {
        errors.push(issue("LEG_SHORTER_THAN_SETBACK",
          "Flange " + (j + 1) + ": the bend" + ((j > 0 && j < N) ? "s" : "") + " beside it set back " +
          round(setbackBeside[j], r.dp) + " " + r.unit + ", which is more than the whole " +
          round(r.legs[j], r.dp) + " " + r.unit + " flange — the deduction exceeds the leg, so this flange cannot exist on this radius and angle. " +
          "Either the drawing dimension is to the tangent rather than the outside, or the inside radius is too big for the flange. Nothing is developed until it is resolved.",
          { leg: j }));
      } else if (T > 0 && lt > 0 && lt < MIN_FLANGE_T_MULTIPLE * T) {
        warnings.push(issue("LEG_BELOW_MIN_FLANGE",
          "Flange " + (j + 1) + " leaves only " + round(lt, r.dp) + " " + r.unit +
          " of straight metal past the bend tangent, under the " + MIN_FLANGE_T_MULTIPLE +
          " x thickness (" + round(MIN_FLANGE_T_MULTIPLE * T, r.dp) + " " + r.unit +
          ") rule of thumb. It may not reach across the die. Check it against your die's V-opening, or form it with a narrower die or a gooseneck punch.",
          { leg: j }));
      }
      /* Radius larger than the leg: legal arithmetic, usually a drawing error. */
      var adjMax = 0;
      if (j > 0 && j - 1 < N) adjMax = Math.max(adjMax, bends[j - 1].radius);
      if (j < N) adjMax = Math.max(adjMax, bends[j].radius);
      if (adjMax > 0 && r.legs[j] > 0 && adjMax > r.legs[j]) {
        warnings.push(issue("RADIUS_EXCEEDS_LEG",
          "Flange " + (j + 1) + " is " + round(r.legs[j], r.dp) + " " + r.unit +
          " but the inside radius beside it is " + round(adjMax, r.dp) + " " + r.unit +
          " — the radius is larger than the flange, so the flange is mostly curve with little or no straight metal. The development is still arithmetically sound; check that the drawing means what you typed.",
          { leg: j }));
      }
    }

    if (N === 0 && legCount === 1 && errors.length === 0) {
      notes.push(issue("NO_BENDS", "No bends, so the blank is the strip itself: " +
        round(r.legs[0], r.dp) + " " + r.unit + ". Both dimensioning conventions trivially agree."));
    }

    /* ---- the two routes ---- */
    var sumBA = 0, sumBD = 0, sumOSSB = 0, bdFinite = true;
    for (i = 0; i < bends.length; i++) {
      if (bends[i].ba === null) { bdFinite = false; } else { sumBA += bends[i].ba; }
      if (bends[i].bd === null) { bdFinite = false; } else { sumBD += bends[i].bd; }
      if (bends[i].ossb === null) { bdFinite = false; } else { sumOSSB += bends[i].ossb; }
    }

    var outsideKnown = legsOutside.every(function (v) { return Number.isFinite(v); }) && bdFinite && legCount > 0;
    var tangentKnown = legsTangent.every(function (v) { return Number.isFinite(v); }) && legCount > 0;

    var sumOutside = outsideKnown ? sum(legsOutside) : null;
    var sumTangent = tangentKnown ? sum(legsTangent) : null;

    var flatOutside = outsideKnown ? sumOutside - sumBD : null;
    var flatTangent = tangentKnown ? sumTangent + sumBA : null;

    /* The identity check. Both routes are the same algebra re-ordered, so a
       real disagreement means a bug, not a tolerance. */
    var agree = null, routeGap = null;
    if (flatOutside !== null && flatTangent !== null) {
      routeGap = Math.abs(flatOutside - flatTangent);
      var scale = Math.max(Math.abs(flatOutside), Math.abs(flatTangent), 1);
      agree = routeGap <= Math.max(ROUTE_AGREE_ABS_TOL, ROUTE_AGREE_REL_TOL * scale);
      if (!agree) {
        errors.push(issue("ROUTES_DISAGREE",
          "The outside route and the tangent route came out " + routeGap +
          " apart on the same part. They are the same arithmetic written two ways, so they must match; the result is withheld rather than guessed."));
      }
    }

    /* Prefer whichever route the part was dimensioned in; they are equal when
       both exist, and only one exists for a hem. */
    var flat = null;
    if (r.dimensioning === "outside") flat = flatOutside !== null ? flatOutside : flatTangent;
    else flat = flatTangent !== null ? flatTangent : flatOutside;

    var hardError = errors.length > 0;
    if (hardError) flat = null;

    if (flat !== null && !(flat > 0)) {
      errors.push(issue("FLAT_NOT_POSITIVE",
        "The development comes out at " + round(flat, r.dp) + " " + r.unit +
        ", which is not a blank. The deductions add up to more than the part, so the dimensions, the radius or the dimensioning convention is wrong. No blank size is reported."));
      flat = null;
      hardError = true;
    }

    /* ---- flat-pattern layout: where the bend lines land on the blank ---- *
       Walking the blank from the leading edge: straight metal to the first
       tangent, then the bend-allowance zone, then the next straight length,
       and so on. The zone centre is the line to put over the die centre. */
    var layout = [];
    if (!hardError && tangentKnown && flat !== null) {
      var pos = 0;
      for (i = 0; i < bends.length; i++) {
        pos += legsTangent[i];
        var zStart = pos;
        pos += bends[i].ba === null ? 0 : bends[i].ba;
        var zEnd = pos;
        var centre = (zStart + zEnd) / 2;
        layout.push({
          bend: i,
          number: i + 1,
          zoneStart: zStart,
          zoneEnd: zEnd,
          zoneCentre: centre,
          fromLeadEdge: centre,
          fromTrailEdge: flat - centre,
          direction: bends[i].directionLabel,
          angle: bends[i].angle,
          radius: bends[i].radius
        });
      }
    }

    /* ---- K summary for the page ---- */
    var kValues = bends.map(function (x) { return x.k; });
    var kUniform = kValues.length > 0 && kValues.every(function (v) { return v === kValues[0]; });

    return {
      ok: !hardError,
      unit: r.unit,
      dp: r.dp,
      dimensioning: r.dimensioning,
      material: r.material,
      materialLabel: fam ? fam.label : "",
      materialNote: fam ? fam.note : "",
      thickness: T,
      resolved: r,

      k: {
        mode: r.kMode,
        manual: kManual,
        uniform: kUniform ? kValues[0] : null,
        values: kValues,
        indicative: r.kMode === "table",
        sourceNote: K_SOURCE_NOTE
      },

      bends: bends,
      legsOutside: legsOutside,
      legsTangent: legsTangent,
      setbackBeside: setbackBeside,

      totals: {
        sumOutsideLegs: sumOutside,
        sumTangentLegs: sumTangent,
        sumBA: bends.length ? sumBA : 0,
        sumBD: bdFinite && bends.length ? sumBD : null,
        sumOSSB: bdFinite && bends.length ? sumOSSB : null,
        bendCount: bends.length,
        flangeCount: legCount,
        totalTurnedDeg: bends.reduce(function (a, x) { return a + (Number.isFinite(x.angle) ? x.angle : 0); }, 0)
      },

      flat: {
        value: flat,
        outsideRoute: hardError ? null : flatOutside,
        tangentRoute: hardError ? null : flatTangent,
        agree: agree,
        routeGap: routeGap,
        route: r.dimensioning
      },

      layout: layout,
      hemPresent: hemPresent,
      sumTurnedRad: anyBendAngle,

      errors: errors,
      warnings: warnings,
      notes: notes
    };
  }

  /* ================================================================== *
   * 9. REVERSE SOLVE — what K is this press actually producing?
   * ================================================================== */

  /* Cut a strip, bend it, measure the finished legs and the strip you started
     from, and this hands back the K-factor your machine is producing.

     Both dimensioning routes are linear in K, and K appears only inside the
     bend allowance:

       flat(K) = flat(0) + K * T * SUM(bend angles in radians)

     because BA = B(R + K*T) = B*R + K*T*B, and the setback carries no K at
     all. So the solve is exact and closed-form:

       K = (measured flat - flat at K=0) / (T * SUM of bend angles in radians)

     No iteration, no guessing, and it works on a multi-bend part as a single
     best-fit K across all the bends. */
  function solveK(part, measuredFlat) {
    var r = resolve(part);
    var measured = measuredFlat === undefined || measuredFlat === null || measuredFlat === ""
      ? r.measuredFlat : num(measuredFlat, NaN);
    var errors = [], warnings = [], notes = [];

    /* Develop the same part once, at a legal probe K, to get the geometry:
       the setbacks and the leg conversion carry no K at all, so one pass is
       enough. kOverride on a bend would defeat the solve, so it is stripped —
       we are solving for one K across the part.

       K = 0 would be the natural probe, but zero is not a real neutral axis
       and compute() rightly refuses it, so we probe at a legal value and
       subtract its contribution algebraically instead:
         flat(0) = flat(Kp) - Kp * T * SUM(bend angles in radians) */
    var probeK = K_FALLBACK;
    var probePart = {
      unit: r.unit,
      thickness: r.thickness,
      material: r.material,
      kMode: "manual",
      kManual: probeK,
      dimensioning: r.dimensioning,
      legs: r.legs,
      bends: r.bends.map(function (b) { return { angle: b.angle, radius: b.radius, direction: b.direction }; })
    };
    var base = compute(probePart);

    if (base.errors.length) {
      return {
        ok: false, k: null, flatAtK0: null, sumTurnedRad: base.sumTurnedRad,
        errors: base.errors, warnings: [], notes: [],
        unit: r.unit, dp: r.dp
      };
    }

    if (!Number.isFinite(measured) || measured <= 0) {
      errors.push(issue("MEASURED_FLAT_MISSING",
        "Enter the length of the blank you actually cut for the test bend, measured before bending. Without it there is nothing to solve against."));
    }

    var T = r.thickness;
    if (!(T > 0)) {
      errors.push(issue("THICKNESS_INVALID", "Measure the thickness of the test coupon. The solve divides by it."));
    }

    var sumRad = base.sumTurnedRad;
    if (!(sumRad > 0)) {
      errors.push(issue("NO_BEND_TO_SOLVE",
        "A test coupon with no bend in it carries no information about the K-factor — the flat and the finished part are the same length whatever K is. Bend the coupon through a real angle, ideally the angle and radius the job will use."));
    }

    var flat0 = base.flat.value === null || !(T > 0) || !(sumRad > 0)
      ? base.flat.value
      : base.flat.value - probeK * T * sumRad;
    if (flat0 === null) {
      errors.push(issue("GEOMETRY_UNSOLVABLE", "The part geometry does not develop, so there is nothing to solve. Fix the flange and bend figures first."));
    }

    if (errors.length) {
      return { ok: false, k: null, flatAtK0: flat0, sumTurnedRad: sumRad, errors: errors, warnings: warnings, notes: notes, unit: r.unit, dp: r.dp };
    }

    var denom = T * sumRad;           /* > 0, both factors checked above */
    var k = (measured - flat0) / denom;

    if (!Number.isFinite(k)) {
      return {
        ok: false, k: null, flatAtK0: flat0, sumTurnedRad: sumRad,
        errors: [issue("SOLVE_FAILED", "The solve did not produce a finite K-factor. Check the measured blank length, the thickness and the bend angles.")],
        warnings: warnings, notes: notes, unit: r.unit, dp: r.dp
      };
    }

    /* Report honestly rather than clamping silently. */
    var usable = k > K_HARD_MIN && k < K_HARD_MAX;
    if (!usable) {
      errors.push(issue("K_SOLVED_IMPOSSIBLE",
        "The measurements imply K = " + round(k, DP_K) + ", which puts the neutral axis outside the material. " +
        "Something does not match: most often the measured blank is for a different part, the inside radius is not what the drawing says (measure the formed radius, not the punch), the flange dimensions are to the outside when the tool is set to tangent, or the thickness is nominal rather than measured."));
    } else if (k < K_PLAUSIBLE_MIN || k > K_PLAUSIBLE_MAX) {
      warnings.push(issue("K_SOLVED_UNUSUAL",
        "The solve gives K = " + round(k, DP_K) + ", outside the usual " + K_PLAUSIBLE_MIN + "-" + K_PLAUSIBLE_MAX +
        " window. Coining or hard bottoming can do that. So can a mis-measured radius. Repeat the test bend before you cut a batch on it."));
    }

    if (usable) {
      notes.push(issue("K_SOLVED",
        "This is the K-factor your press, die and material are producing on this bend, which is worth more than any table. " +
        "Write it on the job card with the thickness, the inside radius, the die and the angle — it is only valid for that combination."));
    }

    /* What the solved K implies, bend by bend, for the job card. */
    var solvedPart = {
      unit: r.unit, thickness: r.thickness, material: r.material,
      kMode: "manual", kManual: usable ? k : K_FALLBACK,
      dimensioning: r.dimensioning, legs: r.legs,
      bends: r.bends.map(function (b) { return { angle: b.angle, radius: b.radius, direction: b.direction }; })
    };
    var check = usable ? compute(solvedPart) : null;

    return {
      ok: usable && errors.length === 0,
      k: k,
      kRounded: round(k, DP_K),
      flatAtK0: flat0,
      measuredFlat: measured,
      sumTurnedRad: sumRad,
      sumTurnedDeg: sumRad / DEG_TO_RAD,
      /* How much the blank moves for a full 1.0 change in K, so the shop can
         see what a 0.01 error in the table is worth on THIS part. */
      flatPerUnitK: denom,
      flatPerHundredthK: denom / 100,
      check: check,
      unit: r.unit,
      dp: r.dp,
      errors: errors,
      warnings: warnings,
      notes: notes
    };
  }

  /* ================================================================== *
   * 10. EXPORT
   * ================================================================== */

  var API = {
    MM_PER_INCH: MM_PER_INCH,
    HEM_ANGLE_DEG: HEM_ANGLE_DEG,
    OSSB_STEEP_WARN_DEG: OSSB_STEEP_WARN_DEG,
    K_HARD_MIN: K_HARD_MIN,
    K_HARD_MAX: K_HARD_MAX,
    K_PLAUSIBLE_MIN: K_PLAUSIBLE_MIN,
    K_PLAUSIBLE_MAX: K_PLAUSIBLE_MAX,
    RT_SHARP_BELOW: RT_SHARP_BELOW,
    RT_GENEROUS_FROM: RT_GENEROUS_FROM,
    MIN_FLANGE_T_MULTIPLE: MIN_FLANGE_T_MULTIPLE,
    DP_MM: DP_MM,
    DP_INCH: DP_INCH,
    DP_K: DP_K,
    K_TABLE: K_TABLE,
    K_TABLE_BY_ID: K_TABLE_BY_ID,
    K_SOURCE_NOTE: K_SOURCE_NOTE,
    DEFAULT_MATERIAL: DEFAULT_MATERIAL,
    K_FALLBACK: K_FALLBACK,
    BAND_LABEL: BAND_LABEL,

    num: num,
    round: round,
    clamp: clamp,
    dpFor: dpFor,
    normaliseUnit: normaliseUnit,
    toMm: toMm,
    fromMm: fromMm,
    convertLength: convertLength,
    convertPart: convertPart,

    bendAllowance: bendAllowance,
    outsideSetback: outsideSetback,
    bendDeduction: bendDeduction,
    rtRatio: rtRatio,
    rtBand: rtBand,
    kFromTable: kFromTable,

    resolve: resolve,
    compute: compute,
    solveK: solveK
  };

  if (typeof module === "object" && module && module.exports) module.exports = API;
  if (root) root.BendEngine = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
