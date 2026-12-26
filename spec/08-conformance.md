# 08 — Fixtures and conformance checks

*Status: **Reference** — describes the `testdata/` formats and the checks that consume
them. Update it when those change. See SPEC.md.*

## `testdata/conformance/<case>/`

- `config.yaml` — a v2 config. Every conformance config pins `simulation.startDate`, so
  runs are reproducible whatever the current month.
- `expected.csv` — the exact CSV the engine must produce (chapter 05 format).
- `manifest.yaml` — metadata:

```yaml
description: what this case exercises
normative: true          # false = informative only (do not gate CI on it)
optimize: false          # run with the optimizer enabled?
tolerance: 0.01          # max |actual − expected| per numeric cell; notes/dates exact
expectedMetrics: […]     # optional: per-scenario key-figure, emergency-fund and
                         # optimization metrics (rounded to 4 decimals; compare
                         # within 0.01; `keyFigures.lowestCashDate` exactly).
                         # Metrics reflect the FINAL forecast — after optimizer
                         # adjustments. The `floor` of every converged
                         # optimization held to the emergency fund is that
                         # forecast's emergency-fund target (chapter 04 §7).
expectedComparisons: […] # optional: differences and break-even months for named
                         # ordered pairs (chapter 04 §9); see below.
earliest: […]            # optional: earliest-month questions and their answers
                         # (chapter 04 §11); see below.
breakingPoints: […]      # optional: breaking-point questions and answers
                         # (chapter 04 §14); see below.
breakingPointTargets: […] # optional: each scenario's assumptions and their
                         # ranking searches (chapter 04 §14); see below.
shockSizeTargets: […]    # optional: each scenario's searchable shock sizes
                         # (chapter 04 §14, "Shock sizes"); see below.
worstTimings: […]        # optional: worst-timing questions and their answers
                         # (chapter 04 §15); see below.
```

An `expectedMetrics` entry may also pin the scenario's guardrail results (chapter 04
§10) under `guardrails`: the complete list, in the plan's order, each with its `name`,
`kind` and `result` exactly, `firstBreachDate` and `tightestDate` exactly (absent where
the result has none), and `margin` within 0.01. A `debtFree` gives `marginMonths`
exactly where it has a cleared month and `owed` within 0.01 where it breaks, and no
`margin`. An entry without `guardrails` does not check them.

```yaml
expectedMetrics:
  - scenario: dips
    guardrails:
      - {name: Cushion, kind: cashFloor, result: breaks,
         firstBreachDate: "2025-02", tightestDate: "2025-03", margin: -300.00}
      - {name: After the plan, kind: cashFloor, result: doesNotApply}
```

When the plan sets an inflation rate, an `expectedMetrics` entry may also pin the
scenario in today's dollars (chapter 04 §12) under `todaysDollars`, with the same keys
and rules as the entry itself: `keyFigures`, `emergencyFund`, `guardrails` and
`optimizations`, read from the today's-dollars reading.

```yaml
expectedMetrics:
  - scenario: grows
    keyFigures: {…}
    todaysDollars:
      keyFigures: {lowestCash: 24271.08, lowestCashDate: "2028-01", …}
      guardrails:
        - {name: Cushion, kind: cashFloor, result: holds, tightestDate: "2027-06", margin: 4383.50}
```

An `expectedMetrics` entry's `keyFigures` may also pin `endingNetWorth` (chapter 04 §8),
within 0.01; an entry without it does not check it.

When the plan has shocks, an `expectedMetrics` entry may also pin the scenario's shocked
paths (chapter 04 §13) under `shocks`: the complete list, in the plan's order, each with
the shock's `name` exactly, and `keyFigures` and `guardrails` by the rules above.
`unreached` lists the positions of the effects that reach nothing on the path, exactly,
and is left out when there are none. Under `todaysDollars`, `shocks` pins the shocked
paths in today's dollars by the same rules. An entry without `shocks` does not check
them. The case is run with its shocks, and `expected.csv` is what the plan gives
without them, since the CSV carries no shocked path (chapter 05).

```yaml
expectedMetrics:
  - scenario: owner
    shocks:
      - name: Pay stops
        keyFigures: {lowestCash: -700.00, lowestCashDate: "2026-06", …}
        guardrails:
          - {name: Cushion, kind: cashFloor, result: breaks,
             firstBreachDate: "2026-05", tightestDate: "2026-06", margin: -5700.00}
      - name: Flat brokerage
        keyFigures: {…}
        guardrails: […]
        unreached: [0]
```

