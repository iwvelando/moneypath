package app

import (
	"slices"

	"github.com/iwvelando/moneypath/config"
	"github.com/iwvelando/moneypath/engine"
)

// BreakingPoint asks about one assumption on one active scenario's forecast.
type BreakingPoint struct {
	Scenario  string   `json:"scenario" yaml:"scenario"`
	Target    string   `json:"target" yaml:"target"`
	Guardrail string   `json:"guardrail" yaml:"guardrail"`
	Direction string   `json:"direction" yaml:"direction"`
	Limit     *float64 `json:"limit" yaml:"limit"`
	Increment *float64 `json:"increment" yaml:"increment"`
	MaxSteps  *float64 `json:"maxSteps" yaml:"maxSteps"`
}

type breakingPointJSON struct {
	Scenario        int      `json:"scenario"`
	Target          string   `json:"target"`
	Guardrail       string   `json:"guardrail"`
	Direction       string   `json:"direction"`
	Limit           float64  `json:"limit"`
	Increment       float64  `json:"increment"`
	Configured      float64  `json:"configured"`
	Outcome         string   `json:"outcome"`
	Value           *float64 `json:"value,omitempty"`
	Distance        *float64 `json:"distance,omitempty"`
	Percent         *float64 `json:"percent,omitempty"`
	Start           *float64 `json:"start,omitempty"`
	FirstBreachDate string   `json:"firstBreachDate,omitempty"`
}

func runBreakingPoint(q *BreakingPoint, f *Forecast) (*breakingPointJSON, error) {
	index := slices.IndexFunc(f.Result.Scenarios, func(sr *engine.ScenarioResult) bool {
		return sr.Name == q.Scenario
	})
	if index < 0 {
		return nil, refuse("Choose an active scenario in this forecast.")
	}
	cfg := f.Config
	sc := cfg.Scenarios[slices.IndexFunc(cfg.Scenarios, func(sc *config.Scenario) bool {
		return sc.ResolvedActive && sc.Name == q.Scenario
	})]
	i := slices.IndexFunc(cfg.Guardrails, func(g *config.Guardrail) bool { return g.Name == q.Guardrail })
	if i < 0 {
		return nil, refuse("Choose a guardrail from this plan.")
	}
	answer, err := engine.FindBreakingPoint(cfg, sc, f.Result.Scenarios[index], cfg.Guardrails[i], engine.BreakingPointSearch{
		Target: q.Target, Direction: q.Direction, Limit: q.Limit, Increment: q.Increment, MaxSteps: q.MaxSteps,
	})
	if err != nil {
		return nil, err
	}
	out := &breakingPointJSON{
		Scenario: index, Target: q.Target, Guardrail: q.Guardrail, Direction: q.Direction,
		Limit: *q.Limit, Increment: *q.Increment, Configured: answer.Configured, Outcome: answer.Outcome,
	}
	if answer.Outcome != "holdsThroughLimit" {
		out.FirstBreachDate = answer.Breach.String()
	}
	if answer.ShockSize {
		out.Start = &answer.Start
	}
	if answer.Outcome == "firstFailure" {
		out.Value = &answer.Value
		if !answer.NoDistance {
			out.Distance = &answer.Distance
		}
		if answer.HasPercent {
			out.Percent = &answer.Percent
		}
	}
	return out, nil
}
