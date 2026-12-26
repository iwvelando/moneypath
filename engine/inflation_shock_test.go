package engine

import (
	"math"
	"strings"
	"testing"

	"github.com/iwvelando/moneypath/config"
)

// toTheCent reports whether got is want to the cent.
func toTheCent(got, want float64) bool { return math.Abs(got-want) < 0.005 }

// eventAmounts is what cash moves in each month of a path with no interest:
// the change in liquid from the month before, the first from start.
func eventAmounts(starting float64, liquid []float64) []float64 {
	out := make([]float64, len(liquid))
	prev := starting
	for i, v := range liquid {
		out[i] = v - prev
		prev = v
	}
	return out
}

// The acceptance figures of R09.3 (#100), from the R09.1 evaluator: prices
// rise 8 % a year for 36 months from 2030-01 on the evidence plan.
func TestAnInflationShockOnTheEvidencePlan(t *testing.T) {
	doc := withShocks(retirementPlan, `  - name: Inflation surge
    startDate: 2030-01
    effects:
      - {kind: inflation, inflationRate: 8, months: 36}
`)
	cfg := loadConfig(t, doc)
	res, err := Run(cfg, Options{Shocks: true})
	if err != nil {
		t.Fatal(err)
	}
	sr := res.Scenarios[0]
	sh := sr.Shocks[0]
	for _, g := range sh.Path.Guardrails {
		if g.Result != GuardrailHolds {
			t.Errorf("%s %s under the surge, want it to hold", g.Name, g.Result)
		}
	}
	if got := sh.Path.KeyFigures.EndingTotal; !toTheCent(got, 4015824.62) {
		t.Errorf("ending total = %.2f, want 4015824.62", got)
	}
	if got := sh.Path.KeyFigures.EndingCash; !toTheCent(got, 1308241.45) {
		t.Errorf("ending cash = %.2f, want 1308241.45", got)
	}
	today := res.Deflator().Path(sr)
	if got := today.KeyFigures.EndingCash; !toTheCent(got, 449775.90) {
		t.Errorf("unshocked ending cash in today's dollars = %.2f, want 449775.90", got)
	}
	// At its own price level; at the plan's it would read 402,039.46.
	if got := today.Shocks[0].Path.KeyFigures.EndingCash; !toTheCent(got, 348745.89) {
		t.Errorf("shocked ending cash in today's dollars = %.2f, want 348745.89", got)
	}

	start := cfg.Simulation.ResolvedStart
	for m := start; m <= month(t, "2030-01"); m++ {
		if e := sh.prices.At(m); e != 1 {
			t.Fatalf("E(%s) = %v, want exactly 1 through the start month", m, e)
		}
	}
	cushion := cfg.Guardrails[0]
	if got := guardrailFloorAt(cushion, start, month(t, "2040-01"), sh.prices); !toTheCent(got, 34874.72) {
		t.Errorf("the cushion's floor in 2040-01 = %.2f, want 34874.72 at the shocked prices", got)
	}
	if got := guardrailFloorAt(cushion, start, month(t, "2040-01"), nil); !toTheCent(got, 30251.79) {
		t.Errorf("the unshocked floor in 2040-01 = %.2f, want 30251.79", got)
	}
}

// R09.3 (#100): living costs that follow inflation step at the anniversary
// after the shock starts to the shocked prices, and not before.
func TestAnAmountStepsToTheShockedPricesOnAnniversaries(t *testing.T) {
	doc := `version: 2
simulation: {startDate: 2026-01, endDate: 2031-12, startingCash: 0, inflationRate: 3}
shocks:
  - name: Inflation surge
    startDate: 2030-01
    effects:
      - {kind: inflation, inflationRate: 8, months: 36}
common:
  events:
    - {name: Living costs, amount: -4300.00, growth: inflation}
scenarios:
  - name: plan
`
	res := runShocked(t, doc, Options{})
	sr := res.Scenarios[0]
	shocked := eventAmounts(0, sr.Shocks[0].Path.Liquid)
	plain := eventAmounts(0, sr.Liquid)
	at := func(s string) int { return int(month(t, s) - res.Start) }
	for _, tc := range []struct {
		month      string
		want, base float64
	}{
		{"2030-01", -4839.69, -4839.69},
		{"2030-12", -4839.69, -4839.69},
		{"2031-01", -5226.86, -4984.88},
		{"2031-12", -5226.86, -4984.88},
	} {
		if got := shocked[at(tc.month)]; !toTheCent(got, tc.want) {
			t.Errorf("%s: living costs %.2f under the surge, want %.2f", tc.month, got, tc.want)
		}
		if got := plain[at(tc.month)]; !toTheCent(got, tc.base) {
			t.Errorf("%s: living costs %.2f unshocked, want %.2f", tc.month, got, tc.base)
		}
	}
}

