package conformance_test

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"slices"
	"testing"

	"gopkg.in/yaml.v3"

	"github.com/iwvelando/moneypath/config"
	"github.com/iwvelando/moneypath/internal/app"
)

// worstTimingCase is one worst-timing question and its answer (spec chapter
// 08). Months lists the start months whose whole outcome is pinned.
type worstTimingCase struct {
	Ask                app.WorstTiming `yaml:"ask"`
	Configured         string          `yaml:"configured"`
	Breaks             []monthSpan     `yaml:"breaks"`
	worstTimingReading `yaml:",inline"`
	TodaysDollars      *worstTimingReading `yaml:"todaysDollars"`
	Error              string              `yaml:"error"`
}

// worstTimingReading is what the nominal and the today's-dollars answers
// each say for themselves.
type worstTimingReading struct {
	Worst       string             `yaml:"worst"`
	WorstMonths []monthSpan        `yaml:"worstMonths"`
	Mildest     string             `yaml:"mildest"`
	Months      []startMonthMetric `yaml:"months"`
}

type startMonthMetric struct {
	StartDate       string `yaml:"startDate"`
	BreachMonths    int    `yaml:"breachMonths"`
	guardrailMetric `yaml:",inline"`
}

type worstTimingAnswer struct {
	Scenario    int               `json:"scenario"`
	Shock       string            `json:"shock"`
	Guardrail   string            `json:"guardrail"`
	From        string            `json:"from"`
	To          string            `json:"to"`
	Configured  string            `json:"configured"`
	Months      []startMonthEntry `json:"months"`
	Breaks      []monthSpan       `json:"breaks"`
	Worst       string            `json:"worst"`
	WorstMonths []monthSpan       `json:"worstMonths"`
	Mildest     string            `json:"mildest"`
}

type startMonthEntry struct {
	StartDate    string `json:"startDate"`
	BreachMonths int    `json:"breachMonths"`
	reportedGuardrail
}

// reportedGuardrail is a guardrail's result as Results JSON gives it.
type reportedGuardrail struct {
	Name            string  `json:"name"`
	Kind            string  `json:"kind"`
	Result          string  `json:"result"`
	FirstBreachDate string  `json:"firstBreachDate"`
	TightestDate    string  `json:"tightestDate"`
	Margin          float64 `json:"margin"`
	MarginMonths    int     `json:"marginMonths"`
	Owed            float64 `json:"owed"`
}

// shocksReport is the part of Results JSON a shocked path's guardrails are in.
type shocksReport struct {
	Metrics []struct {
		Shocks []struct {
			Name       string              `json:"name"`
			Guardrails []reportedGuardrail `json:"guardrails"`
		} `json:"shocks"`
	} `json:"metrics"`
}

func (r shocksReport) guardrail(scenario int, shock, guardrail string) (reportedGuardrail, bool) {
	for _, sh := range r.Metrics[scenario].Shocks {
		for _, g := range sh.Guardrails {
			if sh.Name == shock && g.Name == guardrail {
				return g, true
			}
		}
	}
	return reportedGuardrail{}, false
}

func resultsOf(t *testing.T, in app.ForecastInput) (*app.Forecast, []byte) {
	t.Helper()
	f, err := app.RunForecast(in)
	if err != nil {
		t.Fatal(err)
	}
	data, err := app.ResultsJSON(f, "test")
	if err != nil {
		t.Fatal(err)
	}
	return f, data
}

func compareWorstTimings(t *testing.T, plan []byte, now config.Month, optimize bool, csv string, cases []worstTimingCase) {
	t.Helper()
	for i, tc := range cases {
		t.Run(fmt.Sprintf("worstTiming/%d", i), func(t *testing.T) {
			input := app.ForecastInput{ConfigYAML: plan, Now: now, Optimize: optimize}
			_, plain := resultsOf(t, input)
			input.WorstTiming = &tc.Ask
			if tc.Error != "" {
				if _, err := app.RunForecast(input); err == nil || err.Error() != tc.Error {
					t.Fatalf("error = %v, want %q", err, tc.Error)
				}
				return
			}
			f, data := resultsOf(t, input)
			if f.CSV != csv {
				t.Error("the question changed the CSV")
			}

			// Apart from the answers, the results are what the plan
			// reports without the question.
			var asked, unasked map[string]any
			if json.Unmarshal(data, &asked) != nil || json.Unmarshal(plain, &unasked) != nil {
				t.Fatal("results are not JSON")
			}
			delete(asked, "worstTiming")
			if today, ok := asked["todaysDollars"].(map[string]any); ok {
				delete(today, "worstTiming")
			}
			if !reflect.DeepEqual(asked, unasked) {
				t.Error("the question changed what the results report")
			}

			var got struct {
				WorstTiming   *worstTimingAnswer `json:"worstTiming"`
				TodaysDollars *struct {
					WorstTiming *worstTimingAnswer `json:"worstTiming"`
				} `json:"todaysDollars"`
			}
			if err := json.Unmarshal(data, &got); err != nil {
				t.Fatal(err)
			}
			if got.WorstTiming == nil {
				t.Fatal("no answer")
			}
			compareWorstTiming(t, "nominal", tc, tc.worstTimingReading, *got.WorstTiming)
			if (got.TodaysDollars == nil) != (tc.TodaysDollars == nil) {
				t.Fatal("today's dollars pinned without a reading, or the reverse")
			}
			if tc.TodaysDollars != nil {
				if got.TodaysDollars.WorstTiming == nil {
					t.Fatal("no answer in today's dollars")
				}
				compareWorstTiming(t, "today's dollars", tc, *tc.TodaysDollars, *got.TodaysDollars.WorstTiming)
			}
			compareWithRewrittenPlan(t, plan, now, optimize, *got.WorstTiming, func(raw []byte) (r shocksReport) {
				if err := json.Unmarshal(raw, &r); err != nil {
					t.Fatal(err)
				}
				return r
			})
			if tc.TodaysDollars != nil {
				compareWithRewrittenPlan(t, plan, now, optimize, *got.TodaysDollars.WorstTiming, func(raw []byte) shocksReport {
					var r struct {
						TodaysDollars shocksReport `json:"todaysDollars"`
					}
					if err := json.Unmarshal(raw, &r); err != nil {
						t.Fatal(err)
					}
					return r.TodaysDollars
				})
			}
		})
	}
}

