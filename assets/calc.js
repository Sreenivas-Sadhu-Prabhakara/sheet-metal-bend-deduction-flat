/* Page wiring for the flat-pattern calculator.
   All of the arithmetic lives in assets/bend.js (BendEngine), which has no
   DOM in it and is exercised directly by tests/. This file only reads the
   inputs, hands them over, and paints what comes back. */
(function () {
  "use strict";

  var E = window.BendEngine;
  if (!E) return;

  /* ------------------------------------------------------------------ *
   * defaults for the first paint: a 2 mm mild-steel U-channel
   * ------------------------------------------------------------------ */
  var DEFAULT_ANGLE = 90;
  var DEFAULT_RADIUS = { mm: 2, in: 0.0787 };
  var DEFAULT_THICKNESS = { mm: 2, in: 0.0787 };

  function freshState() {
    return {
      unit: "mm",
      dimensioning: "outside",
      material: E.DEFAULT_MATERIAL,
      kMode: "table",
      legs: [30, 100, 30],
      bends: [
        { angle: DEFAULT_ANGLE, radius: 2, direction: "up" },
        { angle: DEFAULT_ANGLE, radius: 2, direction: "up" }
      ]
    };
  }

  var state = freshState();

  /* ------------------------------------------------------------------ *
   * tiny DOM helpers
   * ------------------------------------------------------------------ */
  function byId(id) { return document.getElementById(id); }
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function setText(id, text) {
    var n = byId(id);
    if (n) n.textContent = text;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  /* ------------------------------------------------------------------ *
   * formatting — Intl so thousands separators follow the reader's locale
   * ------------------------------------------------------------------ */
  var fmtCache = {};
  function formatter(dp) {
    var key = "d" + dp;
    if (!fmtCache[key]) {
      fmtCache[key] = new Intl.NumberFormat(undefined, {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp
      });
    }
    return fmtCache[key];
  }

  var DASH = "—";

  function unitLabel() { return state.unit === "in" ? "in" : "mm"; }
  function dp() { return E.dpFor(state.unit); }

  /* Nothing non-finite ever reaches the page. */
  function fmt(v, decimals) {
    if (v === null || v === undefined || typeof v !== "number" || !isFinite(v)) return DASH;
    return formatter(decimals === undefined ? dp() : decimals).format(v);
  }

  function fmtWithUnit(v) {
    if (v === null || v === undefined || typeof v !== "number" || !isFinite(v)) return DASH;
    return fmt(v) + " " + unitLabel();
  }

  function fmtK(v) {
    if (typeof v !== "number" || !isFinite(v)) return DASH;
    return new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(v);
  }

  function fmtAngle(v) {
    if (typeof v !== "number" || !isFinite(v)) return DASH;
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(v) + "°";
  }

  /* ------------------------------------------------------------------ *
   * reading the inputs
   * ------------------------------------------------------------------ */
  function raw(id) {
    var n = byId(id);
    return n ? n.value : "";
  }

  function buildPart() {
    return {
      unit: state.unit,
      thickness: raw("thickness"),
      material: state.material,
      kMode: state.kMode,
      kManual: state.kMode === "manual" ? raw("kmanual") : E.K_FALLBACK,
      dimensioning: state.dimensioning,
      legs: state.legs.slice(),
      bends: state.bends.map(function (b) {
        return { angle: b.angle, radius: b.radius, direction: b.direction };
      })
    };
  }

  /* ------------------------------------------------------------------ *
   * the flange / bend rows
   * ------------------------------------------------------------------ */
  function numberInput(attrs, value) {
    var n = document.createElement("input");
    n.type = "number";
    n.step = "any";
    n.min = "0";
    n.setAttribute("inputmode", "decimal");
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    n.value = (value === null || value === undefined) ? "" : String(value);
    return n;
  }

  function suffixed(input, suffix) {
    var wrap = el("div", "inp has-suf");
    wrap.appendChild(input);
    wrap.appendChild(el("span", "suf", suffix));
    return wrap;
  }

  function fieldWith(labelText, hintText, control) {
    var f = el("div", "field");
    var lab = el("label", null, labelText);
    if (hintText) {
      lab.appendChild(document.createTextNode(" "));
      lab.appendChild(el("span", "hint", hintText));
    }
    f.appendChild(lab);
    f.appendChild(control);
    return f;
  }

  function dimensionWord() {
    return state.dimensioning === "outside" ? "to the outside" : "to the bend tangent";
  }

  function renderRows() {
    var host = byId("rows");
    if (!host) return;
    clear(host);

    for (var i = 0; i < state.legs.length; i++) {
      var legInput = numberInput({ "data-leg": String(i), "aria-label": "Flange " + (i + 1) + " length" }, state.legs[i]);
      host.appendChild(fieldWith(
        "Flange " + (i + 1),
        dimensionWord(),
        suffixed(legInput, unitLabel())
      ));

      if (i < state.bends.length) {
        var b = state.bends[i];

        var pair = el("div", "row2");
        var angleInput = numberInput({ "data-bend": String(i), "data-key": "angle", "aria-label": "Bend " + (i + 1) + " angle" }, b.angle);
        angleInput.max = String(E.HEM_ANGLE_DEG);
        pair.appendChild(fieldWith("Angle turned", null, suffixed(angleInput, "°")));

        var radiusInput = numberInput({ "data-bend": String(i), "data-key": "radius", "aria-label": "Bend " + (i + 1) + " inside radius" }, b.radius);
        pair.appendChild(fieldWith("Inside radius", null, suffixed(radiusInput, unitLabel())));

        var group = el("div", "field");
        var lab = el("label", null, "Bend " + (i + 1));
        lab.appendChild(document.createTextNode(" "));
        lab.appendChild(el("span", "hint", "between flange " + (i + 1) + " and " + (i + 2)));
        group.appendChild(lab);
        group.appendChild(pair);

        var seg = el("div", "seg");
        seg.setAttribute("role", "group");
        seg.setAttribute("aria-label", "Bend " + (i + 1) + " direction");
        ["up", "down"].forEach(function (dir) {
          var btn = el("button", null, dir === "up" ? "Up" : "Down");
          btn.type = "button";
          btn.setAttribute("data-dir", String(i) + ":" + dir);
          btn.setAttribute("aria-pressed", b.direction === dir ? "true" : "false");
          seg.appendChild(btn);
        });
        group.appendChild(seg);

        host.appendChild(group);
      }
    }

    var del = byId("delbend");
    if (del) del.disabled = state.bends.length === 0;
  }

  /* ------------------------------------------------------------------ *
   * segmented controls
   * ------------------------------------------------------------------ */
  function paintSeg(attr, value) {
    all("[" + attr + "]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute(attr) === value ? "true" : "false");
    });
  }

  function paintUnits() {
    all(".len-suf").forEach(function (n) { n.textContent = unitLabel(); });
    setText("hdrba", "Allowance " + unitLabel());
    setText("hdrbd", "Deduction " + unitLabel());
    setText("hdrnear", "From near edge");
    setText("hdrfar", "From far edge");
  }

  /* Switching units re-expresses the same physical part. 1 in = 25.4 mm
     exactly, so this loses nothing and the blank comes out the same. */
  function convertValue(v, from, to) {
    if (v === "" || v === null || v === undefined) return v;
    var n = parseFloat(String(v));
    if (!isFinite(n)) return v;
    return E.round(E.convertLength(n, from, to), E.dpFor(to) + 2);
  }

  function switchUnit(to) {
    var from = state.unit;
    if (to === from) return;
    state.unit = to;

    state.legs = state.legs.map(function (l) { return convertValue(l, from, to); });
    state.bends = state.bends.map(function (b) {
      return { angle: b.angle, radius: convertValue(b.radius, from, to), direction: b.direction };
    });

    ["thickness", "measured"].forEach(function (id) {
      var n = byId(id);
      if (n) n.value = n.value === "" ? "" : String(convertValue(n.value, from, to));
    });

    paintSeg("data-unit", to);
    paintUnits();
    renderRows();
    recompute();
  }

  /* ------------------------------------------------------------------ *
   * messages
   * ------------------------------------------------------------------ */
  function renderMessages(hostId, result) {
    var host = byId(hostId);
    if (!host) return;
    clear(host);
    if (!result) return;

    function add(prefix, list) {
      (list || []).forEach(function (m) {
        var box = el("div", "note");
        box.appendChild(el("b", null, prefix));
        box.appendChild(document.createTextNode(" " + m.message));
        host.appendChild(box);
      });
    }

    add("Stop ·", result.errors);
    add("Check ·", result.warnings);
    add("Note ·", result.notes);
  }

  /* ------------------------------------------------------------------ *
   * the result
   * ------------------------------------------------------------------ */
  function renderResult(r) {
    /* headline */
    if (r.flat.value !== null) {
      setText("flat", fmtWithUnit(r.flat.value));
      var kBit = r.k.uniform !== null
        ? "K " + fmtK(r.k.uniform) + (r.k.indicative ? " (indicative)" : " (yours)")
        : "mixed K per bend";
      setText("flatsub",
        r.totals.bendCount + (r.totals.bendCount === 1 ? " bend" : " bends") +
        " · " + r.totals.flangeCount + " flanges · " + kBit +
        (r.flat.agree === true ? " · both dimensioning routes agree" : ""));
    } else {
      setText("flat", DASH);
      setText("flatsub", r.errors.length
        ? "Resolve the points below before cutting."
        : "Enter the part above.");
    }

    /* per-bend table */
    var body = byId("bendrows");
    clear(body);
    r.bends.forEach(function (b) {
      var tr = document.createElement("tr");
      var first = "Bend " + b.number + " · R " + fmt(b.radius);
      tr.appendChild(el("td", null, first));
      tr.appendChild(el("td", "num", fmtAngle(b.angle)));
      tr.appendChild(el("td", "num", fmt(b.ba)));
      var bdCell = el("td", "num", fmt(b.bd));
      if (typeof b.bd === "number" && b.bd < 0) bdCell.className = "num neg";
      tr.appendChild(bdCell);
      body.appendChild(tr);
    });
    if (r.bends.length === 0) {
      var none = document.createElement("tr");
      var td = el("td", null, "No bends — the blank is the strip itself.");
      td.colSpan = 4;
      none.appendChild(td);
      body.appendChild(none);
    }

    /* sums */
    setText("legslabel", state.dimensioning === "outside"
      ? "Flanges, outside dimensions"
      : "Flanges, to the tangent");
    var legsTotal = state.dimensioning === "outside" ? r.totals.sumOutsideLegs : r.totals.sumTangentLegs;
    setText("legssum", fmt(legsTotal));
    setText("basum", fmt(r.totals.sumBA));
    setText("bdsum", fmt(r.totals.sumBD));

    setText("routelabel", state.dimensioning === "outside"
      ? "Flanges − deductions"
      : "Flanges + allowances");
    setText("flatcell", r.flat.value === null ? DASH : fmtWithUnit(r.flat.value));

    /* bend lines */
    var lay = byId("layoutrows");
    clear(lay);
    if (r.layout.length) {
      r.layout.forEach(function (row) {
        var tr = document.createElement("tr");
        tr.appendChild(el("td", null, "Bend " + row.number));
        tr.appendChild(el("td", "num", fmt(row.fromLeadEdge)));
        tr.appendChild(el("td", "num", fmt(row.fromTrailEdge)));
        tr.appendChild(el("td", null, row.direction));
        lay.appendChild(tr);
      });
      var foot = document.createElement("tr");
      var fc = el("td", null, "Measured to the centre of each bend-allowance zone — the line to sit over the die centre.");
      fc.colSpan = 4;
      foot.className = "sub";
      foot.appendChild(fc);
      lay.appendChild(foot);
    } else {
      var empty = document.createElement("tr");
      var ec = el("td", null, r.flat.value === null
        ? "No bend lines until the part develops."
        : "Nothing to mark — this blank has no bends.");
      ec.colSpan = 4;
      empty.appendChild(ec);
      lay.appendChild(empty);
    }

    renderMessages("msgs", r);
  }

  /* ------------------------------------------------------------------ *
   * which K the table is handing over
   * ------------------------------------------------------------------ */
  function renderKRead(r) {
    var kfield = byId("kfield");
    var kread = byId("kread");
    if (kfield) kfield.hidden = state.kMode !== "manual";
    if (kread) kread.hidden = state.kMode !== "table";
    if (state.kMode !== "table") return;

    var fam = E.K_TABLE_BY_ID[state.material] || E.K_TABLE_BY_ID[E.DEFAULT_MATERIAL];
    var bands = r.bends.map(function (b) { return b.kBandLabel; }).filter(Boolean);
    var uniqueBand = bands.length && bands.every(function (x) { return x === bands[0]; }) ? bands[0] : null;

    setText("kband", r.k.uniform !== null ? "K " + fmtK(r.k.uniform) : "varies by bend");
    setText("knote",
      fam.label + ". " +
      (uniqueBand ? "This part's bends are in the " + uniqueBand + " band. " : "") +
      "Smallest inside radius usually formed without cracking: " + fam.minRadiusT +
      " × thickness. " + fam.note + " Indicative only — derive your own below.");
  }

  /* ------------------------------------------------------------------ *
   * the reverse solve
   * ------------------------------------------------------------------ */
  var lastSolvedK = null;

  function renderSolve() {
    var measured = raw("measured");
    var out = byId("solvedk");
    var useBtn = byId("usek");
    lastSolvedK = null;

    if (measured === "") {
      if (out) out.value = "";
      setText("flat0", DASH);
      setText("turned", DASH);
      setText("sens", DASH);
      setText("solvedcell", DASH);
      renderMessages("solvemsgs", null);
      if (useBtn) useBtn.disabled = true;
      return;
    }

    var s = E.solveK(buildPart(), measured);

    setText("flat0", s.flatAtK0 === null || s.flatAtK0 === undefined ? DASH : fmtWithUnit(s.flatAtK0));
    setText("turned", typeof s.sumTurnedDeg === "number" && isFinite(s.sumTurnedDeg) ? fmtAngle(s.sumTurnedDeg) : DASH);
    setText("sens", typeof s.flatPerHundredthK === "number" && isFinite(s.flatPerHundredthK)
      ? fmtWithUnit(s.flatPerHundredthK) : DASH);

    var shown = (typeof s.k === "number" && isFinite(s.k)) ? fmtK(s.k) : DASH;
    setText("solvedcell", shown);
    if (out) out.value = s.ok ? shown : (shown === DASH ? "" : shown + " — not usable");

    renderMessages("solvemsgs", s);

    if (s.ok && typeof s.k === "number" && isFinite(s.k)) lastSolvedK = s.k;
    if (useBtn) useBtn.disabled = lastSolvedK === null;
  }

  /* ------------------------------------------------------------------ *
   * recompute — runs on every input event
   * ------------------------------------------------------------------ */
  function recompute() {
    var r = E.compute(buildPart());
    renderKRead(r);
    renderResult(r);
    renderSolve();
  }

  /* ------------------------------------------------------------------ *
   * static content built from the engine's own tables
   * ------------------------------------------------------------------ */
  function buildMaterialSelect() {
    var sel = byId("material");
    if (!sel) return;
    clear(sel);
    E.K_TABLE.forEach(function (fam) {
      var o = document.createElement("option");
      o.value = fam.id;
      o.textContent = fam.label;
      sel.appendChild(o);
    });
    sel.value = state.material;
  }

  function buildKTable() {
    var body = byId("ktable");
    if (!body) return;
    clear(body);
    E.K_TABLE.forEach(function (fam) {
      var tr = document.createElement("tr");
      tr.appendChild(el("td", null, fam.label));
      tr.appendChild(el("td", "num", fmtK(fam.sharp)));
      tr.appendChild(el("td", "num", fmtK(fam.normal)));
      tr.appendChild(el("td", "num", fmtK(fam.generous)));
      tr.appendChild(el("td", "num", fam.minRadiusT + "×T"));
      body.appendChild(tr);
    });
  }

  /* ------------------------------------------------------------------ *
   * wiring
   * ------------------------------------------------------------------ */
  function wire() {
    /* every typed character recomputes */
    ["thickness", "kmanual", "measured"].forEach(function (id) {
      var n = byId(id);
      if (n) n.addEventListener("input", recompute);
    });

    var sel = byId("material");
    if (sel) {
      sel.addEventListener("change", function () {
        state.material = sel.value;
        recompute();
      });
    }

    /* the dynamic rows, by delegation, so adding a bend needs no re-wiring */
    var host = byId("rows");
    if (host) {
      host.addEventListener("input", function (ev) {
        var t = ev.target;
        if (!t || t.tagName !== "INPUT") return;
        var legIdx = t.getAttribute("data-leg");
        if (legIdx !== null) {
          state.legs[Number(legIdx)] = t.value;
          recompute();
          return;
        }
        var bendIdx = t.getAttribute("data-bend");
        var key = t.getAttribute("data-key");
        if (bendIdx !== null && key) {
          var b = state.bends[Number(bendIdx)];
          if (b) b[key] = t.value;
          recompute();
        }
      });

      host.addEventListener("click", function (ev) {
        var t = ev.target;
        if (!t || t.tagName !== "BUTTON") return;
        var spec = t.getAttribute("data-dir");
        if (!spec) return;
        var bits = spec.split(":");
        var idx = Number(bits[0]);
        if (!state.bends[idx]) return;
        state.bends[idx].direction = bits[1] === "down" ? "down" : "up";
        var group = t.parentNode;
        if (group) {
          all("[data-dir]").forEach(function (btn) {
            var s = btn.getAttribute("data-dir").split(":");
            if (Number(s[0]) === idx) {
              btn.setAttribute("aria-pressed", s[1] === state.bends[idx].direction ? "true" : "false");
            }
          });
        }
        recompute();
      });
    }

    all("[data-unit]").forEach(function (b) {
      b.addEventListener("click", function () { switchUnit(b.getAttribute("data-unit")); });
    });

    all("[data-dim]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.dimensioning = b.getAttribute("data-dim") === "tangent" ? "tangent" : "outside";
        paintSeg("data-dim", state.dimensioning);
        renderRows();
        recompute();
      });
    });

    all("[data-kmode]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.kMode = b.getAttribute("data-kmode") === "manual" ? "manual" : "table";
        paintSeg("data-kmode", state.kMode);
        recompute();
      });
    });

    var add = byId("addbend");
    if (add) {
      add.addEventListener("click", function () {
        var lastRadius = state.bends.length
          ? state.bends[state.bends.length - 1].radius
          : DEFAULT_RADIUS[state.unit];
        state.bends.push({ angle: DEFAULT_ANGLE, radius: lastRadius, direction: "up" });
        state.legs.push("");
        renderRows();
        recompute();
      });
    }

    var del = byId("delbend");
    if (del) {
      del.addEventListener("click", function () {
        if (!state.bends.length) return;
        state.bends.pop();
        state.legs.pop();
        renderRows();
        recompute();
      });
    }

    var useBtn = byId("usek");
    if (useBtn) {
      useBtn.addEventListener("click", function () {
        if (lastSolvedK === null) return;
        state.kMode = "manual";
        paintSeg("data-kmode", "manual");
        var n = byId("kmanual");
        if (n) n.value = String(E.round(lastSolvedK, E.DP_K));
        recompute();
      });
    }

    var printBtn = byId("print");
    if (printBtn) printBtn.addEventListener("click", function () { window.print(); });

    var resetBtn = byId("reset");
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        ["thickness", "kmanual", "measured"].forEach(function (id) {
          var n = byId(id);
          if (n) n.value = "";
        });
        state = {
          unit: "mm",
          dimensioning: "outside",
          material: E.DEFAULT_MATERIAL,
          kMode: "table",
          legs: ["", ""],
          bends: [{ angle: "", radius: "", direction: "up" }]
        };
        var mat = byId("material");
        if (mat) mat.value = state.material;
        paintSeg("data-unit", state.unit);
        paintSeg("data-dim", state.dimensioning);
        paintSeg("data-kmode", state.kMode);
        paintUnits();
        renderRows();
        recompute();
      });
    }
  }

  /* ------------------------------------------------------------------ *
   * start
   * ------------------------------------------------------------------ */
  buildMaterialSelect();
  buildKTable();
  paintSeg("data-unit", state.unit);
  paintSeg("data-dim", state.dimensioning);
  paintSeg("data-kmode", state.kMode);
  paintUnits();
  renderRows();
  wire();
  var thick = byId("thickness");
  if (thick && thick.value === "") thick.value = String(DEFAULT_THICKNESS[state.unit]);
  recompute();
})();
