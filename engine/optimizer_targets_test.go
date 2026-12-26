package engine

import (
	"slices"
	"strconv"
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
		{"no month left to start", "startDate: 2027-01, endDate: 2027-02", "startDate", "2027-03", "2027-04",
			"2027-01", "2027-02", []string{"every start month from 2027-03 to 2027-04 is after the event ends (2027-02)"}},
		{"no month left to end", "startDate: 2027-03, endDate: 2027-04", "endDate", "2027-01", "2027-02",
			"2027-03", "2027-04", []string{"every end month from 2027-01 to 2027-02 is before the event starts (2027-03)"}},
		{"start after the plan, before a later end", "startDate: 2027-01, endDate: 2027-09", "startDate", "2027-01", "2027-08",
			"2027-01", "2027-09", []string{unable("2027-01", "2027-08"),
				"months in which the event would not happen inside the plan were not tried"}},
		{"end before the plan, after an earlier start", "startDate: 2026-06, endDate: 2027-02", "endDate", "2026-08", "2027-02",
			"2026-06", "2027-02", []string{unable("2026-08", "2027-02"),
				"months in which the event would not happen inside the plan were not tried"}},
		{"a one-off beyond both ends of the plan", "startDate: 2027-02, endDate: 2027-02", "startDate", "2026-10", "2027-09",
			"2027-02", "2027-02", []string{unable("2026-10", "2027-09"),
				"months in which the event would not happen inside the plan were not tried"}},
		{"a one-off with no month in the plan", "startDate: 2027-02, endDate: 2027-02", "endDate", "2027-05", "2027-09",
			"2027-02", "2027-02", []string{"the event would not happen inside the plan (2027-01 to 2027-04) in any month from 2027-05 to 2027-09"}},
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

// Spec chapter 04 §7: a one-off moves as a whole, whichever
// of its months the block names. Moved by one month alone it would vanish, or
// repeat in every month between.
func TestOptimizerMovesAOneOffWhole(t *testing.T) {
	const doc = `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-06, startingCash: 500}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 500}]
scenarios:
  - name: plan
    events:
      - {name: Pay, amount: 100}
      - {name: Roof, amount: ROOF, DATES, optimize: {field: FIELD, minDate: 2026-06, maxDate: 2028-01, guardrail: Reserve}}
`
	for _, tc := range []struct{ name, roof, dates, want string }{
		// Cash is 500 + 100 a month, so $300 fits from the third month.
		{"later", "-300", "startDate: 2027-01, endDate: 2027-01", "2027-03"},
		// Its end left out, an event in the plan's last month is one too.
		{"with a default end", "-700", "startDate: 2027-06", "2027-06"},
	} {
		for _, field := range []string{"startDate", "endDate"} {
			t.Run(tc.name+" by "+field, func(t *testing.T) {
				cfg, sc := optimized(t, strings.NewReplacer("ROOF", tc.roof, "DATES", tc.dates, "FIELD", field).Replace(doc))
				reloads(t, cfg)
				ev, opt := cfg.Scenarios[0].Events[1], sc.Optimizations[0]
				if !opt.OneOff {
					t.Error("not reported as a one-off")
				}
				if tc.name == "with a default end" {
					// $700 never fits: 500 + 600 − 700 is short in June.
					if opt.Converged || ev.ResolvedStart.String() != tc.want || ev.ResolvedEnd.String() != tc.want {
						t.Errorf("converged %v at %s to %s, want it kept in %s", opt.Converged, ev.ResolvedStart, ev.ResolvedEnd, tc.want)
					}
					return
				}
				if !opt.Converged || opt.ValueDisplay != tc.want || ev.StartDate != tc.want || ev.EndDate != tc.want {
					t.Errorf("converged %v, chose %s, event %q to %q, want %s for both", opt.Converged, opt.ValueDisplay, ev.StartDate, ev.EndDate, tc.want)
				}
			})
		}
	}
}

// Earlier is the way to go when a payment falls before the money is needed.
func TestOptimizerMovesAOneOffEarlier(t *testing.T) {
	cfg, sc := optimized(t, `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-06, startingCash: 500}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 600, startDate: 2027-03}]
scenarios:
  - name: plan
    events:
      - {name: Bonus, amount: 100, startDate: 2027-05, endDate: 2027-05, optimize: {field: startDate, minDate: 2027-01, maxDate: 2027-06, guardrail: Reserve}}
`)
	reloads(t, cfg)
	if ev, opt := cfg.Scenarios[0].Events[0], sc.Optimizations[0]; !opt.Converged || ev.StartDate != "2027-03" || ev.EndDate != "2027-03" {
		t.Errorf("converged %v, bonus %q to %q, want 2027-03 for both", opt.Converged, ev.StartDate, ev.EndDate)
	}
	// Paid once, not in every month from March to May.
	if got := sc.Liquid[len(sc.Liquid)-1]; got != 600 {
		t.Errorf("ending cash = %v, want 600", got)
	}
}

// Spec chapter 04 §7: a value that leaves the event no occurrence inside the
// plan is no candidate, however it does so. A bill that is never paid would
// hold any floor.
func TestOptimizerNeverSkipsAnEvent(t *testing.T) {
	const doc = `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-04, startingCash: 500}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 500}]
scenarios:
  - name: plan
    events:
      - {name: Premium, amount: -900, SCHEDULE, optimize: {BOUNDS, guardrail: Reserve}}
`
	const left = "months in which the event would not happen inside the plan were not tried"
	for _, tc := range []struct{ name, schedule, bounds, note string }{
		{"a stride over the plan by its start", "startDate: 2027-01, endDate: 2027-04, frequency: 12",
			"field: startDate, minDate: 2026-12, maxDate: 2027-04", left},
		{"a stride over the plan by its end", "startDate: 2026-09, endDate: 2027-04, frequency: 6",
			"field: endDate, minDate: 2027-01, maxDate: 2027-04", left},
		{"over before the plan starts", "startDate: 2026-10, endDate: 2026-12",
			"field: startDate, minDate: 2026-08, maxDate: 2027-04",
			"the event would not happen inside the plan (2027-01 to 2027-04) in any month from 2026-08 to 2027-04"},
		{"begun after the plan ends", "startDate: 2027-06, endDate: 2027-09",
			"field: endDate, minDate: 2027-01, maxDate: 2027-12",
			"the event would not happen inside the plan (2027-01 to 2027-04) in any month from 2027-01 to 2027-12"},
		{"a longer frequency", "startDate: 2026-10, endDate: 2027-04, frequency: 3",
			"field: frequency, min: 1, max: 24", "frequencies at which the event would not happen inside the plan were not tried"},
		{"only frequencies too long", "startDate: 2026-10, endDate: 2027-04, frequency: 3",
			"field: frequency, min: 7, max: 1000000000",
			"the event would not happen inside the plan (2027-01 to 2027-04) at any frequency from 7 to 1000000000"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := loadConfig(t, strings.NewReplacer("SCHEDULE", tc.schedule, "BOUNDS", tc.bounds).Replace(doc))
			before := *cfg.Scenarios[0].Events[0]
			res, err := Run(cfg, Options{Optimize: true})
			if err != nil {
				t.Fatal(err)
			}
			opt, ev := res.Scenarios[0].Optimizations[0], cfg.Scenarios[0].Events[0]
			if opt.Converged || ev.StartDate != before.StartDate || ev.EndDate != before.EndDate || ev.ResolvedFrequency != before.ResolvedFrequency {
				t.Errorf("converged %v on %s, want the event left as it was", opt.Converged, opt.ValueDisplay)
			}
			if opt.Notes[len(opt.Notes)-1] != tc.note {
				t.Errorf("notes = %q, want the last %q", opt.Notes, tc.note)
			}
		})
	}
}

