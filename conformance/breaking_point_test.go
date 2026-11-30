package conformance_test

import (
	"encoding/json"
	"fmt"
	"reflect"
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
	FirstBreachDate string   `json:"firstBreachDate" yaml:"firstBreachDate"`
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
