# Bend deduction and flat-pattern calculator for sheet metal

A single-page, offline calculator that turns a bent sheet-metal part into the flat blank you have to cut, and tells you where every bend line lands on it.

Give it the material, the measured thickness, the flange dimensions off the drawing, and each bend's angle, inside radius and direction. It returns:

- the **bend allowance** and **bend deduction** for every bend,
- the **flat-blank length** to cut, computed both ways and cross-checked,
- the **bend-line positions** along the blank, measured from each edge, to set the back gauge from,
- a **reverse solve**: give it a blank you measured and it hands back the K-factor your own press brake is producing.

It works in millimetres or inches, supports both drawing conventions (flanges dimensioned to the outside mould line, or to the bend tangent), and handles multi-bend parts with a different angle and radius on each bend.

Everything runs in the browser on your own device. No network call, no account, no upload, nothing stored. Load the page once and it works offline on a phone at the machine.

## Who it is for

Press-brake operators and sheet-metal job shops cutting blanks before bending — the people for whom getting the blank wrong means the part comes out oversize or undersize, and the sheet is scrap. It is aimed at small fabrication shops in India and the Philippines that are marking out blanks by hand or by habit rather than from CAD.

## The standard it follows

**No statute or regulation applies to cutting a blank.** This is shop arithmetic, not compliance, and nothing here should be presented to an inspector as a legal calculation.

The formulas are the standard flat-pattern development long published in engineering handbooks and used by every CAD sheet-metal module:

```
Bend allowance   BA   = angle(radians) x (R + K x T)
Outside setback  OSSB = tan(angle / 2) x (R + T)
Bend deduction   BD   = 2 x OSSB - BA

Flat blank = SUM(outside flange lengths) - SUM(BD)      dimensioned to the outside
           = SUM(flange lengths to tangent) + SUM(BA)   dimensioned to the tangent
```

where `T` is thickness, `R` is the inside bend radius, the angle is how far the material turns through (90 for a square corner, 0 for no bend, 180 for a closed hem), and `K` places the neutral axis as a fraction of the thickness out from the inside face.

The nearest formal standard on the subject is **DIN 6935, *Cold bending of flat rolled steel***, which covers bending allowances for steel flat products using its own correction factor. This tool does **not** implement DIN 6935; it implements the handbook neutral-axis (K-factor) formulation above, which is the convention CAD systems and shop tables use. Lengths convert on the international inch, **1 in = 25.4 mm exactly**.

Both of those flat-blank lines describe the same physical part, and the tool computes both on every part and checks that they agree. They must: a flange measured to the outside is longer than the same flange measured to the tangent by exactly the setback of each bend touching it, so `SUM(outside) = SUM(tangent) + 2 x SUM(OSSB)`, and substituting that into the first line gives the second. If they ever came out apart the tool withholds the answer instead of picking one. That identity is the correctness guarantee, and it is in the test suite.

## How to run it

It is a static page with no build step and no dependencies.

```sh
python3 -m http.server 8137
```

Then open `http://localhost:8137/`. Any free port works. Opening `index.html` straight from the filesystem also works, though serving it is closer to how it is deployed.

The arithmetic lives in `assets/bend.js` as a pure module with no DOM in it, so it can be exercised on its own:

```sh
node --test
```

The suite is table-driven and covers the formulas against hand arithmetic, the two-route identity on eight different parts, mm/inch equivalence, the K-factor table and bands, the reverse solve round trip, and every guard below.

## Honesty note on scope and accuracy

**The geometry is exact. The K-factor is the whole uncertainty, and no table can be right for your press.** It moves with the material and its temper, with the inside radius as a multiple of thickness, with the die's V-opening, with tonnage, with air bending versus bottoming or coining, with grain direction, and from coil to coil. Published tables disagree with each other by 0.02 to 0.05.

So the shipped table is labelled indicative, every value is overridable, and the tool includes the reverse solve precisely so you can replace it: cut a coupon, bend it on the machine and tooling that will run the job, measure it, and use the K-factor it gives you. That number beats any table. Write it on the job card with the thickness, radius, angle and die — it is only valid for that combination. This is what experienced fabricators do, and the honest answer is that there is no substitute for it.

Known limits, stated plainly:

- **Springback is not modelled.** This sizes the blank; it does not tell you how far to overbend to land on angle.
- **A zero inside radius is not a real bend.** Air bending leaves at least the punch-tip radius, and forcing a sharper corner creases and thins the material so the neutral-axis model stops predicting. The tool still computes, and says so.
- **A 180-degree hem has no outside dimension**, because the outside faces are parallel and the setback is infinite. A hem must be dimensioned to the tangent, and a closed hem crushes the inside radius enough that its allowance really should come from a test hem on your tooling.
- **Minimum flange length** is flagged against a four-times-thickness rule of thumb only. The real minimum comes from your die's V-opening.
- **Minimum inside radius** per material is a rule of thumb for bending across the grain. Crack a coupon before you cut the job.
- **Bend order, tool collision, flange access and gauging are not checked.** Nor is grain direction, nor whether the part can physically be formed in the sequence you intend. That is your judgement.
- Nothing is checked against a drawing tolerance. Prove the first part before you cut the batch.

Where a part cannot be developed honestly, the tool reports why and gives no blank length rather than a wrong one: a non-positive thickness, a negative or over-180-degree angle, a negative radius or flange, a flange count that does not match the bend count, a K-factor outside the material, a hem dimensioned to the outside, and — most usefully — a bend whose deduction exceeds the flange it sits on, which never produces a negative blank.

MIT licensed.
