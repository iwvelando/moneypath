package engine

import (
	"fmt"
	"math"
	"slices"

	"github.com/iwvelando/moneypath/config"
)

// The sizes a shock's effects offer, by the key of their field (spec
// chapter 03, Shocks).
const (
	sizePercent    = "percent"
	sizeDrop       = "drop"
	sizeReturnRate = "annualReturnRate"
	sizeInflation  = "inflationRate"
	sizeMonths     = "months"
)

// ShockSizeTarget is one size of one effect of one shock that a scenario
// can search (spec chapter 04 §14, "Shock sizes").
type ShockSizeTarget struct {
	ID     string `json:"id"`
	Shock  string `json:"shock"`
	Effect int    `json:"effect"`
	Kind   string `json:"kind"`
	Size   string `json:"size"`
	// Value is the size as written.
	Value float64 `json:"value"`
	// Start is the value the search starts from: where the effect does
	// nothing, or a returns effect's highest reached own rate.
	Start float64 `json:"start"`
	// MeasuresDistance is false only for a returns rate whose reached
	// investments have different own rates.
	MeasuresDistance bool `json:"measuresDistance"`

	shock  *config.Shock
	effect *config.Effect
}

// ShockSizeTargets lists the shock sizes one active scenario can search, in
// the plan's order of shocks and effects, an effect's size before its months.
// An effect that reaches nothing on the scenario's path offers none.
func ShockSizeTargets(cfg *config.Config, sc *config.Scenario) []ShockSizeTarget {
	var out []ShockSizeTarget
	planRate := cfg.Simulation.InflationRate
	for i, sh := range cfg.Shocks {
		ov, unreached := newOverlay(sh, sc.Resolved, sc.ResolvedShared, cfg.Simulation.ResolvedStart, planRate)
		for j, e := range sh.Effects {
			if slices.Contains(unreached, j) {
				continue
			}
			add := func(size string, value, start float64, measured bool) {
				out = append(out, ShockSizeTarget{
					ID:    fmt.Sprintf("shock-%d-effect-%d-%s", i+1, j+1, size),
					Shock: sh.Name, Effect: j, Kind: e.Kind, Size: size,
					Value: value, Start: start, MeasuresDistance: measured,
					shock: sh, effect: e,
				})
			}
			months := func() { add(sizeMonths, float64(e.ResolvedMonths), 0, true) }
			switch e.Kind {
			case config.EffectEvents:
				add(sizePercent, *e.Percent, 0, true)
				months()
			case config.EffectMarketFall:
				add(sizeDrop, *e.Drop, 0, true)
			case config.EffectReturns:
				rate, same := returnsStart(ov, e, slices.Concat(sc.Resolved.Investments, sc.ResolvedShared.Investments))
				add(sizeReturnRate, *e.AnnualReturnRate, rate, same)
				months()
			case config.EffectInflation:
				add(sizeInflation, *e.InflationRate, planRate, true)
				months()
			}
		}
	}
	return out
}

// returnsStart is the highest own rate among the investments a returns
// effect reaches on a path, and whether they all share it.
func returnsStart(ov *overlay, e *config.Effect, invs []*config.Investment) (rate float64, same bool) {
	first := true
	same = true
	for _, inv := range invs {
		if s := ov.investment(inv); s == nil || s.returns != e {
			continue
		}
		own := inv.AnnualReturnRate
		switch {
		case first:
			rate, first = own, false
		case own != rate:
			same = false
			rate = max(rate, own)
		}
	}
	return rate, same
}

// set gives the target's size the value v, on the plan's own effect.
func (t ShockSizeTarget) set(v float64) {
	e := t.effect
	switch t.Size {
	case sizePercent:
		*e.Percent = v
	case sizeDrop:
		*e.Drop = v
	case sizeReturnRate:
		*e.AnnualReturnRate = v
	case sizeInflation:
		*e.InflationRate = v
	case sizeMonths:
		e.ResolvedMonths = int(v)
	}
}

// shockSizeLimits refuses a search whose direction or limit the size does
// not allow, before its candidates are stepped (spec chapter 04 §14).
func shockSizeLimits(t ShockSizeTarget, search BreakingPointSearch) error {
	if t.Size == sizeReturnRate && search.Direction == "increase" {
		return fmt.Errorf("A returns change is searched downward, from the highest rate it reaches.")
	}
	limit := search.Limit
	if limit == nil || math.IsNaN(*limit) || math.IsInf(*limit, 0) {
		return nil
	}
	l := *limit
	switch t.Size {
	case sizePercent:
		if l < -100 {
			return fmt.Errorf("The limit must be -100%% or more.")
		}
	case sizeDrop:
		if !(l > 0 && l <= 100) {
			return fmt.Errorf("The limit must be more than 0%% and at most 100%%.")
		}
	case sizeReturnRate:
		if l < config.LowestReturn {
			return fmt.Errorf("The limit must be %d%% or more.", config.LowestReturn)
		}
	case sizeInflation:
		if !(l > -100) {
			return fmt.Errorf("The limit must be more than -100%%.")
		}
	case sizeMonths:
		if l < 1 || l != math.Trunc(l) {
			return fmt.Errorf("The limit must be a whole number of months, 1 or more.")
		}
		if inc := search.Increment; inc != nil && *inc > 0 && !math.IsInf(*inc, 0) && *inc != math.Trunc(*inc) {
			return fmt.Errorf("The increment must be a whole number of months.")
		}
	}
	if search.Direction == "increase" && l <= t.Start {
		return fmt.Errorf("The limit must be above the starting value.")
	}
	if search.Direction == "decrease" && l >= t.Start {
		return fmt.Errorf("The limit must be below the starting value.")
	}
	return nil
}

// findShockSize scans one shock size's candidates on the scenario's shocked
// path, the shock's other effects as written, and restores the size.
func findShockSize(cfg *config.Config, sc *config.Scenario, g *config.Guardrail, t ShockSizeTarget, search BreakingPointSearch) (BreakingPoint, error) {
	if err := shockSizeLimits(t, search); err != nil {
		return BreakingPoint{}, err
	}
	candidates, err := breakingCandidates(BreakingPointTarget{Kind: "shockSize", Value: t.Start}, search)
	if err != nil {
		return BreakingPoint{}, err
	}

	start := cfg.Simulation.ResolvedStart
	defer t.set(t.Value)
	shocked := func(v float64) GuardrailResult {
		t.set(v)
		ov, _ := newOverlay(t.shock, sc.Resolved, sc.ResolvedShared, start, cfg.Simulation.InflationRate)
		path := simulateQuietly(cfg, sc, ov)
		return evaluateGuardrail(g, start, path, ov.prices)
	}
	answer := BreakingPoint{Configured: t.Value, Start: t.Start, ShockSize: true, NoDistance: !t.MeasuresDistance}
	original := shocked(t.Start)
	switch original.Result {
	case GuardrailDoesNotApply:
		return BreakingPoint{}, fmt.Errorf("Guardrail “%s” does not apply to “%s”.", g.Name, sc.Name)
	case GuardrailBreaks:
		answer.Outcome, answer.Breach = "alreadyBreaks", original.FirstBreach
		return answer, nil
	}
	for _, candidate := range candidates {
		if result := shocked(candidate.value); result.Result == GuardrailBreaks {
			answer.Outcome, answer.Breach = "firstFailure", result.FirstBreach
			answer.Value, answer.Distance = candidate.value, candidate.distance
			return answer, nil
		}
	}
	answer.Outcome = "holdsThroughLimit"
	return answer, nil
}
