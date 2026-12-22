package engine

import (
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/iwvelando/moneypath/config"
)

// Spec chapter 04 §15, "The order": a breach before a hold, then the margin in
// whole cents or the cleared month, then the months in breach.
func TestCompareHarm(t *testing.T) {
	breaks := func(margin float64, months int) GuardrailResult {
		return GuardrailResult{Result: GuardrailBreaks, HasTightest: true, Margin: margin, BreachMonths: months}
	}
	holds := func(margin float64) GuardrailResult {
		return GuardrailResult{Result: GuardrailHolds, HasTightest: true, Margin: margin}
	}
	cleared := func(result GuardrailOutcome, spare, months int) GuardrailResult {
		return GuardrailResult{Result: result, HasTightest: true, MarginMonths: spare, BreachMonths: months}
	}
	never := func(months int) GuardrailResult {
		return GuardrailResult{Result: GuardrailBreaks, BreachMonths: months}
	}
	for _, tc := range []struct {
		name string
		a, b GuardrailResult
		want int
	}{
		{"a larger shortfall", breaks(-2000, 1), breaks(-1000, 1), 1},
		{"a larger shortfall for fewer months", breaks(-2000, 1), breaks(-1000, 12), 1},
		{"the same shortfall for longer", breaks(-1000, 3), breaks(-1000, 2), 1},
		{"a shortfall that differs within a cent", breaks(-1000.001, 2), breaks(-1000.004, 2), 0},
		{"a shortfall within a cent, for longer", breaks(-1000.001, 3), breaks(-1000.004, 2), 1},
		{"a breach against a hold", breaks(-0.01, 1), holds(0), 1},
		{"a breach with nothing left against a hold with less than a cent to spare", breaks(0, 1), holds(0.001), 1},
		// 99.994 breaks a floor of 99.996, and 99.995 meets one of 100.0049, to the cent.
		{"a breach against a hold whose unrounded margin is lower", breaks(-0.002, 1), holds(-0.0099), 1},
		{"less to spare", holds(10), holds(20), 1},
		{"the same to spare", holds(10), holds(10), 0},
		{"debt cleared later", cleared(GuardrailBreaks, -7, 7), cleared(GuardrailBreaks, -2, 2), 1},
		{"debt never cleared", never(1), cleared(GuardrailBreaks, -7, 7), 1},
		{"debt never cleared, for longer", never(12), never(2), 1},
		{"debt cleared less early", cleared(GuardrailHolds, 1, 0), cleared(GuardrailHolds, 3, 0), 1},
		{"debt cleared in the same month, owed for longer", cleared(GuardrailBreaks, -7, 7), cleared(GuardrailBreaks, -7, 5), 1},
	} {
		if got := compareHarm(tc.a, tc.b); got != tc.want {
			t.Errorf("%s: got %d, want %d", tc.name, got, tc.want)
		}
		if got := compareHarm(tc.b, tc.a); got != -tc.want {
			t.Errorf("%s, turned round: got %d, want %d", tc.name, got, -tc.want)
		}
	}
}

// A question reads only a path's numbers, so its paths are simulated without
// writing notes, and are otherwise the paths a run reports.
func TestQuietPathsDifferOnlyInTheirNotes(t *testing.T) {
	cfg := loadConfig(t, retirementPlan)
	for _, sc := range cfg.Scenarios {
		loud, quiet := simulateScenario(cfg, sc, 0, nil), simulateQuietly(cfg, sc, nil)
		if quiet.Notes != nil {
			t.Errorf("%s: a quiet path has notes", sc.Name)
		}
		if !slices.ContainsFunc(loud.Notes, func(n []string) bool { return len(n) > 0 }) {
			t.Errorf("%s: the reported path has no notes, so this compares nothing", sc.Name)
		}
		loud.Notes = nil
		if !reflect.DeepEqual(loud, quiet) {
			t.Errorf("%s: a quiet path differs from the reported one", sc.Name)
		}
	}
}

// Spec chapter 04 §15: a range holds at most 600 months, and asking leaves the
// plan as it was.
func TestWorstTimingIsBounded(t *testing.T) {
	cfg := loadConfig(t, `
version: 2
simulation: {startDate: 2026-01, endDate: 2090-12, startingCash: 1000}
guardrails: [{name: Cushion, kind: cashFloor, amount: 0}]
shocks:
  - {name: Bill, startDate: 2030-06, effects: [{kind: cost, amount: -100}]}
scenarios: [{name: only}]
`)
	if _, err := Run(cfg, Options{}); err != nil {
		t.Fatal(err)
	}
	first := month(t, "2027-03")
	ask := func(last config.Month) (*WorstTiming, error) {
		return FindWorstTiming(cfg, cfg.Scenarios[0], cfg.Shocks[0], cfg.Guardrails[0], first, last)
	}
	got, err := ask(first + 599)
	if err != nil {
		t.Fatalf("600 start months: %v", err)
	}
	if len(got.Months) != 600 || got.Months[0].Start != first || got.Months[599].Start != first+599 {
		t.Errorf("600 start months: got %d, from %s", len(got.Months), got.Months[0].Start)
	}
	if s := cfg.Shocks[0].ResolvedStart; s != month(t, "2030-06") {
		t.Errorf("the plan's shock now starts in %s", s)
	}
	want := "At most 600 start months can be tried at a time, and this range has 601. Choose a shorter range."
	if _, err := ask(first + 600); err == nil || !strings.Contains(err.Error(), want) {
		t.Errorf("601 start months: got %v, want %q", err, want)
	}
}
