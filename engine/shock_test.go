package engine

import (
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/iwvelando/moneypath/config"
)

// retirementPlan is the evidence plan of the R09.1 decision (#58): forty
// years with a salary until 2040, a mortgage, a 401k drawn from 2041 and a
// brokerage account that funds loan payoffs.
const retirementPlan = `version: 2
simulation:
  startDate: 2026-01
  endDate: 2065-12
  startingCash: 40000.00
  cashInterestRate: 3.0
  inflationRate: 3.0
guardrails:
  - name: Cushion
    kind: cashFloor
    amount: 20000.00
    growth: inflation
  - name: 401k lasts
    kind: lasts
    investments: [401k]
  - name: Mortgage gone by retirement
    kind: debtFree
    startDate: 2041-01
    loans: [Mortgage]
common:
  events:
    - name: Salary
      amount: 7800.00
      growth: 3.5
      endDate: 2040-12
    - name: Living costs
      amount: -4300.00
      growth: inflation
    - name: Social Security
      amount: 2600.00
      growth: inflation
      startDate: 2047-01
  loans:
    - name: Mortgage
      asset: House
      principal: 360000.00
      interestRate: 5.5
      term: 300
      startDate: 2014-01
      escrow: 550.00
      escrowGrowth: inflation
  investments:
    - name: 401k
      startingValue: 420000.00
      annualReturnRate: 6.5
      withdrawalTaxRate: 15.0
      contributions:
        - amount: 1800.00
          growth: 3.5
          endDate: 2040-12
      withdrawals:
        - amount: 4200.00
          growth: inflation
          startDate: 2041-01
    - name: Brokerage
      startingValue: 60000.00
      annualReturnRate: 6.0
      taxRate: 10.0
      withdrawalTaxRate: 15.0
      contributionsFromCash: true
      fundLoanPayoffs: true
      contributions:
        - amount: 600.00
          endDate: 2040-12
  assets:
    - name: House
      value: 520000.00
      appreciation: inflation
scenarios:
  - name: as planned
`

// withShocks puts a shocks list into a plan, before its common section.
func withShocks(doc, shocks string) string {
	return strings.Replace(doc, "common:\n", "shocks:\n"+shocks+"common:\n", 1)
}

