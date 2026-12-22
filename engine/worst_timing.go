package engine

import (
	"cmp"
	"fmt"

	"github.com/iwvelando/moneypath/config"
)

// MaxStartMonths is the most start months one worst-timing question tries
// (spec chapter 04 §15).
const MaxStartMonths = 600

// StartMonth is one guardrail's outcome with a shock started in Start.
type StartMonth struct {
	Start     config.Month
	Guardrail GuardrailResult
	// prices is the candidate's own extra price level, which its today's
	// dollars are read at; nil when the shock has no inflation effect.
	prices *priceShock
}

// WorstTiming is what one shock does to one guardrail from every start month
// of a range (spec chapter 04 §15).
type WorstTiming struct {
	// Months has one entry per start month, in order.
	Months []StartMonth
	// Worst and Mildest are the earliest start months of the worst and the
	// least harmful outcome.
	Worst, Mildest config.Month
	// AsBad marks, by position in Months, the start months whose outcome
	// equals the worst one's.
	AsBad []bool
}

// FindWorstTiming lays sh over the scenario as run with every start month
// from first to last, which lie inside the plan, and ranks what each does to
// g. The plan is left as it is.
func FindWorstTiming(cfg *config.Config, sc *config.Scenario, sh *config.Shock, g *config.Guardrail, first, last config.Month) (*WorstTiming, error) {
	if n := int(last-first) + 1; n > MaxStartMonths {
		return nil, fmt.Errorf("At most %d start months can be tried at a time, and this range has %d. Choose a shorter range.", MaxStartMonths, n)
	}
	start := cfg.Simulation.ResolvedStart
	var months []StartMonth
	for m := first; m <= last; m++ {
		moved := *sh
		moved.ResolvedStart = m
		ov, unreached := newOverlay(&moved, sc.Resolved, sc.ResolvedShared, start, cfg.Simulation.InflationRate)
		if len(unreached) == len(sh.Effects) {
			return nil, fmt.Errorf("“%s” names nothing that “%s” has, so its timing changes nothing there.", sh.Name, sc.Name)
		}
		result := evaluateGuardrail(g, start, simulateScenario(cfg, sc, 0, ov), ov.prices)
		if result.Result == GuardrailDoesNotApply {
			return nil, fmt.Errorf("Guardrail “%s” does not apply to “%s”.", g.Name, sc.Name)
		}
		months = append(months, StartMonth{Start: m, Guardrail: result, prices: ov.prices})
	}
	return rankStartMonths(months), nil
}

// rankStartMonths finds the worst and the mildest of at least one outcome.
func rankStartMonths(months []StartMonth) *WorstTiming {
	worst, mildest := months[0], months[0]
	for _, m := range months[1:] {
		if compareHarm(m.Guardrail, worst.Guardrail) > 0 {
			worst = m
		}
		if compareHarm(m.Guardrail, mildest.Guardrail) < 0 {
			mildest = m
		}
	}
	out := &WorstTiming{Months: months, Worst: worst.Start, Mildest: mildest.Start, AsBad: make([]bool, len(months))}
	for i, m := range months {
		out.AsBad[i] = compareHarm(m.Guardrail, worst.Guardrail) == 0
	}
	return out
}

// compareHarm orders two outcomes of one guardrail: positive when a is worse
// than b, negative when b is, and 0 when they are equal (spec chapter 04 §15).
func compareHarm(a, b GuardrailResult) int {
	truth := func(v bool) int {
		if v {
			return 1
		}
		return 0
	}
	return cmp.Or(
		truth(a.Result == GuardrailBreaks)-truth(b.Result == GuardrailBreaks),
		// Only a debtFree can lack a tightest month: its debt never clears.
		truth(!a.HasTightest)-truth(!b.HasTightest),
		// Each kind leaves the other's margin at 0.
		cmp.Compare(round2(b.Margin), round2(a.Margin)),
		cmp.Compare(b.MarginMonths, a.MarginMonths),
		cmp.Compare(a.BreachMonths, b.BreachMonths),
	)
}

// WorstTiming reads a sweep in today's dollars: each outcome's amounts at its
// own candidate's prices, ranked again from those (spec chapter 04 §15).
func (d *Deflator) WorstTiming(w *WorstTiming) *WorstTiming {
	months := make([]StartMonth, len(w.Months))
	for i, m := range w.Months {
		m.Guardrail = d.shocked(m.prices).Guardrails([]GuardrailResult{m.Guardrail})[0]
		months[i] = m
	}
	return rankStartMonths(months)
}
