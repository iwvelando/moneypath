package engine

import (
	"math"
	"testing"
)

// Spec chapter 04 §7: feasibility can change more than once between the
// anchor and a bound, because a threshold payoff funded from investments
// fires earlier as cash grows and draws cash down. The scan finds a working
// value the bounds and the bisection miss.
//
// In payoffPlan with a $3,000 cash floor, an income of $2,800 breaks the
// floor, $2,900 holds it, and $3,000 to $3,600 break it at the payoff.
func TestOptimizerScanFindsAValueBetweenFailingBounds(t *testing.T) {
	for _, tc := range []struct {
		name, original string
		// nearer is the side of the chosen value the anchor is on.
		nearer float64
	}{
		{"from below", "2600", -0.01},
		{"from above", "3600", 0.01},
		{"from inside the bounds", "3300", 0.01},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const guardrail = "  - {name: G, kind: cashFloor, amount: 3000}"
			income := func(amount, optimize string) string {
				return "      - {name: Income, amount: " + amount + optimize + "}"
			}
			cfg := payoffConfig(t, "", guardrail, income(tc.original, ", optimize: {field: amount, min: 2600, max: 3600, guardrail: G}"))
			res, err := Run(cfg, Options{Optimize: true})
			if err != nil {
				t.Fatal(err)
			}
			opt := res.Scenarios[0].Optimizations[0]
			if !opt.Converged || len(opt.Notes) != 0 {
				t.Fatalf("a working value lies between the bounds, got %+v", opt)
			}
			if opt.Guardrail == nil || opt.Guardrail.Result != GuardrailHolds || res.Scenarios[0].Guardrails[0].Result != GuardrailHolds {
				t.Errorf("the chosen value %v does not hold the guardrail", opt.Value)
			}
			// One cent nearer the anchor fails, so the value is narrowed to the
			// edge of the stretch the scan found.
			ev := cfg.Scenarios[0].Events[0]
			setEventField(ev, "amount", ceilCents(opt.Value+tc.nearer))
			near, err := Run(cfg, Options{})
			if err != nil {
				t.Fatal(err)
			}
			if near.Scenarios[0].Guardrails[0].Result != GuardrailBreaks {
				t.Errorf("%v is chosen, and a cent nearer the original works too", opt.Value)
			}
		})
	}
}

// Spec chapter 04 §7: with a working bound, the scan still finds a working
// value nearer the anchor than the bisection's.
func TestOptimizerScanFindsANearerValueThanTheBisection(t *testing.T) {
	feasible := func(v float64) bool { return (v >= 30 && v < 40) || v >= 90 }
	got := searchFrom(t, 0, 100, feasible, 50)
	if got != 30 {
		t.Errorf("chose %v, want 30, the working value nearest 0", got)
	}
}

// Spec chapter 04 §7: with at most 64 values between the anchor and a bound,
// every one is tried, so a lone working value is always found.
func TestOptimizerScanTriesEveryValueOfAShortRange(t *testing.T) {
	for only := 1.0; only < 64; only++ {
		got := searchFrom(t, 0, 64, func(v float64) bool { return v == only }, 50)
		if got != only {
			t.Errorf("only %v works, chose %v", only, got)
		}
	}
}

// Spec chapter 04 §7: a whole cent snaps to itself and the scan tries every
// cent of a short range, for amounts large enough that floating-point noise
// in x*100 is more than a billionth of a cent.
func TestOptimizerScanTriesEveryCentOfALargeAmount(t *testing.T) {
	for _, anchor := range []float64{100_000, 300_000, 1_000_000, 10_000_000} {
		for start := range 100 {
			first := math.Round(anchor*100) + float64(37*start)
			for _, dir := range []float64{1, -1} {
				tried := map[float64]bool{}
				s := search{snap: ceilCents, unit: 0.01, tol: 0.01, budget: 50,
					evaluate: func(v float64) (evalResult, error) {
						tried[v] = true
						return evalResult{}, nil
					}}
				if _, _, err := s.toward(first/100, candidate{value: (first + 64*dir) / 100}); err != nil {
					t.Fatal(err)
				}
				for i := 1.0; i < 64; i++ {
					cent := (first + dir*i) / 100
					if got := ceilCents(cent); got != cent {
						t.Fatalf("%.2f snaps to %.2f", cent, got)
					}
					if !tried[cent] {
						t.Fatalf("from %.2f toward %.2f, %.2f was not tried", first/100, (first+64*dir)/100, cent)
					}
				}
			}
		}
	}
}

// Spec chapter 04 §7: maxIterations caps the narrowing and not the scan, and
// a value the scan found is chosen even when nothing is left to narrow with.
func TestOptimizerScanKeepsItsValueWithoutIterationsLeft(t *testing.T) {
	got := searchFrom(t, 0, 6400, func(v float64) bool { return v >= 150 && v < 350 }, 0)
	if got != 200 {
		t.Errorf("chose %v, want 200, the first scanned value that works", got)
	}
}

// searchFrom is one direction of the search over whole numbers.
func searchFrom(t *testing.T, anchor, bound float64, feasible func(float64) bool, budget int) float64 {
	t.Helper()
	s := search{
		snap:     math.Round,
		unit:     1,
		tol:      1,
		budget:   budget,
		evaluate: func(v float64) (evalResult, error) { return evalResult{feasible: feasible(v)}, nil },
	}
	end, err := s.evaluate(bound)
	if err != nil {
		t.Fatal(err)
	}
	found, ok, err := s.toward(anchor, candidate{bound, end})
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		return math.NaN()
	}
	if !feasible(found.value) {
		t.Errorf("chose %v, which does not work", found.value)
	}
	return found.value
}
