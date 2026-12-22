package app

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

// Spec chapter 04 §15: the scenario is the one run, with the optimizer's
// chosen values in place, so the month the plan gives the shock has the
// outcome the run reports for it. In both readings.
func TestWorstTimingUsesTheScenarioAsRun(t *testing.T) {
	ask := &WorstTiming{Scenario: "bonus later", Shock: "Pay stops", Guardrail: "Cushion", From: "2026-01", To: "2028-12"}
	margins := map[bool]float64{}
	for _, optimize := range []bool{false, true} {
		raw, err := ResultsJSON(forecastWith(t, shockedPlan(), ForecastInput{Optimize: optimize, WorstTiming: ask}), "test")
		if err != nil {
			t.Fatal(err)
		}
		type reading struct {
			Metrics []struct {
				Shocks []struct {
					Guardrails []map[string]any `json:"guardrails"`
				} `json:"shocks"`
			} `json:"metrics"`
			WorstTiming struct {
				Scenario   int              `json:"scenario"`
				Configured string           `json:"configured"`
				Months     []map[string]any `json:"months"`
			} `json:"worstTiming"`
		}
		var out struct {
			reading
			TodaysDollars reading `json:"todaysDollars"`
		}
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatal(err)
		}
		for name, r := range map[string]reading{"nominal": out.reading, "today's dollars": out.TodaysDollars} {
			w := r.WorstTiming
			if w.Scenario != 1 || w.Configured != "2027-01" || len(w.Months) != 36 {
				t.Fatalf("%s: scenario %d, configured %s, %d months", name, w.Scenario, w.Configured, len(w.Months))
			}
			got := w.Months[12]
			delete(got, "startDate")
			delete(got, "breachMonths")
			if want := r.Metrics[1].Shocks[0].Guardrails[0]; !reflect.DeepEqual(got, want) {
				t.Errorf("%s, optimize %v: started in 2027-01 as the plan has it, got %v, want %v", name, optimize, got, want)
			}
		}
		margins[optimize] = out.WorstTiming.Months[12]["margin"].(float64)
	}
	if margins[false] == margins[true] {
		t.Error("the optimizer changed nothing, so this checks nothing")
	}
}

// Spec chapter 02: without the question there is no answer, and without an
// inflation rate only the nominal one.
func TestWorstTimingIsReportedOnlyWhenAsked(t *testing.T) {
	fields := func(doc string, ask *WorstTiming) (nominal, today bool) {
		raw, err := ResultsJSON(forecastWith(t, doc, ForecastInput{WorstTiming: ask}), "test")
		if err != nil {
			t.Fatal(err)
		}
		var out map[string]json.RawMessage
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatal(err)
		}
		_, nominal = out["worstTiming"]
		return nominal, strings.Contains(string(out["todaysDollars"]), `"worstTiming"`)
	}
	ask := &WorstTiming{Scenario: "steady", Shock: "Roof", Guardrail: "Cushion", From: "2026-01", To: "2026-12"}
	if nominal, today := fields(shockedPlan(), nil); nominal || today {
		t.Error("an answer to no question")
	}
	if nominal, today := fields(shockedPlan(), ask); !nominal || !today {
		t.Error("an answer is missing from a reading")
	}
	noRate := strings.Replace(shockedPlan(), ", inflationRate: 3.0", "", 1)
	if nominal, today := fields(noRate, ask); !nominal || today {
		t.Error("without a rate, only the nominal reading has an answer")
	}
}