// Months that work can lie on both sides of months without an occurrence.
func TestOptimizerSearchesAcrossGaps(t *testing.T) {
	cfg, sc := optimized(t, `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-04, startingCash: 0}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 0}]
scenarios:
  - name: plan
    events:
      - {name: Pay, amount: 100}
      - {name: Premium, amount: -300, startDate: 2027-01, endDate: 2027-04, frequency: 12, optimize: {field: startDate, minDate: 2026-01, maxDate: 2027-04, guardrail: Reserve}}
`)
	reloads(t, cfg)
	// From January $300 is affordable in March. The months from May to December
	// of 2026 would skip it and are nearer than March and April of that year.
	if opt := sc.Optimizations[0]; !opt.Converged || opt.ValueDisplay != "2027-03" {
		t.Errorf("chose %s converged %v, want 2027-03", opt.ValueDisplay, opt.Converged)
	}
	if got := sc.Liquid[3]; got != 100 {
		t.Errorf("ending cash = %v, want 100: the premium is paid once", got)
	}
}

// Spec chapter 04 §7: a target left as it was keeps its keys as written, so a
// month left out still follows the plan's own when the plan is changed.
func TestOptimizerWritesOnlyWhatItChanges(t *testing.T) {
	const doc = `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-04, startingCash: 500}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 500}]
scenarios:
  - name: plan
    events:
      - {name: Pay, amount: 100}
      - {name: Roof, amount: ROOF, DATES, optimize: {BOUNDS, guardrail: Reserve}}
`
	const dates = "minDate: 2027-01, maxDate: 2027-04"
	for _, tc := range []struct{ name, roof, dates, bounds string }{
		{"no end, nothing works", "-950", "startDate: 2027-04", "field: startDate, " + dates},
		{"no end, already works", "-50", "startDate: 2027-04", "field: startDate, " + dates},
		{"no start, nothing works", "-950", "endDate: 2027-01", "field: endDate, " + dates},
		{"no start, already works", "-50", "endDate: 2027-01", "field: startDate, " + dates},
		{"no frequency, already works", "-50", "startDate: 2027-02", "field: frequency, min: 1, max: 3"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			text := strings.NewReplacer("ROOF", tc.roof, "DATES", tc.dates, "BOUNDS", tc.bounds).Replace(doc)
			want, err := yaml.Marshal(loadConfig(t, text))
			if err != nil {
				t.Fatal(err)
			}
			cfg, sc := optimized(t, text)
			got, err := yaml.Marshal(cfg)
			if err != nil {
				t.Fatal(err)
			}
			if o := sc.Optimizations[0]; o.Value != o.Original {
				t.Fatalf("chose %s, want this case to change nothing", o.ValueDisplay)
			}
			if string(got) != string(want) {
				t.Errorf("the plan was rewritten:\n%s\nwant:\n%s", got, want)
			}
		})
	}
}