// Spec chapter 04 §13, the extra price level: exactly 1 through the later of
// the shock's start and the plan's, rising one twelfth-root step for each
// active month inside the plan, and held after the effect ends.
func TestTheExtraPriceLevel(t *testing.T) {
	start := month(t, "2026-01")
	effect := func(rate float64, months int) *config.Effect {
		return &config.Effect{Kind: config.EffectInflation, InflationRate: &rate, ResolvedMonths: months}
	}
	e := 1.09 / 1.03
	eps := math.Sqrt(math.Sqrt(math.Cbrt(e)))

	p := newPriceShock(effect(9, 18), month(t, "2026-07"), start, 3)
	for _, tc := range []struct {
		month string
		want  float64
	}{
		{"2026-01", 1}, {"2026-07", 1},
		{"2026-08", eps},
		{"2027-01", eps * eps * eps * eps * eps * eps},
		{"2027-07", e},
		{"2028-01", e * eps * eps * eps * eps * eps * eps},
		{"2030-05", e * eps * eps * eps * eps * eps * eps},
	} {
		got := p.At(month(t, tc.month))
		if math.Abs(got-tc.want) > 1e-12 {
			t.Errorf("E(%s) = %v, want %v", tc.month, got, tc.want)
		}
	}
	if got := p.At(month(t, "2026-07")); got != 1 {
		t.Errorf("E at the start month = %v, want exactly 1", got)
	}

	// Started before the plan: only its months from the plan's start count.
	early := newPriceShock(effect(9, 12), month(t, "2025-07"), start, 3)
	if got := early.At(start); got != 1 {
		t.Errorf("E at the plan's start = %v, want exactly 1", got)
	}
	if got, want := early.At(month(t, "2026-07")), p.At(month(t, "2027-01")); got != want {
		t.Errorf("six months inside the plan give %v, want %v", got, want)
	}
	if got, want := early.At(month(t, "2028-12")), early.At(month(t, "2026-07")); got != want {
		t.Errorf("E after the effect ends = %v, want its last value %v", got, want)
	}

	// Ended before the plan: nothing.
	gone := newPriceShock(effect(20, 12), month(t, "2024-01"), start, 3)
	for _, m := range []string{"2026-01", "2027-06", "2030-01"} {
		if got := gone.At(month(t, m)); got != 1 {
			t.Errorf("E(%s) of a shock over before the plan = %v, want exactly 1", m, got)
		}
	}

	// At the plan's own rate: e is exactly 1.
	same := newPriceShock(effect(3, 48), start, start, 3)
	for m := start; m < start+60; m++ {
		if got := same.At(m); got != 1 {
			t.Fatalf("E(%s) at the plan's own rate = %v, want exactly 1", m, got)
		}
	}

	// The anniversary an amount steps on: the plan year's first month.
	if got, want := p.anniversary(start, month(t, "2027-11")), p.At(month(t, "2027-01")); got != want {
		t.Errorf("E at 2027-11's anniversary = %v, want E(2027-01) = %v", got, want)
	}
	if got := p.anniversary(start, month(t, "2025-03")); got != 1 {
		t.Errorf("E at an anniversary before the plan = %v, want 1", got)
	}

	var none *priceShock
	if got := none.At(start + 40); got != 1 {
		t.Errorf("no inflation change has E = %v, want 1", got)
	}
}

