package conformance_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"testing"

	"github.com/iwvelando/moneypath/config"
	"github.com/iwvelando/moneypath/internal/app"
)

type breakingPointCase struct {
	Ask   app.BreakingPoint   `yaml:"ask"`
	Want  breakingPointAnswer `yaml:"want"`
	Error string              `yaml:"error"`
}

type breakingPointAnswer struct {
	Configured      float64  `json:"configured" yaml:"configured"`
	Outcome         string   `json:"outcome" yaml:"outcome"`
	Value           *float64 `json:"value" yaml:"value"`
	Distance        *float64 `json:"distance" yaml:"distance"`
	Percent         *float64 `json:"percent" yaml:"percent"`
	FirstBreachDate string   `json:"firstBreachDate" yaml:"firstBreachDate"`
}

// scenarioTargets pins one scenario's assumptions and their ranking
// searches as Results JSON reports them (spec chapter 08).
type scenarioTargets struct {
	Scenario string           `yaml:"scenario"`
	Targets  []breakingTarget `yaml:"targets"`
}

type breakingTarget struct {
	ID        string         `json:"id" yaml:"id"`
	Name      string         `json:"name" yaml:"name"`
	Kind      string         `json:"kind" yaml:"kind"`
	Value     float64        `json:"value" yaml:"value"`
	Ranking   *rankingSearch `json:"ranking" yaml:"ranking"`
	NotRanked string         `json:"notRanked" yaml:"notRanked"`
}

type rankingSearch struct {
	Limit     float64 `json:"limit" yaml:"limit"`
	Increment float64 `json:"increment" yaml:"increment"`
}

func compareBreakingPointTargets(t *testing.T, plan []byte, now config.Month, optimize bool, want []scenarioTargets) {
	t.Helper()
	if len(want) == 0 {
		return
	}
	f, err := app.RunForecast(app.ForecastInput{ConfigYAML: plan, Now: now, Optimize: optimize})
	if err != nil {
		t.Fatal(err)
	}
	data, err := app.ResultsJSON(f, "test")
	if err != nil {
		t.Fatal(err)
	}
	var payload struct {
		Scenarios []string `json:"scenarios"`
		Metrics   []struct {
			BreakingPointTargets []json.RawMessage `json:"breakingPointTargets"`
		} `json:"metrics"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatal(err)
	}
	for _, w := range want {
		i := slices.Index(payload.Scenarios, w.Scenario)
		if i < 0 {
			t.Errorf("no scenario %q", w.Scenario)
			continue
		}
		var got []breakingTarget
		for _, raw := range payload.Metrics[i].BreakingPointTargets {
			// Unknown fields fail the check: the list is pinned whole.
			dec := json.NewDecoder(bytes.NewReader(raw))
			dec.DisallowUnknownFields()
			var target breakingTarget
			if err := dec.Decode(&target); err != nil {
				t.Fatalf("%s: %v in %s", w.Scenario, err, raw)
			}
			got = append(got, target)
		}
		if !reflect.DeepEqual(got, w.Targets) {
			g, _ := json.Marshal(got)
			x, _ := json.Marshal(w.Targets)
			t.Errorf("%s targets =\n%s\nwant\n%s", w.Scenario, g, x)
		}
	}
}

func compareBreakingPoints(t *testing.T, plan []byte, now config.Month, optimize bool, csv string, cases []breakingPointCase) {
	t.Helper()
	for i, tc := range cases {
		t.Run(fmt.Sprintf("breakingPoint/%d", i), func(t *testing.T) {
			input := app.ForecastInput{ConfigYAML: plan, Now: now, Optimize: optimize}
			baseline, err := app.RunForecast(input)
			if err != nil {
				t.Fatal(err)
			}
			input.BreakingPoint = &tc.Ask
			f, err := app.RunForecast(input)
			if tc.Error != "" {
				if err == nil || err.Error() != tc.Error {
					t.Fatalf("error = %v, want %q", err, tc.Error)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if f.CSV != csv || f.ConfigYAML != baseline.ConfigYAML || !reflect.DeepEqual(f.Result, baseline.Result) {
				t.Fatal("the question changed the forecast or downloads")
			}
			data, err := app.ResultsJSON(f, "test")
			if err != nil {
				t.Fatal(err)
			}
			var payload struct {
				BreakingPoint *breakingPointAnswer `json:"breakingPoint"`
			}
			if err := json.Unmarshal(data, &payload); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(payload.BreakingPoint, &tc.Want) {
				got, _ := json.Marshal(payload.BreakingPoint)
				want, _ := json.Marshal(tc.Want)
				t.Fatalf("answer = %s, want %s", got, want)
			}
		})
	}
}