// An event that never happens as written is not a plan that works: the search
// goes on to a month in which it does.
func TestOptimizerDoesNotKeepAnEventThatNeverHappens(t *testing.T) {
	cfg, sc := optimized(t, `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-04, startingCash: 0}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 0}]
scenarios:
  - name: plan
    events:
      - {name: Pay, amount: 100}
      - {name: Premium, amount: -300, startDate: 2026-10, endDate: 2027-04, frequency: 12, optimize: {field: startDate, minDate: 2026-01, maxDate: 2027-04, guardrail: Reserve}}
`)
	reloads(t, cfg)
	if opt := sc.Optimizations[0]; !opt.Converged || opt.ValueDisplay != "2027-03" || sc.Liquid[3] != 100 {
		t.Errorf("chose %s converged %v, ending cash %v, want 2027-03 and 100", opt.ValueDisplay, opt.Converged, sc.Liquid[3])
	}
}

// The longest frequencies there are neither hang the search nor turn negative.
func TestOptimizerWithExtremeFrequencies(t *testing.T) {
	const doc = `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-04, startingCash: 500}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 500}]
scenarios:
  - name: plan
    events:
      - {name: Premium, amount: -900, startDate: START, frequency: EVERY, optimize: {field: frequency, min: MIN, max: 1000000000, guardrail: Reserve}}
`
	for _, tc := range []struct{ start, every, min string }{
		{"2027-01", "3", "999999999"},
		{"2027-01", "9223372036854775807", "1"},
		{"2026-10", "9223372036854775807", "1"},
		{"2026-10", "9223372036854775807", "999999999"},
	} {
		cfg, sc := optimized(t, strings.NewReplacer("START", tc.start, "EVERY", tc.every, "MIN", tc.min).Replace(doc))
		reloads(t, cfg)
		opt := sc.Optimizations[0]
		if opt.Converged || strconv.Itoa(cfg.Scenarios[0].Events[0].ResolvedFrequency) != tc.every {
			t.Errorf("from %s every %s: converged %v, frequency now %d", tc.start, tc.every, opt.Converged, cfg.Scenarios[0].Events[0].ResolvedFrequency)
		}
		if strings.HasPrefix(opt.OriginalDisplay, "-") || strings.HasPrefix(opt.ValueDisplay, "-") {
			t.Errorf("from %s every %s: shown as %s and %s", tc.start, tc.every, opt.OriginalDisplay, opt.ValueDisplay)
		}
	}
}

// Every frequency longer than the plan acts alike, and the bounds still reach
// past them: a yearly payment that works as written stays yearly.
func TestOptimizerKeepsAFrequencyLongerThanThePlan(t *testing.T) {
	_, sc := optimized(t, `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-04, startingCash: 500}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 400}]
scenarios:
  - name: plan
    events:
      - {name: Premium, amount: -100, frequency: 12, optimize: {field: frequency, min: 1, max: 24, guardrail: Reserve}}
`)
	if opt := sc.Optimizations[0]; !opt.Converged || opt.Value != 12 || len(opt.Notes) != 0 {
		t.Errorf("chose %s converged %v notes %q, want 12 kept", opt.ValueDisplay, opt.Converged, opt.Notes)
	}
}

// Spec chapter 04 §7 step 4: with no candidate left, the figures are those of
// the plan as written, even when the event does not happen in it.
func TestOptimizerWithNoCandidateReportsThePlanAsWritten(t *testing.T) {
	_, sc := optimized(t, `
version: 2
simulation: {startDate: 2027-01, endDate: 2027-04, startingCash: 500}
recommendations: {emergencyFundMonths: 0}
guardrails: [{name: Reserve, kind: cashFloor, amount: 400}]
scenarios:
  - name: plan
    events:
      - {name: Pay, amount: 100}
      - {name: Roof, amount: -300, startDate: 2027-06, endDate: 2027-06, optimize: {field: startDate, minDate: 2027-05, maxDate: 2027-09, guardrail: Reserve}}
`)
	// Cash is lowest in January, at 500 + 100, since the roof is never paid.
	opt := sc.Optimizations[0]
	if opt.Converged || opt.ValueDisplay != "2027-06" || opt.Guardrail == nil {
		t.Fatalf("converged %v on %s, guardrail %v, want 2027-06 kept with its guardrail's result", opt.Converged, opt.ValueDisplay, opt.Guardrail)
	}
	if opt.Floor != 400 || opt.MinimumCash != 600 || opt.Headroom != 200 {
		t.Errorf("floor %v, minimum cash %v, headroom %v, want 400, 600 and 200", opt.Floor, opt.MinimumCash, opt.Headroom)
	}
}
