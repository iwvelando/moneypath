package engine

import (
	"slices"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"github.com/iwvelando/moneypath/config"
)

func optimized(t *testing.T, doc string) (*config.Config, *ScenarioResult) {
	t.Helper()
	cfg := loadConfig(t, doc)
	res, err := Run(cfg, Options{Optimize: true})
	if err != nil {
		t.Fatal(err)
	}
	return cfg, res.Scenarios[0]
}

// reloads fails when the plan the optimizer leaves is one the app refuses.
func reloads(t *testing.T, cfg *config.Config) {
	t.Helper()
	data, err := yaml.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	loadConfig(t, string(data))
}

// One month, $1,000 of cash, and two expenses. A is held to the first floor
// and B, chosen after it, to the second.
const twoTargets = `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-01, startingCash: 1000}
recommendations: {emergencyFundMonths: 0}
guardrails:
  - {name: Reserve, kind: cashFloor, amount: 800}
  - {name: Minimum, kind: cashFloor, amount: 100}
scenarios:
  - name: plan
    events:
      - {name: A, amount: -10, optimize: {field: amount, min: -150, max: 0, guardrail: Reserve}}
      - {name: B, amount: -10, optimize: {field: amount, min: -700, max: BMAX, guardrail: Minimum}}
`

// Spec chapter 04 §7: a later target keeps the floors of the earlier ones, and
// every converged target's figures are the final forecast's.
func TestOptimizerLaterTargetKeepsEarlierFloor(t *testing.T) {
	_, sc := optimized(t, strings.Replace(twoTargets, "BMAX", "0", 1))
	a, b := sc.Optimizations[0], sc.Optimizations[1]
	// A takes all $150 it may. B alone could take $700 and leave $150, but
	// the reserve has $50 left to give.
	if !a.Converged || a.Value != -150 || !b.Converged || b.Value != -50 {
		t.Errorf("A, B = %v (%v), %v (%v), want -150 and -50, both converged", a.Value, a.Converged, b.Value, b.Converged)
	}
	for i, g := range sc.Guardrails {
		if g.Result != GuardrailHolds {
			t.Errorf("guardrail %q %s on the final forecast", g.Name, g.Result)
		}
		if got := *sc.Optimizations[i].Guardrail; got != g {
			t.Errorf("target %d reports %+v, the final forecast %+v", i, got, g)
		}
	}
	if round2(a.MinimumCash) != 800 || round2(a.Headroom) != 0 || round2(b.Headroom) != 700 {
		t.Errorf("A min cash %v headroom %v, B headroom %v, want 800, 0 and 700", a.MinimumCash, a.Headroom, b.Headroom)
	}
}

// A target that only an earlier one's floor refuses does not blame its own.
func TestOptimizerNamesTheEarlierFloor(t *testing.T) {
	_, sc := optimized(t, strings.Replace(twoTargets, "BMAX", "-600", 1))
	b := sc.Optimizations[1]
	want := []string{"unable to hold guardrail “Minimum” within bounds -$700.00 to -$600.00 without breaking guardrail “Reserve”, which an earlier adjustment is held to"}
	if b.Converged || b.Value != -10 || !slices.Equal(b.Notes, want) {
		t.Errorf("B = %v converged %v notes %q, want -10 kept and %q", b.Value, b.Converged, b.Notes, want)
	}
	if sc.Guardrails[0].Result != GuardrailHolds {
		t.Error("the reserve A was held to breaks")
	}
}

// A target that breaks its own floor everywhere names only that one, though
// the same values break an earlier target's floor too.
func TestOptimizerBlamesItsOwnFloorFirst(t *testing.T) {
	_, sc := optimized(t, strings.NewReplacer("min: -700", "min: -990", "BMAX", "-950").Replace(twoTargets))
	b := sc.Optimizations[1]
	want := []string{"unable to hold guardrail “Minimum” within bounds -$990.00 to -$950.00"}
	if b.Converged || !slices.Equal(b.Notes, want) {
		t.Errorf("B converged %v notes %q, want %q", b.Converged, b.Notes, want)
	}
}