// R09.3 (#100), a plan with no inflation rate: an amount that follows
// inflation stays as written in the scenario and rises with the shock alone;
// a fixed amount and one at its own rate do not. There is no today's-dollars
// reading.
func TestAnInflationShockOnAPlanWithNoRate(t *testing.T) {
	doc := `version: 2
simulation: {startDate: 2026-01, endDate: 2027-12, startingCash: 0}
shocks:
  - name: Prices
    effects:
      - {kind: inflation, inflationRate: 10, months: 12}
common:
  events:
    - {name: Living, amount: -1000.00, growth: inflation}
scenarios:
  - name: following
  - name: fixed
    events:
      - {name: Rent, amount: -1000.00}
  - name: own rate
    events:
      - {name: Rent, amount: -1000.00, growth: 5}
`
	res := runShocked(t, doc, Options{})
	if res.Deflator() != nil {
		t.Error("a plan with no inflation rate has a today's-dollars reading")
	}
	dec := int(month(t, "2026-12") - res.Start)
	jan := int(month(t, "2027-01") - res.Start)
	for i, want := range []struct{ dec, jan float64 }{
		{-1000, -1100},
		{-2000, -2100},
		{-2000, -2150},
	} {
		sr := res.Scenarios[i]
		got := eventAmounts(0, sr.Shocks[0].Path.Liquid)
		if !toTheCent(got[dec], want.dec) || !toTheCent(got[jan], want.jan) {
			t.Errorf("%s: %.2f in 2026-12 and %.2f in 2027-01, want %.2f and %.2f", sr.Name, got[dec], got[jan], want.dec, want.jan)
		}
	}
}

// Spec chapter 04 §13: an extra principal payment that follows inflation
// steps to the shocked prices on the plan's anniversary, as every amount that
// follows inflation does, while the loan's own payment stays as it is. With
// 9 % for the plan's first twelve months at a plan rate of 3 %, E is
// 1.09/1.03 at 2027-01, so 1,000.00 grown to 1,030.00 becomes 1,090.00.
func TestAnExtraPrincipalPaymentFollowsTheShockedPrices(t *testing.T) {
	doc := `version: 2
simulation: {startDate: 2026-01, endDate: 2027-12, startingCash: 0, inflationRate: 3}
shocks:
  - name: Prices
    effects:
      - {kind: inflation, inflationRate: 9, months: 12}
common:
  loans:
    - name: Loan
      principal: 100000.00
      interestRate: 0
      term: 1000
      startDate: 2026-01
      extraPrincipalPayments:
        - {amount: 1000.00, growth: inflation}
scenarios:
  - name: plan
`
	res := runShocked(t, doc, Options{})
	sr := res.Scenarios[0]
	shocked := eventAmounts(0, sr.Shocks[0].Path.Liquid)
	plain := eventAmounts(0, sr.Liquid)
	at := func(s string) int { return int(month(t, s) - res.Start) }
	for _, tc := range []struct {
		month      string
		want, base float64
	}{
		{"2026-12", -1100.00, -1100.00},
		{"2027-01", -1190.00, -1130.00},
		{"2027-12", -1190.00, -1130.00},
	} {
		if got := shocked[at(tc.month)]; !toTheCent(got, tc.want) {
			t.Errorf("%s: the loan takes %.2f under the shock, want %.2f", tc.month, got, tc.want)
		}
		if got := plain[at(tc.month)]; !toTheCent(got, tc.base) {
			t.Errorf("%s: the loan takes %.2f unshocked, want %.2f", tc.month, got, tc.base)
		}
	}
}

// An inflation change longer than any plan lasts to the plan's end. The month
// after its last one must not overflow, which would leave prices alone.
func TestInflationShockLongerThanAnyPlan(t *testing.T) {
	const doc = `
version: 2
simulation: {startDate: 2027-01, endDate: 2030-12, startingCash: 0}
recommendations: {emergencyFundMonths: 0}
shocks: [{name: Surge, effects: [{kind: inflation, inflationRate: 10, months: MONTHS}]}]
scenarios: [{name: a, events: [{name: Rent, amount: -100, growth: inflation}]}]
`
	ending := func(months string) float64 {
		cfg := loadConfig(t, strings.Replace(doc, "MONTHS", months, 1))
		res, err := Run(cfg, Options{Shocks: true})
		if err != nil {
			t.Fatal(err)
		}
		return res.Scenarios[0].Shocks[0].Path.KeyFigures.EndingCash
	}
	if got, want := ending("9223372036854775807"), ending("48"); got != want {
		t.Errorf("ending cash = %v, want %v, as for a surge over the whole plan", got, want)
	}
}
