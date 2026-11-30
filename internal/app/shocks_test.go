package app

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// shocksBlock lays three shocks over todaysDollarsPlan: one that reaches
// every path, a fall that reaches neither (no path has an investment), and a
// cost.
const shocksBlock = `shocks:
  - name: Pay stops
    startDate: 2027-01
    effects:
      - {kind: events, events: [Salary], percent: -100, months: 2}
      - {kind: marketFall, drop: 30}
  - name: Roof
    startDate: 2026-06
    effects:
      - {kind: cost, amount: -2000, growth: inflation}
`

func shockedPlan() string {
	return strings.Replace(todaysDollarsPlan, "common:\n", shocksBlock+"common:\n", 1)
}

type shockJSONForTest struct {
	Name       string         `json:"name"`
	KeyFigures keyFiguresJSON `json:"keyFigures"`
	Guardrails []struct {
		Name   string `json:"name"`
		Result string `json:"result"`
	} `json:"guardrails"`
	Cash      map[string]json.RawMessage `json:"cash"`
	Total     map[string]json.RawMessage `json:"total"`
	NetWorth  map[string]json.RawMessage `json:"netWorth"`
	Unreached []int                      `json:"unreached"`
}

type resultsForTest struct {
	Rows    []rowJSON `json:"rows"`
	Metrics []struct {
		KeyFigures keyFiguresJSON     `json:"keyFigures"`
		Shocks     []shockJSONForTest `json:"shocks"`
	} `json:"metrics"`
	TodaysDollars struct {
		Rows    []rowJSON `json:"rows"`
		Metrics []struct {
			KeyFigures keyFiguresJSON     `json:"keyFigures"`
			Shocks     []shockJSONForTest `json:"shocks"`
		} `json:"metrics"`
	} `json:"todaysDollars"`
}

func differenceOf(t *testing.T, s map[string]json.RawMessage) []float64 {
	t.Helper()
	if len(s) != 1 {
		t.Errorf("a shock's series carries %d fields, want its difference alone", len(s))
	}
	var d []float64
	if err := json.Unmarshal(s["difference"], &d); err != nil {
		t.Fatal(err)
	}
	return d
}

// Spec chapter 02, Results JSON, metrics[].shocks: one entry per shock, in
// the plan's order, with the shocked path's key figures, guardrails, its
// difference from the scenario month by month, and the effects that reach
// nothing on it; in today's dollars, the converted paths' difference.
func TestResultsJSONCarriesShocks(t *testing.T) {
	f := forecastWith(t, shockedPlan(), ForecastInput{Optimize: true})
	raw, err := ResultsJSON(f, "test")
	if err != nil {
		t.Fatal(err)
	}
	var out resultsForTest
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	for i, m := range out.Metrics {
		if len(m.Shocks) != 2 || m.Shocks[0].Name != "Pay stops" || m.Shocks[1].Name != "Roof" {
			t.Fatalf("scenario %d: shocks %+v", i, m.Shocks)
		}
		pay, roof := m.Shocks[0], m.Shocks[1]
		if !reflect.DeepEqual(pay.Unreached, []int{1}) || roof.Unreached != nil {
			t.Errorf("scenario %d: unreached %v and %v, want [1] and none", i, pay.Unreached, roof.Unreached)
		}
		if len(pay.Guardrails) != 2 {
			t.Errorf("scenario %d: %d guardrails on a shocked path, want 2", i, len(pay.Guardrails))
		}
		cash := differenceOf(t, pay.Cash)
		if len(cash) != len(out.Rows) {
			t.Fatalf("difference has %d months, rows %d", len(cash), len(out.Rows))
		}
		for k, d := range cash {
			// A 4,000 salary stops in 2027-01 and 2027-02.
			want := 0.0
			switch {
			case k == 12:
				want = -4000
			case k > 12:
				want = -8000
			}
			if math.Abs(d-want) > 1e-9 {
				t.Errorf("scenario %d: cash difference in %s = %.2f, want %.2f", i, out.Rows[k].Date, d, want)
			}
		}
		total, netWorth := differenceOf(t, pay.Total), differenceOf(t, pay.NetWorth)
		if last := len(total) - 1; total[last] != pay.KeyFigures.EndingTotal-m.KeyFigures.EndingTotal ||
			netWorth[last] != pay.KeyFigures.EndingNetWorth-m.KeyFigures.EndingNetWorth {
			t.Errorf("scenario %d: the ending differences are not the key figures' difference", i)
		}
		// In today's dollars, the converted shocked path less the converted
		// scenario: zero before the roof, and in the last month the converted
		// ending cash less the scenario's.
		td := out.TodaysDollars.Metrics[i]
		today := differenceOf(t, td.Shocks[1].Cash)
		for k := range 5 {
			if today[k] != 0 {
				t.Errorf("scenario %d: today's-dollars difference in %s = %v, before the roof", i, out.Rows[k].Date, today[k])
			}
		}
		last := len(today) - 1
		if want := td.Shocks[1].KeyFigures.EndingCash - td.KeyFigures.EndingCash; today[last] != want {
			t.Errorf("scenario %d: today's-dollars ending difference %v, want %v", i, today[last], want)
		}
		if nominal := differenceOf(t, roof.Cash)[last]; !(today[last] > nominal) {
			t.Errorf("scenario %d: today's-dollars difference %.2f is not converted from %.2f", i, today[last], nominal)
		}
	}
}