func compareWorstTiming(t *testing.T, label string, tc worstTimingCase, want worstTimingReading, got worstTimingAnswer) {
	t.Helper()
	a := tc.Ask
	if got.Shock != a.Shock || got.Guardrail != a.Guardrail || got.From != a.From || got.To != a.To {
		t.Errorf("%s: the answer repeats another question: %+v", label, got)
	}
	if got.Configured != tc.Configured {
		t.Errorf("%s: configured = %s, want %s", label, got.Configured, tc.Configured)
	}
	if got.Breaks == nil || !slices.Equal(got.Breaks, tc.Breaks) {
		t.Errorf("%s: breaks = %v, want %v", label, got.Breaks, tc.Breaks)
	}
	if got.Worst != want.Worst || got.Mildest != want.Mildest {
		t.Errorf("%s: worst %s and mildest %s, want %s and %s", label, got.Worst, got.Mildest, want.Worst, want.Mildest)
	}
	if !slices.Equal(got.WorstMonths, want.WorstMonths) {
		t.Errorf("%s: worstMonths = %v, want %v", label, got.WorstMonths, want.WorstMonths)
	}
	from, _ := config.ParseMonth(a.From)
	to, _ := config.ParseMonth(a.To)
	if len(got.Months) != int(to-from)+1 {
		t.Fatalf("%s: %d start months, want %d", label, len(got.Months), int(to-from)+1)
	}
	for i, m := range got.Months {
		if month := from + config.Month(i); m.StartDate != month.String() {
			t.Errorf("%s: start month %d is %s, want %s", label, i, m.StartDate, month)
		}
		if (m.BreachMonths == 0) != (m.Result == "holds") {
			t.Errorf("%s: %s %s with %d months in breach", label, m.StartDate, m.Result, m.BreachMonths)
		}
	}
	for _, w := range want.Months {
		i := slices.IndexFunc(got.Months, func(m startMonthEntry) bool { return m.StartDate == w.StartDate })
		if i < 0 {
			t.Errorf("%s: no start month %s", label, w.StartDate)
			continue
		}
		have := startMonthMetric{StartDate: w.StartDate, BreachMonths: got.Months[i].BreachMonths,
			guardrailMetric: guardrailMetric(got.Months[i].reportedGuardrail)}
		if math.Abs(have.Margin-w.Margin) <= 0.01 {
			have.Margin = w.Margin
		}
		if math.Abs(have.Owed-w.Owed) <= 0.01 {
			have.Owed = w.Owed
		}
		if have != w {
			t.Errorf("%s: start month\n want %+v\n  got %+v", label, w, have)
		}
	}
}

// compareWithRewrittenPlan writes each start month into the plan by hand: the
// shocked path that plan reports must have exactly the outcome the sweep gave
// (spec chapter 04 §15).
func compareWithRewrittenPlan(t *testing.T, plan []byte, now config.Month, optimize bool, got worstTimingAnswer, read func([]byte) shocksReport) {
	t.Helper()
	for _, m := range got.Months {
		var doc map[string]any
		if err := yaml.Unmarshal(plan, &doc); err != nil {
			t.Fatal(err)
		}
		for _, sh := range doc["shocks"].([]any) {
			if sh := sh.(map[string]any); sh["name"] == got.Shock {
				sh["startDate"] = m.StartDate
			}
		}
		rewritten, err := yaml.Marshal(doc)
		if err != nil {
			t.Fatal(err)
		}
		_, data := resultsOf(t, app.ForecastInput{ConfigYAML: rewritten, Now: now, Optimize: optimize})
		want, ok := read(data).guardrail(got.Scenario, got.Shock, got.Guardrail)
		if !ok {
			t.Fatalf("the plan with %s in %s reports no result", got.Shock, m.StartDate)
		}
		if m.reportedGuardrail != want {
			t.Errorf("%s in %s:\n the plan reports %+v\n the sweep says  %+v", got.Shock, m.StartDate, want, m.reportedGuardrail)
		}
	}
}