An `expectedComparisons` entry pins one ordered pair, `scenario` minus `against`, for
`cash` and for `total`, and may also pin `netWorth` the same way:

```yaml
expectedComparisons:
  - scenario: take the course
    against: stay employed
    cash:
      breakEven:                 # exact, in order; [] when the lead never changes
        - {date: "2025-05", leader: take the course}
      endingDifference: -500.00  # the last month's difference, within 0.01
    total:
      breakEven: []
      endingDifference: -2900.00
    netWorth:                    # optional
      breakEven:
        - {date: "2025-09", leader: stay employed}
      endingDifference: -1200.00
```

Beyond what the entry states, every month's difference must equal the difference of that
pair's `expected.csv` columns, within the case's `tolerance` for each of the two cells.
When `expected.csv` has today's-dollars columns, the pair's comparison in today's
dollars must also have the same break-even months as the nominal one, and every
month's difference must equal the difference of those columns by the same rule. The
columns are found by the number of series a scenario has: two, or six when the plan
lists an asset (chapter 05). `expected.csv` itself carries no comparison columns. A
`netWorth` pin is checked for its break-even months, in both readings, and its ending
difference; when `expected.csv` has net-worth columns (a plan with an asset), every
month's difference is also checked against them, in both readings.

An `earliest` entry asks one question of the case's plan, run as the manifest says,
and pins its whole answer (chapter 02, Results JSON, `earliest`). `month` is absent when
no month works. `configured`, `month`, `works` and `holds` are compared exactly, and
`decidedBy` and `atEarliest` (absent where the answer has none) by the rule for
`guardrails` above. The guardrails are given in the plan's order.

```yaml
earliest:
  - ask: {scenario: buy the car, entry: common.loans.0, field: startDate,
          from: "2026-01", to: "2028-08", guardrails: [Cushion, Car gone by 2028-06]}
    configured: "2027-01"
    month: "2026-03"
    works: [{from: "2026-03", to: "2026-08"}, {from: "2027-05", to: "2027-06"}, …]
    holds:
      - {name: Cushion, months: [{from: "2026-03", to: "2026-08"}, …]}
      - {name: Car gone by 2028-06, months: [{from: "2026-01", to: "2028-05"}]}
    decidedBy:
      - {name: Cushion, kind: cashFloor, result: breaks,
         firstBreachDate: "2028-04", tightestDate: "2028-04", margin: -7.75}
    atEarliest: […]
```

A `breakingPoints` entry gives an `ask` with the options of chapter 02 and a
`want` with its expected `configured`, `outcome`, and the `value`, `distance`,
`percent`, `start` and `firstBreachDate` that apply. Use an `error` in place of `want` for a refused
question. The check compares the answer exactly and verifies that asking it leaves
the forecast and downloads intact.

A `breakingPointTargets` entry names a `scenario` and gives its complete
`targets` list as Results JSON reports it (chapter 02), compared exactly: each
target's `id`, `name`, `kind`, `value`, and its `ranking` (`limit`, `increment`)
or `notRanked` reason.

```yaml
breakingPointTargets:
  - scenario: As planned
    targets:
      - {id: event-1, name: Pay, kind: eventAmount, value: 5000,
         ranking: {limit: 0, increment: 50}}
      - {id: cash, name: Cash interest rate, kind: cashRate, value: 0,
         notRanked: "The cash interest rate is already 0%, the lowest it can go."}
```

A `shockSizeTargets` entry names a `scenario` and gives its complete `targets`
list in the same way, each with its `id`, `shock`, `effect`, `kind`, `size`,
`value`, `start` and `measuresDistance`. A scenario with none is pinned as an
empty list, which matches the list being absent.

A `worstTimings` entry gives an `ask` with the options of chapter 02 and the answer's
`configured`, `breaks`, `worst`, `worstMonths` and `mildest`, compared exactly.
`months` lists the start months whose whole outcome is pinned: `startDate` and
`breachMonths` exactly, and the rest by the rule for `guardrails` above; it need not
list every month of the range. `todaysDollars` repeats `worst`, `worstMonths`, `mildest`
and `months` for the today's-dollars reading, and is required when the plan has one.
Use an `error` in place of the answer for a refused question.