// Spec chapter 02 and chapter 05: a plan's CSV and its scenarios' results are
// the same with shocks as without, apart from the shocked paths and the shock
// sizes, and a plan without shocks reports neither.
// The flip and the earliest month are not shocked.
func TestShocksChangeNothingElse(t *testing.T) {
	flip := &Flip{Scenario: "steady", Choice: "Car", Option: "None"}
	plain := forecastWith(t, todaysDollarsPlan, ForecastInput{Optimize: true, Flip: flip})
	shocked := forecastWith(t, shockedPlan(), ForecastInput{Optimize: true, Flip: flip})
	if plain.CSV != shocked.CSV {
		t.Error("shocks changed the CSV")
	}
	a, b := resultsOf(t, plain), resultsOf(t, shocked)
	for _, k := range []string{"rows", "comparisons", "flip", "csv", "scenarios"} {
		if !reflect.DeepEqual(a[k], b[k]) {
			t.Errorf("shocks changed %s", k)
		}
	}
	strip := func(v any) any {
		metrics := v.([]any)
		out := make([]any, len(metrics))
		for i, m := range metrics {
			copied := map[string]any{}
			for k, e := range m.(map[string]any) {
				if k != "shocks" && k != "shockSizeTargets" {
					copied[k] = e
				}
			}
			out[i] = copied
		}
		return out
	}
	if !reflect.DeepEqual(a["metrics"], strip(b["metrics"])) {
		t.Error("shocks changed the scenarios' metrics")
	}
	raw, err := ResultsJSON(plain, "test")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"shocks"`) || strings.Contains(string(raw), `"shockSizeTargets"`) {
		t.Error("a plan without shocks reports some")
	}
	if !strings.Contains(shocked.ConfigYAML, "shocks:\n    - name: Pay stops\n") {
		t.Errorf("the plan as run lost its shocks:\n%s", shocked.ConfigYAML)
	}
}

// Spec chapter 02, todaysDollars: a shocked path repeats its nominal results
// in today's dollars, every outcome and month included, apart from the
// amounts chapter 04 §12 converts.
func TestTodaysDollarsRepeatTheShocks(t *testing.T) {
	out := resultsOf(t, forecastWith(t, shockedPlan(), ForecastInput{Optimize: true}))
	today := out["todaysDollars"].(map[string]any)
	if !reflect.DeepEqual(masked(today["metrics"]), masked(out["metrics"])) {
		t.Error("beyond the amounts, today's-dollars shocks differ from the nominal")
	}
	if !strings.Contains(mustJSON(t, today["metrics"]), `"shocks"`) {
		t.Error("today's dollars carry no shocks")
	}
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// examples/shocks.yaml is a sound plan: it loads without a warning, and its
// one scenario reports every shock, the job loss breaking the cushion.
func TestTheShocksExampleRuns(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "examples", "shocks.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	f := forecastWith(t, string(data), ForecastInput{})
	if len(f.Warnings) != 0 {
		t.Errorf("warnings: %v", f.Warnings)
	}
	shocks := f.Result.Scenarios[0].Shocks
	if len(shocks) != 6 {
		t.Fatalf("%d shocks, want 6", len(shocks))
	}
	if g := shocks[0].Path.Guardrails[0]; g.Name != "Cushion" || g.Result != "breaks" || g.FirstBreach.String() != "2030-06" {
		t.Errorf("Lose my job: %+v, want Cushion to break from 2030-06", g)
	}
	if got := shocks[5].Path.KeyFigures.EndingTotal; math.Abs(got-4015824.62) > 0.005 {
		t.Errorf("Inflation surge: ending total %.2f, want 4015824.62", got)
	}
}

// Spec chapter 02, todaysDollars, and chapter 04 §12: under an inflation
// change a shocked path reads at its own price level, so its difference in
// today's dollars is its converted cash less the scenario's, not the nominal
// difference read at the plan's prices. The figures are the conformance
// case's "Surge".
func TestAnInflationShockReadsAtItsOwnPrices(t *testing.T) {
	doc, err := os.ReadFile(filepath.Join("..", "..", "testdata", "conformance", "shocks-inflation", "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	f := forecastWith(t, string(doc), ForecastInput{})
	raw, err := ResultsJSON(f, "test")
	if err != nil {
		t.Fatal(err)
	}
	var out resultsForTest
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	surge := out.Metrics[0].Shocks[0]
	tdSurge := out.TodaysDollars.Metrics[0].Shocks[0]
	if surge.Name != "Surge" || tdSurge.Name != "Surge" {
		t.Fatalf("first shock %q and %q, want Surge", surge.Name, tdSurge.Name)
	}
	nominal := differenceOf(t, surge.Cash)
	today := differenceOf(t, tdSurge.Cash)
	last := len(today) - 1
	if math.Abs(nominal[last]-(-6407.5252)) > 0.005 {
		t.Errorf("nominal ending cash difference %.4f, want -6407.5252", nominal[last])
	}
	if math.Abs(today[last]-(-6646.5154)) > 0.005 {
		t.Errorf("today's-dollars ending cash difference %.4f, want -6646.5154", today[last])
	}
	if want := tdSurge.KeyFigures.EndingCash - out.TodaysDollars.Metrics[0].KeyFigures.EndingCash; today[last] != want {
		t.Errorf("today's-dollars ending difference %v, want the converted cash less the scenario's, %v", today[last], want)
	}
	// Nothing differs before the shock starts in 2026-07, in either reading.
	for k := range 6 {
		if nominal[k] != 0 || today[k] != 0 {
			t.Errorf("%s: differences %v and %v before the shock", out.Rows[k].Date, nominal[k], today[k])
		}
	}
}
