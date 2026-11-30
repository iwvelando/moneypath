package app

import (
	"encoding/json"
	"reflect"
	"testing"

	"github.com/iwvelando/moneypath/config"
	"github.com/iwvelando/moneypath/engine"
)

// breakingPointPlan gives a scenario an entry of each kind in both resolved
// lists, so the order and numbering of its assumptions are visible.
const breakingPointPlan = `
version: 2
simulation: {startDate: 2026-01, endDate: 2026-03, startingCash: 1000, cashInterestRate: 2}
guardrails:
  - {name: Cushion, kind: cashFloor, amount: 0}
common:
  events:
    - {name: Salary, amount: 500}
    - {amount: -20}
  investments:
    - {name: Fund, startingValue: 100, annualReturnRate: 5}
scenarios:
  - name: own entries
    events:
      - {name: Trip, amount: -300}
    investments:
      - {name: Brokerage, startingValue: 100, annualReturnRate: 7}
`

func TestBreakingPointTargetsListOwnEntriesBeforeShared(t *testing.T) {
	f, err := RunForecast(ForecastInput{ConfigYAML: []byte(breakingPointPlan), Now: breakingPointNow(t)})
	if err != nil {
		t.Fatal(err)
	}
	data, err := ResultsJSON(f, "test")
	if err != nil {
		t.Fatal(err)
	}
	var payload struct {
		Metrics []struct {
			BreakingPointTargets []engine.BreakingPointTarget `json:"breakingPointTargets"`
		} `json:"metrics"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatal(err)
	}
	rank := func(limit, increment float64) *engine.BreakingPointRanking {
		return &engine.BreakingPointRanking{Limit: limit, Increment: increment}
	}
	want := []engine.BreakingPointTarget{
		{ID: "event-1", Name: "Trip", Kind: "eventAmount", Value: -300, Ranking: rank(-600, 3)},
		{ID: "event-2", Name: "Salary", Kind: "eventAmount", Value: 500, Ranking: rank(0, 5)},
		{ID: "event-3", Name: "Event 3", Kind: "eventAmount", Value: -20, Ranking: rank(-40, 0.2)},
		{ID: "investment-1", Name: "Brokerage", Kind: "investmentReturn", Value: 7, Ranking: rank(-10, 0.1)},
		{ID: "investment-2", Name: "Fund", Kind: "investmentReturn", Value: 5, Ranking: rank(-10, 0.1)},
		{ID: "cash", Name: "Cash interest rate", Kind: "cashRate", Value: 2, Ranking: rank(0, 0.1)},
	}
	if got := payload.Metrics[0].BreakingPointTargets; !reflect.DeepEqual(got, want) {
		t.Fatalf("targets = %+v, want %+v", got, want)
	}
}

// Every candidate is written into the plan as run; the reply must still
// report the forecast as it was, assumptions included.
func TestBreakingPointLeavesTheReplyAsTheRunReportsIt(t *testing.T) {
	limit, increment := 2000.0, 100.0
	for _, ask := range []BreakingPoint{
		{Scenario: "own entries", Target: "event-2", Guardrail: "Cushion", Direction: "increase", Limit: &limit, Increment: &increment},
		{Scenario: "own entries", Target: "event-1", Guardrail: "Cushion", Direction: "decrease", Limit: &[]float64{-5000}[0], Increment: &increment},
	} {
		in := ForecastInput{ConfigYAML: []byte(breakingPointPlan), Now: breakingPointNow(t)}
		baseline, err := RunForecast(in)
		if err != nil {
			t.Fatal(err)
		}
		want, err := ResultsJSON(baseline, "test")
		if err != nil {
			t.Fatal(err)
		}
		in.BreakingPoint = &ask
		asked, err := RunForecast(in)
		if err != nil {
			t.Fatal(err)
		}
		if asked.BreakingPoint == nil {
			t.Fatalf("%s: no answer", ask.Target)
		}
		asked.BreakingPoint = nil
		got, err := ResultsJSON(asked, "test")
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != string(want) {
			t.Fatalf("%s: asking changed the reply:\n got %s\nwant %s", ask.Target, got, want)
		}
	}
}

func breakingPointNow(t *testing.T) config.Month {
	t.Helper()
	now, err := config.ParseMonth("2026-01")
	if err != nil {
		t.Fatal(err)
	}
	return now
}
