package app

import (
	"slices"

	"github.com/iwvelando/moneypath/config"
	"github.com/iwvelando/moneypath/engine"
)

// WorstTiming asks in which start month, from From to To, one shock hurts one
// guardrail most on one active scenario (spec chapter 04 §15; chapter 02,
// WASM bridge).
type WorstTiming struct {
	Scenario  string `json:"scenario" yaml:"scenario"`
	Shock     string `json:"shock" yaml:"shock"`
	Guardrail string `json:"guardrail" yaml:"guardrail"`
	From      string `json:"from" yaml:"from"`
	To        string `json:"to" yaml:"to"`
}

// WorstTimingResult answers a WorstTiming.
type WorstTimingResult struct {
	WorstTiming
	// ScenarioIndex indexes the run's active scenarios.
	ScenarioIndex int
	// Configured is the start month the plan gives the shock.
	Configured config.Month
	Sweep      *engine.WorstTiming
}

// runWorstTiming answers a question of the finished forecast f, on the plan
// as it was run. f is left untouched.
func runWorstTiming(q *WorstTiming, f *Forecast) (*WorstTimingResult, error) {
	cfg := f.Config
	index, sc, err := activeScenario(f, q.Scenario)
	if err != nil {
		return nil, err
	}
	i := slices.IndexFunc(cfg.Shocks, func(sh *config.Shock) bool { return sh.Name == q.Shock })
	if i < 0 {
		return nil, refuse("Choose a shock from this plan.")
	}
	g, err := planGuardrail(cfg, q.Guardrail)
	if err != nil {
		return nil, err
	}
	from, to, err := monthRange(q.From, q.To, cfg.Simulation.ResolvedStart, cfg.Simulation.ResolvedEnd)
	if err != nil {
		return nil, err
	}
	sweep, err := engine.FindWorstTiming(cfg, sc, cfg.Shocks[i], g, from, to)
	if err != nil {
		return nil, err
	}
	return &WorstTimingResult{WorstTiming: *q, ScenarioIndex: index, Configured: cfg.Shocks[i].ResolvedStart, Sweep: sweep}, nil
}

// worstTimingJSON answers a worst-timing question (spec chapter 02, Results
// JSON, worstTiming).
type worstTimingJSON struct {
	Scenario    int              `json:"scenario"`
	Shock       string           `json:"shock"`
	Guardrail   string           `json:"guardrail"`
	From        string           `json:"from"`
	To          string           `json:"to"`
	Configured  string           `json:"configured"`
	Months      []startMonthJSON `json:"months"`
	Breaks      []monthSpanJSON  `json:"breaks"`
	Worst       string           `json:"worst"`
	WorstMonths []monthSpanJSON  `json:"worstMonths"`
	Mildest     string           `json:"mildest"`
}

type startMonthJSON struct {
	StartDate    string `json:"startDate"`
	BreachMonths int    `json:"breachMonths"`
	guardrailJSON
}

// worstTimingOf renders an answer, read in today's dollars when d is not nil;
// nil without one.
func worstTimingOf(w *WorstTimingResult, d *engine.Deflator) *worstTimingJSON {
	if w == nil {
		return nil
	}
	sweep := w.Sweep
	if d != nil {
		sweep = d.WorstTiming(sweep)
	}
	out := &worstTimingJSON{
		Scenario:   w.ScenarioIndex,
		Shock:      w.Shock,
		Guardrail:  w.Guardrail,
		From:       w.From,
		To:         w.To,
		Configured: w.Configured.String(),
		Months:     make([]startMonthJSON, len(sweep.Months)),
		Worst:      sweep.Worst.String(),
		Mildest:    sweep.Mildest.String(),
	}
	breaks := make([]bool, len(sweep.Months))
	for i, m := range sweep.Months {
		breaks[i] = m.Guardrail.Result == engine.GuardrailBreaks
		out.Months[i] = startMonthJSON{
			StartDate:     m.Start.String(),
			BreachMonths:  m.Guardrail.BreachMonths,
			guardrailJSON: guardrailsJSON([]engine.GuardrailResult{m.Guardrail})[0],
		}
	}
	first := sweep.Months[0].Start
	out.Breaks = spansJSON(stretches(first, breaks))
	out.WorstMonths = spansJSON(stretches(first, sweep.AsBad))
	return out
}