```yaml
worstTimings:
  - ask: {scenario: Working, shock: Bill, guardrail: Cushion, from: "2026-01", to: "2027-12"}
    configured: "2026-06"
    breaks: [{from: "2026-01", to: "2027-12"}]
    worst: "2027-01"
    worstMonths: [{from: "2027-01", to: "2027-01"}]
    mildest: "2026-12"
    months:
      - {startDate: "2027-01", breachMonths: 12, name: Cushion, kind: cashFloor, result: breaks,
         firstBreachDate: "2027-01", tightestDate: "2027-01", margin: -1100}
    todaysDollars: {worst: "2026-01", worstMonths: […], mildest: "2027-12", months: […]}
```

Beyond what the entry states, every start month of the range is written into the plan
as the shock's `startDate`, and the shocked path that plan reports must have exactly the
outcome the answer gives for that month, in each reading. Asking must leave the rest of
the results and the CSV as they are.

Every cell other than the date and a scenario's notes is numeric. A case passes when
every numeric cell matches within `tolerance` (compare parsed values, not strings), and
all dates, headers, and note strings match exactly. Tolerances absorb float64 formatting edge cases, not semantic slack.

## `testdata/problems/<case>/`

What validation reports is specified too (chapter 02, "Problems JSON"; the rules are
chapter 03's), and these cases pin it. A case here is a config that is *not* sound:

- `config.yaml` — a v2 config that breaks rules or raises warnings. It pins
  `simulation.startDate` like any other fixture.
- `expected.yaml` — a `description`, and `problems`: every problem the config raises,
  each with its `level`, `path`, `where` and `message`, in the order the engine reports
  them. The list is complete: a problem it leaves out is a failure, as is one it adds.

A case passes when the engine reports exactly that list, and the WASM build's answer
is byte-identical to the native one.

## Changing a fixture

Fixtures are the enforcement mechanism for chapters 03–05 and the problems of chapter
02, so a failing one is your bug
until proven otherwise. Never edit a fixture to make failing code pass.

Changing one is legitimate in exactly one situation: a **deliberate change to specified
behavior**. That is a spec change, and it lands as one — the chapter edit and the fixture
edit in the same commit, called out in the commit message. If a fixture instead looks
like it contradicts chapters 03–05 as written, stop and raise it rather than picking a
side.

## The checks

| Check | Where | What it asserts |
|---|---|---|
| Conformance | `TestConformance` (`conformance/`) | Each normative case reproduces `expected.csv` under its manifest rules. |
| Problems | `TestProblems` (`conformance/`) | Each `testdata/problems` case raises exactly the problems its `expected.yaml` lists, natively and, when `node` is present, byte-identically from the wasm module. |
| Growth that changes nothing | `TestGrowthThatChangesNothingLeavesEveryCaseAlone` (`conformance/`) | Every case without growth of its own gives exactly the same results and CSV with `growth: inflation` at a rate that is absent or 0 (chapter 03, Growth). With an inflation rate of 3.0 and `growth: 0` beside every amount and escrow, it gives the same nominal results, and its CSV is the same with the today's-dollars columns (chapter 05) left out. |
| Native ↔ WASM parity | `TestNativeWASMParity` (`conformance/`) | For every conformance config, the native and WASM results JSON are byte-identical, and so are the results of each question its manifest pins in `earliest`, `breakingPoints` and `worstTimings`. Runs the wasm module under Node; self-skips when `node` is absent. |
| Unfused arithmetic | `TestNoFusedArithmetic` (`conformance/`) | An arm64 build of the engine, config, app and render packages has no instruction that multiplies and adds with one rounding (chapter 02, Determinism). It cross-compiles, so it checks the same thing on any machine. |
| Static bundle | `TestStaticBundle` (`conformance/`) | The web build produces a standalone `dist/`: relative URLs throughout and a content-hashed engine (chapter 02). Self-skips when `web/dist` is not built. |
| Distribution | `web/scripts/check-dist.mjs` (`make dist`) | `dist/` holds the real engine, the icons and link-preview card, the 404 page, and the license notices. |
| Browser | `web/e2e/` (Playwright; `make test-browser`, `make test-webkit`) | The production build, under the production CSP, loads the real engine, runs a forecast and both downloads, survives denied storage, and never scrolls sideways on a 360 px phone or an iPhone. Tests tagged `@smoke` also run against the live site after each deploy. |

The fixtures are integration nets, not a substitute for unit coverage: engine internals
(amortization, event scheduling, investment ordering, optimizer bisection) carry their
own tests, and new engine behavior starts with a failing one that cites the chapter 04
section it encodes.