// The emergency fund is a floor like any other for the targets that follow.
func TestOptimizerLaterTargetKeepsTheEmergencyFund(t *testing.T) {
	doc := `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-12, startingCash: 10000}
recommendations: {emergencyFundMonths: 3}
guardrails: [{name: Minimum, kind: cashFloor, amount: 0}]
scenarios:
  - name: plan
    events:
      - {name: Income, amount: 2000}
      - {name: Rent, amount: -1800}
      - {name: A, amount: -10, optimize: {field: amount, min: -50, max: 0}}
      - {name: B, amount: -10, optimize: {field: amount, min: BMIN, max: BMAX, guardrail: Minimum}}
`
	_, sc := optimized(t, strings.NewReplacer("BMIN", "-900", "BMAX", "0").Replace(doc))
	a, b := sc.Optimizations[0], sc.Optimizations[1]
	if !a.Converged || !b.Converged {
		t.Fatalf("converged = %v, %v, want both", a.Converged, b.Converged)
	}
	if round2(a.Floor) != round2(sc.EmergencyFund.TargetAmount) || round2(a.Headroom) < 0 {
		t.Errorf("A floor %v headroom %v, want the final emergency fund %v kept", a.Floor, a.Headroom, sc.EmergencyFund.TargetAmount)
	}
	if low, _ := least(sc.Liquid, 0); round2(low) < round2(sc.EmergencyFund.TargetAmount) {
		t.Errorf("cash falls to %v, below the emergency fund %v", low, sc.EmergencyFund.TargetAmount)
	}

	_, sc = optimized(t, strings.NewReplacer("BMIN", "-900", "BMAX", "-850").Replace(doc))
	want := "unable to hold guardrail “Minimum” within bounds -$900.00 to -$850.00 without falling below the emergency fund, which an earlier adjustment is held to"
	if b := sc.Optimizations[1]; b.Converged || !slices.Equal(b.Notes, []string{want}) {
		t.Errorf("B converged %v notes %q, want %q", b.Converged, b.Notes, want)
	}
}

// Spec chapter 04 §7: a month that puts the event's start after its end is
// not a candidate. Skipping every payment would otherwise hold any floor.
func TestOptimizerNeverInvertsAnEvent(t *testing.T) {
	const doc = `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-04, startingCash: 1000}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 800}]
scenarios:
  - name: plan
    events:
      - {name: Trip, amount: -500, DATES, optimize: {field: FIELD, minDate: MIN, maxDate: MAX, guardrail: Reserve}}
`
	unable := func(from, to string) string {
		return "unable to hold guardrail “Reserve” within bounds " + from + " to " + to
	}
	for _, tc := range []struct {
		name, dates, field, min, max string
		start, end                   string
		notes                        []string
	}{
		{"start after a written end", "startDate: 2027-01, endDate: 2027-02", "startDate", "2027-01", "2027-03",
			"2027-01", "2027-02", []string{unable("2027-01", "2027-03"),
				"start months after 2027-02 were not tried, since the event would start after it ends"}},
		{"start after the plan's end", "startDate: 2027-02", "startDate", "2027-01", "2027-06",
			"2027-02", "2027-04", []string{unable("2027-01", "2027-06"),
				"start months after 2027-04 were not tried, since the event would start after it ends"}},
		{"end before a written start", "startDate: 2027-02, endDate: 2027-03", "endDate", "2027-01", "2027-03",
			"2027-02", "2027-03", []string{unable("2027-01", "2027-03"),
				"end months before 2027-02 were not tried, since the event would end before it starts"}},
		{"no month left to start", "startDate: 2027-01, endDate: 2027-01", "startDate", "2027-02", "2027-03",
			"2027-01", "2027-01", []string{"every start month from 2027-02 to 2027-03 is after the event ends (2027-01)"}},
		{"no month left to end", "startDate: 2027-03, endDate: 2027-03", "endDate", "2027-01", "2027-02",
			"2027-03", "2027-03", []string{"every end month from 2027-01 to 2027-02 is before the event starts (2027-03)"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg, sc := optimized(t, strings.NewReplacer("DATES", tc.dates, "FIELD", tc.field, "MIN", tc.min, "MAX", tc.max).Replace(doc))
			reloads(t, cfg)
			ev, opt := cfg.Scenarios[0].Events[0], sc.Optimizations[0]
			if opt.Converged || ev.ResolvedStart.String() != tc.start || ev.ResolvedEnd.String() != tc.end {
				t.Errorf("converged %v at %s to %s, want the event kept at %s to %s", opt.Converged, ev.ResolvedStart, ev.ResolvedEnd, tc.start, tc.end)
			}
			if !slices.Equal(opt.Notes, tc.notes) {
				t.Errorf("notes = %q, want %q", opt.Notes, tc.notes)
			}
			if opt.Guardrail == nil || opt.Guardrail.Result != GuardrailBreaks || opt.Headroom >= 0 {
				t.Errorf("reports headroom %v and %+v, want a shortfall of the plan as it is", opt.Headroom, opt.Guardrail)
			}
		})
	}
}

// Bounds that reach past the event's other month still find a month inside.
func TestOptimizerSearchesTheMonthsThatRemain(t *testing.T) {
	cfg, sc := optimized(t, `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-06, startingCash: 1000}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 400}]
scenarios:
  - name: plan
    events:
      - {name: Trip, amount: -500, startDate: 2027-01, endDate: 2027-03, optimize: {field: startDate, minDate: 2027-01, maxDate: 2027-06, guardrail: Reserve}}
`)
	reloads(t, cfg)
	if opt := sc.Optimizations[0]; !opt.Converged || opt.ValueDisplay != "2027-03" || len(opt.Notes) != 0 {
		t.Errorf("chose %s converged %v notes %q, want 2027-03 with nothing to explain", opt.ValueDisplay, opt.Converged, opt.Notes)
	}
}