// runShocked runs a plan with its shocks laid over every scenario.
func runShocked(t *testing.T, doc string, opts Options) *Result {
	t.Helper()
	opts.Shocks = true
	res, err := Run(loadConfig(t, doc), opts)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func guardrailNamed(t *testing.T, results []GuardrailResult, name string) GuardrailResult {
	t.Helper()
	for _, g := range results {
		if g.Name == name {
			return g
		}
	}
	t.Fatalf("no guardrail %q in %+v", name, results)
	return GuardrailResult{}
}

// The acceptance figures of R09.2 (#59), from the R09.1 evaluator: each shock
// on the evidence plan, with the guardrail it breaks, if any, and the ending
// total. Every other guardrail holds.
func TestShocksOnTheEvidencePlan(t *testing.T) {
	const jobLoss = `      - kind: events
        events: [Salary]
        contributions: [401k, Brokerage]
        percent: -100
        months: 12
`
	cases := []struct {
		name, effects, start string
		breaks               string
		firstBreach          string
		tightest             string
		margin               float64
		endingTotal          float64
	}{
		{"job lost, contributions stopped", jobLoss, "2030-01", "Cushion", "2030-06", "2030-12", -51888.47, 4580000.05},
		{"job lost, contributions go on", strings.Replace(jobLoss, "        contributions: [401k, Brokerage]\n", "", 1), "2030-01", "Cushion", "2030-05", "2030-12", -59133.92, 4856581.66},
		{"job lost later", jobLoss, "2039-01", "", "", "", 0, 4636512.66},
		{"a fall at retirement", "      - {kind: marketFall, drop: 35}\n", "2041-01", "401k lasts", "2062-06", "", 0, 1878458.23},
		{"a fall early on", "      - {kind: marketFall, drop: 35}\n", "2031-01", "", "", "", 0, 2565823.50},
		{"five years at -5 %", "      - {kind: returns, annualReturnRate: -5, months: 60}\n", "2041-01", "401k lasts", "2060-07", "", 0, 1568446.29},
		{"five flat years", "      - {kind: returns, annualReturnRate: 0, months: 60}\n", "2041-01", "", "", "", 0, 2739207.32},
		{"a recession", "      - {kind: marketFall, drop: 35}\n" + strings.Replace(jobLoss, "months: 12", "months: 9", 1) +
			"      - {kind: returns, annualReturnRate: 0, months: 24}\n", "2040-01", "401k lasts", "2058-07", "", 0, 1038625.36},
		{"a new roof", "      - {kind: cost, amount: -40000.00}\n", "2034-06", "", "", "", 0, 5058992.84},
	}
	var shocks strings.Builder
	for _, tc := range cases {
		shocks.WriteString("  - name: " + tc.name + "\n    startDate: " + tc.start + "\n    effects:\n" + tc.effects)
	}
	res := runShocked(t, withShocks(retirementPlan, shocks.String()), Options{})
	sr := res.Scenarios[0]
	if got := sr.KeyFigures.EndingTotal; math.Abs(got-5161784.08) > 0.005 {
		t.Errorf("unshocked ending total = %.2f, want 5161784.08", got)
	}
	for _, g := range sr.Guardrails {
		if g.Result != GuardrailHolds {
			t.Errorf("unshocked, %s %s", g.Name, g.Result)
		}
	}
	if len(sr.Shocks) != len(cases) {
		t.Fatalf("%d shocks reported, want %d", len(sr.Shocks), len(cases))
	}
	for i, tc := range cases {
		sh := sr.Shocks[i]
		if sh.Name != tc.name {
			t.Errorf("shock %d is %q, want %q", i, sh.Name, tc.name)
		}
		if got := sh.Path.KeyFigures.EndingTotal; math.Abs(got-tc.endingTotal) > 0.005 {
			t.Errorf("%s: ending total = %.2f, want %.2f", tc.name, got, tc.endingTotal)
		}
		if len(sh.Unreached) != 0 {
			t.Errorf("%s: unreached %v", tc.name, sh.Unreached)
		}
		for _, g := range sh.Path.Guardrails {
			if g.Name != tc.breaks {
				if g.Result != GuardrailHolds {
					t.Errorf("%s: %s %s, want it to hold", tc.name, g.Name, g.Result)
				}
				continue
			}
			if g.Result != GuardrailBreaks || g.FirstBreach.String() != tc.firstBreach {
				t.Errorf("%s: %s %s from %s, want it to break from %s", tc.name, g.Name, g.Result, g.FirstBreach, tc.firstBreach)
			}
			if tc.tightest != "" && (g.Tightest.String() != tc.tightest || math.Abs(g.Margin-tc.margin) > 0.005) {
				t.Errorf("%s: %s tightest %s at %.2f, want %s at %.2f", tc.name, g.Name, g.Tightest, g.Margin, tc.tightest, tc.margin)
			}
		}
	}
}

// R09.2 (#59), on examples/choices.yaml: a job loss naming both incomes
// stops the one each path has, so no path reports it as reaching nothing.
func TestAShockReachesTheEntriesEachPathHas(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "examples", "choices.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	doc := strings.Replace(string(data), "\n# The baseline:", `
shocks:
  - name: Lose my job
    startDate: 2028-01
    effects:
      - kind: events
        events: [Salary, Freelance income]
        contributions: [Brokerage]
        percent: -100
        months: 6

# The baseline:`, 1)
	if !strings.Contains(doc, "Lose my job") {
		t.Fatal("the example changed; place the shock again")
	}
	res := runShocked(t, doc, Options{})
	byName := map[string]*ScenarioResult{}
	for _, sr := range res.Scenarios {
		byName[sr.Name] = sr
		if len(sr.Shocks) != 1 || len(sr.Shocks[0].Unreached) != 0 {
			t.Errorf("%s: shocks %+v, want one that reaches the path", sr.Name, sr.Shocks)
		}
	}
	cushion := guardrailNamed(t, byName["as we are"].Shocks[0].Path.Guardrails, "Cushion")
	if cushion.Result != GuardrailBreaks || cushion.FirstBreach.String() != "2028-02" ||
		cushion.Tightest.String() != "2028-06" || math.Abs(cushion.Margin+22473.90) > 0.005 {
		t.Errorf("as we are: Cushion %+v, want a break from 2028-02, tightest 2028-06 at -22473.90", cushion)
	}
	for _, g := range byName["sell"].Shocks[0].Path.Guardrails {
		if was := guardrailNamed(t, byName["sell"].Guardrails, g.Name); g.Result != was.Result {
			t.Errorf("sell: %s %s shocked, %s unshocked", g.Name, g.Result, was.Result)
		}
	}
	was := guardrailNamed(t, byName["sell and freelance"].Guardrails, "Cushion")
	now := guardrailNamed(t, byName["sell and freelance"].Shocks[0].Path.Guardrails, "Cushion")
	if was.FirstBreach.String() != "2027-02" || now.FirstBreach != was.FirstBreach {
		t.Errorf("sell and freelance: Cushion first breach %s shocked, %s unshocked, want 2027-02 for both", now.FirstBreach, was.FirstBreach)
	}
}

// sameSeries reports whether two paths record the same bits in months
// [0, upTo) of every series a shock can move.
func sameSeries(a, b *ScenarioResult, upTo int) bool {
	for _, pair := range [][2][]float64{
		{a.Liquid, b.Liquid}, {a.Total, b.Total}, {a.Assets, b.Assets},
		{a.Liabilities, b.Liabilities}, {a.NetWorth, b.NetWorth}, {a.Equity, b.Equity},
	} {
		for i := 0; i < upTo && i < len(pair[0]); i++ {
			if math.Float64bits(pair[0][i]) != math.Float64bits(pair[1][i]) {
				return false
			}
		}
	}
	for name, s := range a.Holdings {
		for i := 0; i < upTo && i < len(s); i++ {
			if math.Float64bits(s[i]) != math.Float64bits(b.Holdings[name][i]) {
				return false
			}
		}
	}
	return true
}

// Spec chapter 04 §13: a shocked path is the scenario to the bit before its
// start month, and a shock of nothing is the scenario in every month. A drop
// and a cost of 0 are refused by validation, so they are set after it.
func TestAShockChangesNothingBeforeItStartsAndNothingIsNothing(t *testing.T) {
	doc := withShocks(retirementPlan, `  - name: fall
    startDate: 2041-01
    effects:
      - {kind: marketFall, drop: 35, assets: [House]}
  - name: pay
    startDate: 2030-01
    effects:
      - {kind: events, events: [Salary, Living costs, Social Security], contributions: [401k, Brokerage], percent: -40, months: 12}
  - name: returns
    startDate: 2033-01
    effects:
      - {kind: returns, annualReturnRate: -20, months: 30}
  - name: cost
    startDate: 2034-06
    effects:
      - {kind: cost, amount: -40000.00, growth: inflation, months: 5}
`)
	cfg := loadConfig(t, doc)
	res, err := Run(cfg, Options{Shocks: true})
	if err != nil {
		t.Fatal(err)
	}
	sr := res.Scenarios[0]
	for _, sh := range sr.Shocks {
		s := cfg.Shocks[0].ResolvedStart
		for _, c := range cfg.Shocks {
			if c.Name == sh.Name {
				s = c.ResolvedStart
			}
		}
		upTo := int(s - res.Start)
		if !sameSeries(sh.Path, sr, upTo) {
			t.Errorf("%s: a month before %s differs from the scenario", sh.Name, s)
		}
		if sameSeries(sh.Path, sr, len(sr.Liquid)) {
			t.Errorf("%s: the shock changed nothing", sh.Name)
		}
	}

	// The same shocks, of nothing.
	cfg.Shocks[0].Effects[0].Drop = new(float64)
	*cfg.Shocks[1].Effects[0].Percent = 0
	*cfg.Shocks[2].Effects[0].AnnualReturnRate = 6.5
	cfg.Shocks[2].Effects[0].Investments = []string{"401k"}
	*cfg.Shocks[3].Effects[0].Amount = 0
	res, err = Run(cfg, Options{Shocks: true})
	if err != nil {
		t.Fatal(err)
	}
	sr = res.Scenarios[0]
	for _, sh := range sr.Shocks {
		if !sameSeries(sh.Path, sr, len(sr.Liquid)) {
			t.Errorf("%s of nothing: some month differs from the scenario", sh.Name)
		}
		if !reflect.DeepEqual(sh.Path.Guardrails, sr.Guardrails) || sh.Path.KeyFigures != sr.KeyFigures {
			t.Errorf("%s of nothing: results differ from the scenario", sh.Name)
		}
	}
}

// Spec chapter 04 §13: a fall reaches an asset held in its month, so a later
// sale gets the lower price, and not one bought after it.
func TestAFallReachesTheAssetsHeldThen(t *testing.T) {
	doc := `version: 2
simulation: {startDate: 2026-01, endDate: 2026-12, startingCash: 0}
shocks:
  - name: crash
    startDate: 2026-04
    effects:
      - {kind: marketFall, drop: 25, assets: [Flat, Car, Boat, Van]}
common:
  assets:
    - {name: Flat, value: 100000, sellDate: 2026-08, sellCosts: 2}
    - {name: Car, value: 20000, startDate: 2026-05}
    - {name: Boat, value: 8000, sellDate: 2026-04}
    - {name: Van, value: 4000, sellDate: 2026-03}
scenarios:
  - name: a
`
	res := runShocked(t, doc, Options{})
	sr := res.Scenarios[0]
	path := sr.Shocks[0].Path
	idx := func(m string) int {
		month, err := config.ParseMonth(m)
		if err != nil {
			t.Fatal(err)
		}
		return int(month - res.Start)
	}
	// April on: the flat at 75,000 until its sale, the car not yet bought.
	if got, want := path.Assets[idx("2026-04")], 75000.0; got != want {
		t.Errorf("assets in 2026-04 = %.2f, want %.2f", got, want)
	}
	if got, want := path.Assets[idx("2026-05")], 75000.0+20000; got != want {
		t.Errorf("assets in 2026-05 = %.2f, want %.2f, the car at its written value", got, want)
	}
	// The flat sells in August for 75,000 less 2 %; the boat sold in the
	// fall's month for 6,000; the van, sold before, at its written value.
	if got, want := path.Liquid[idx("2026-12")], 75000*0.98+6000+4000; math.Abs(got-want) > 1e-9 {
		t.Errorf("cash at the end = %.2f, want %.2f", got, want)
	}
	if got, want := sr.Liquid[idx("2026-12")], 100000*0.98+8000+4000; math.Abs(got-want) > 1e-9 {
		t.Errorf("unshocked cash at the end = %.2f, want %.2f", got, want)
	}
}

// Spec chapter 04 §13: with the optimizer, a shocked path keeps the values
// the optimizer chose for the scenario and is not optimized again.
func TestAShockedPathIsThePlanAsRun(t *testing.T) {
	doc := `version: 2
simulation: {startDate: 2026-01, endDate: 2027-12, startingCash: 10000}
recommendations: {emergencyFundMonths: 1}
shocks:
  - name: nothing
    effects:
      - {kind: events, events: [Fun], percent: 0, months: 24}
  - name: pay cut
    startDate: 2026-06
    effects:
      - {kind: events, events: [Pay], percent: -50, months: 3}
common:
  events:
    - {name: Pay, amount: 3000}
    - {name: Rent, amount: -2000}
scenarios:
  - name: a
    events:
      - name: Fun
        amount: -100
        optimize: {field: amount, min: -2000, max: 0}
`
	cfg := loadConfig(t, doc)
	res, err := Run(cfg, Options{Optimize: true, Shocks: true})
	if err != nil {
		t.Fatal(err)
	}
	sr := res.Scenarios[0]
	if len(sr.Optimizations) != 1 || sr.Optimizations[0].Value == -100 {
		t.Fatalf("the optimizer chose nothing: %+v", sr.Optimizations)
	}
	if !sameSeries(sr.Shocks[0].Path, sr, len(sr.Liquid)) {
		t.Error("a shock of nothing differs from the optimized scenario")
	}
	cut := sr.Shocks[1].Path
	if cut.Optimizations != nil || cut.EmergencyFund != nil {
		t.Errorf("a shocked path reports an optimization or an emergency fund: %+v %+v", cut.Optimizations, cut.EmergencyFund)
	}
	if got, want := cut.Liquid[len(cut.Liquid)-1]-sr.Liquid[len(sr.Liquid)-1], -4500.0; math.Abs(got-want) > 1e-9 {
		t.Errorf("the pay cut moves ending cash by %.2f, want %.2f", got, want)
	}
}

// Spec chapter 04 §13: inactive scenarios are not shocked; a plan without
// guardrails still reports a shocked path's key figures; a shock that starts
// before or after the plan runs; and without the option, or without shocks,
// nothing is shocked.
func TestShocksOnEveryKindOfPlan(t *testing.T) {
	doc := `version: 2
simulation: {startDate: 2026-01, endDate: 2026-12, startingCash: 1000}
shocks:
  - name: early
    startDate: 2025-06
    effects:
      - {kind: events, events: [Pay], percent: -100, months: 9}
      - {kind: marketFall, drop: 50}
  - name: late
    startDate: 2027-01
    effects:
      - {kind: cost, amount: -100}
common:
  events:
    - {name: Pay, amount: 100}
  investments:
    - {name: Fund, startingValue: 1000}
scenarios:
  - name: a
  - name: off
    active: false
`
	res := runShocked(t, doc, Options{})
	if len(res.Scenarios) != 1 {
		t.Fatalf("%d scenarios, want the active one", len(res.Scenarios))
	}
	sr := res.Scenarios[0]
	if len(sr.Shocks) != 2 {
		t.Fatalf("%d shocks, want 2", len(sr.Shocks))
	}
	early, late := sr.Shocks[0].Path, sr.Shocks[1].Path
	if early.Guardrails != nil {
		t.Errorf("guardrails reported in a plan without them: %+v", early.Guardrails)
	}
	// Pay stops for 2026-01 through 2026-02, and the fall never happens.
	if got, want := early.KeyFigures.EndingTotal, sr.KeyFigures.EndingTotal-200; math.Abs(got-want) > 1e-9 {
		t.Errorf("early: ending total %.2f, want %.2f", got, want)
	}
	if !sameSeries(late, sr, len(sr.Liquid)) {
		t.Error("late: a shock after the plan changed it")
	}
	plain, err := Run(loadConfig(t, doc), Options{})
	if err != nil {
		t.Fatal(err)
	}
	if plain.Scenarios[0].Shocks != nil {
		t.Error("shocks laid over a run that did not ask for them")
	}
	none := runShocked(t, strings.Replace(doc, "shocks:", "unused:", 1), Options{})
	if none.Scenarios[0].Shocks != nil {
		t.Error("a plan without shocks reports some")
	}
}

// Spec chapter 04 §13: an effect that reaches nothing on a path is listed by
// its position, and a cost always reaches a path.
func TestAnEffectThatReachesNothingIsListed(t *testing.T) {
	doc := `version: 2
simulation: {startDate: 2026-01, endDate: 2026-12, startingCash: 1000}
shocks:
  - name: s
    effects:
      - {kind: cost, amount: -1}
      - {kind: returns, annualReturnRate: 0, months: 3}
      - {kind: events, events: [Bonus], percent: -100, months: 3}
      - {kind: marketFall, drop: 10, investments: [IRA], assets: [Car]}
scenarios:
  - name: bare
  - name: full
    events: [{name: Bonus, amount: 1}]
    investments: [{name: IRA, startingValue: 1}]
  - name: car
    assets: [{name: Car, value: 1}]
`
	res := runShocked(t, doc, Options{})
	for i, want := range [][]int{{1, 2, 3}, nil, {1, 2}} {
		if got := res.Scenarios[i].Shocks[0].Unreached; !reflect.DeepEqual(got, want) {
			t.Errorf("%s: unreached %v, want %v", res.Scenarios[i].Name, got, want)
		}
	}
}
