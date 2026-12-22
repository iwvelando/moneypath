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

// activeScenario finds an active scenario by name: its position in the run,
// and the scenario as run.
func activeScenario(f *Forecast, name string) (int, *config.Scenario, error) {
	index := slices.IndexFunc(f.Result.Scenarios, func(sr *engine.ScenarioResult) bool { return sr.Name == name })
	if index < 0 {
		return 0, nil, refuse("Choose an active scenario in this forecast.")
	}
	i := slices.IndexFunc(f.Config.Scenarios, func(sc *config.Scenario) bool { return sc.ResolvedActive && sc.Name == name })
	return index, f.Config.Scenarios[i], nil
}

func planGuardrail(cfg *config.Config, name string) (*config.Guardrail, error) {
	i := slices.IndexFunc(cfg.Guardrails, func(g *config.Guardrail) bool { return g.Name == name })
	if i < 0 {
		return nil, refuse("Choose a guardrail from this plan.")
	}
	return cfg.Guardrails[i], nil
}

func runBreakingPoint(q *BreakingPoint, f *Forecast) (*breakingPointJSON, error) {
	index, sc, err := activeScenario(f, q.Scenario)
	if err != nil {
		return nil, err
	}
	g, err := planGuardrail(f.Config, q.Guardrail)
	if err != nil {
		return nil, err
	}
	answer, err := engine.FindBreakingPoint(f.Config, sc, f.Result.Scenarios[index], g, engine.BreakingPointSearch{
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
