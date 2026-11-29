package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

// shockPlan names entries from every place a shock may: the baseline, an
// option's added entries and a scenario's own.
const shockPlan = `version: 2
simulation: {startDate: 2026-01, endDate: 2030-12, startingCash: 1000, inflationRate: 3}
guardrails:
  - {name: Cushion, kind: cashFloor, amount: 100}
shocks:
  - name: Recession
    startDate: 2027-06
    effects:
      - {months: 9, percent: -100, contributions: [IRA], events: [Salary, Freelance], kind: events}
      - {kind: marketFall, assets: [House], drop: 35}
      - {kind: returns, annualReturnRate: -5, months: 24, investments: [Brokerage]}
      - {kind: cost, months: 3, growth: inflation, amount: -400}
      - {months: 36, inflationRate: 8, kind: inflation}
  - name: One-off
    effects:
      - {kind: cost, amount: -1000}
common:
  events:
    - {name: Salary, amount: 3000}
  investments:
    - {name: Brokerage, startingValue: 1000}
  assets:
    - {name: House, value: 100000}
choices:
  - name: Job
    options:
      - name: Stay
      - name: Freelance
        remove: {events: [Salary]}
        events:
          - {name: Freelance, amount: 3500}
scenarios:
  - name: plan
    select: {Job: Stay}
    investments:
      - {name: IRA, startingValue: 100}
`

// Spec chapter 03, Shocks: a shock's start month defaults to the plan's, a
// cost lasts one month unless it says otherwise, and a market fall is one
// month.
func TestShocksResolve(t *testing.T) {
	cfg, warnings := mustLoad(t, shockPlan)
	if len(warnings) != 0 {
		t.Fatalf("warnings: %v", warnings)
	}
	recession, oneOff := cfg.Shocks[0], cfg.Shocks[1]
	if got := recession.ResolvedStart.String(); got != "2027-06" {
		t.Errorf("start = %s, want 2027-06", got)
	}
	if got := oneOff.ResolvedStart.String(); got != "2026-01" {
		t.Errorf("a shock with no start month starts at %s, want the plan's 2026-01", got)
	}
	for i, want := range []int{9, 1, 24, 3, 36} {
		if got := recession.Effects[i].ResolvedMonths; got != want {
			t.Errorf("effect %d lasts %d months, want %d", i+1, got, want)
		}
	}
	if got := oneOff.Effects[0].ResolvedMonths; got != 1 {
		t.Errorf("a cost with no months lasts %d, want 1", got)
	}
	if got := recession.Effects[3].Growth.Rate(); got != 3 {
		t.Errorf("a cost's growth of inflation resolves to %v, want the plan's 3", got)
	}
	e := recession.Effects[0]
	for m, want := range map[string]bool{"2027-05": false, "2027-06": true, "2028-02": true, "2028-03": false} {
		if got := e.ActiveAt(recession.ResolvedStart, ym(m)); got != want {
			t.Errorf("active in %s = %v, want %v", m, got, want)
		}
	}
}

// Spec chapter 03, Shocks, canonical form: shocks after guardrails and before
// common, a shock's keys and an effect's in their order, and fixed growth and
// absent settings left out. The written form reads back the same.
func TestShockCanonicalForm(t *testing.T) {
	cfg, _ := mustLoad(t, shockPlan)
	out, err := yaml.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(string(out), "\n")
	for i := range lines {
		lines[i] = strings.TrimSpace(lines[i])
	}
	text := strings.Join(lines, "\n")
	for _, want := range []string{
		"shocks:\n- name: Recession\nstartDate: 2027-06\neffects:\n",
		"- kind: events\nevents:\n- Salary\n- Freelance\ncontributions:\n- IRA\npercent: -100\nmonths: 9\n",
		"- kind: marketFall\nassets:\n- House\ndrop: 35\n",
		"- kind: returns\ninvestments:\n- Brokerage\nannualReturnRate: -5\nmonths: 24\n",
		"- kind: cost\namount: -400\ngrowth: inflation\nmonths: 3\n",
		"- kind: inflation\ninflationRate: 8\nmonths: 36\n",
		"- name: One-off\neffects:\n- kind: cost\namount: -1000\ncommon:\n",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("canonical form lacks\n%s\nin\n%s", want, out)
		}
	}
	if g, s, c := strings.Index(text, "guardrails:"), strings.Index(text, "shocks:"), strings.Index(text, "common:"); !(g < s && s < c) {
		t.Errorf("shocks are not between guardrails and common:\n%s", text)
	}
	again, _ := mustLoad(t, string(out))
	out2, err := yaml.Marshal(again)
	if err != nil {
		t.Fatal(err)
	}
	if string(out2) != string(out) {
		t.Errorf("the canonical form is not stable:\n%s\n---\n%s", out, out2)
	}
}

// Spec chapter 02, Problems JSON: a shock's problems carry their field and
// the shock and effect in words.
func TestShockProblemsNameTheirField(t *testing.T) {
	cases := []struct {
		name, shocks      string
		path, where, want string
		level             Level
	}{
		{"an unnamed shock is numbered",
			"[{effects: [{kind: cost, amount: -1}]}]",
			"shocks.0.name", "Shock 1", "The shock needs a name.", LevelError},
		{"an effect is numbered from 1",
			"[{name: Job, effects: [{kind: cost, amount: -1}, {kind: events, events: [Salary], months: 1}]}]",
			"shocks.0.effects.1.percent", "Shock “Job”, effect 2", "The percent is required.", LevelError},
		{"a listed name in words",
			"[{name: Job, effects: [{kind: events, events: [Salry], percent: -100, months: 1}]}]",
			"shocks.0.effects.0.events.0", "Shock “Job”, effect 1, event “Salry”", "No event in the plan is named “Salry”.", LevelError},
		{"an option's event can be named",
			"[{name: Job, effects: [{kind: events, events: [Bonus], percent: -100, months: 1}]}]",
			"", "", "", ""},
		{"an asset by name",
			"[{name: Crash, effects: [{kind: marketFall, drop: 10, assets: [Cabin]}]}]",
			"shocks.0.effects.0.assets.0", "Shock “Crash”, effect 1, asset “Cabin”", "No asset in the plan is named “Cabin”.", LevelError},
		{"a positive cost",
			"[{name: Win, effects: [{kind: cost, amount: 100}]}]",
			"shocks.0.effects.0.amount", "Shock “Win”, effect 1", "less than 0", LevelError},
		{"a fall of all",
			"[{name: Crash, effects: [{kind: marketFall, drop: 100}]}]",
			"", "", "", ""},
		{"a fall of more than all",
			"[{name: Crash, effects: [{kind: marketFall, drop: 100.5}]}]",
			"shocks.0.effects.0.drop", "Shock “Crash”, effect 1", "more than 0 and at most 100", LevelError},
		{"a percent of exactly -100",
			"[{name: Job, effects: [{kind: events, contributions: [Brokerage], percent: -100, months: 1}]}]",
			"", "", "", ""},
		{"two falls on every investment",
			"[{name: Crash, effects: [{kind: marketFall, drop: 10}, {kind: marketFall, drop: 20}]}]",
			"shocks.0.effects.1", "Shock “Crash”, effect 2", "List the investments", LevelError},
		{"a fall and a returns change on one investment",
			"[{name: Crash, effects: [{kind: marketFall, drop: 10}, {kind: returns, annualReturnRate: 0, months: 3}]}]",
			"", "", "", ""},
		{"a start in the plan's last month",
			"[{name: Late, startDate: 2030-01, effects: [{kind: cost, amount: -1}]}]",
			"", "", "", ""},
		{"a start before the plan",
			"[{name: Early, startDate: 2024-12, effects: [{kind: cost, amount: -1}]}]",
			"shocks.0.startDate", "Shock “Early”", "starts before the simulation does (2025-01)", LevelWarning},
		{"an inflation change",
			"[{name: Prices, effects: [{kind: inflation, inflationRate: 8, months: 12}]}]",
			"", "", "", ""},
		{"inflation just above -100",
			"[{name: Prices, effects: [{kind: inflation, inflationRate: -99.5, months: 12}]}]",
			"", "", "", ""},
		{"inflation of -100",
			"[{name: Prices, effects: [{kind: inflation, inflationRate: -100, months: 12}]}]",
			"shocks.0.effects.0.inflationRate", "Shock “Prices”, effect 1", "The inflation rate must be more than -100.", LevelError},
		{"inflation that is not a number",
			"[{name: Prices, effects: [{kind: inflation, inflationRate: .nan, months: 12}]}]",
			"shocks.0.effects.0.inflationRate", "Shock “Prices”, effect 1", "The inflation rate must be more than -100.", LevelError},
		{"inflation without a rate",
			"[{name: Prices, effects: [{kind: inflation, months: 12}]}]",
			"shocks.0.effects.0.inflationRate", "Shock “Prices”, effect 1", "The inflation rate is required.", LevelError},
		{"inflation without months",
			"[{name: Prices, effects: [{kind: inflation, inflationRate: 8}]}]",
			"shocks.0.effects.0.months", "Shock “Prices”, effect 1", "The number of months is required.", LevelError},
		{"inflation changed twice in one shock",
			"[{name: Prices, effects: [{kind: inflation, inflationRate: 8, months: 12}, {kind: inflation, inflationRate: 5, months: 24}]}]",
			"shocks.0.effects.1", "Shock “Prices”, effect 2", "A shock can have only one inflation change.", LevelError},
		{"inflation changed in two shocks",
			"[{name: Prices, effects: [{kind: inflation, inflationRate: 8, months: 12}]}, {name: Later, effects: [{kind: inflation, inflationRate: 5, months: 24}]}]",
			"", "", "", ""},
		{"an inflation rate on a returns change",
			"[{name: Flat, effects: [{kind: returns, annualReturnRate: 0, months: 3, inflationRate: 8}]}]",
			"shocks.0.effects.0.inflationRate", "Shock “Flat”, effect 1", "A returns change does not use an inflation rate, so this has no effect.", LevelWarning},
		{"a cost that follows a rate of 0, under a shock that raises inflation",
			"[{name: Prices, effects: [{kind: inflation, inflationRate: 8, months: 12}, {kind: cost, amount: -1, growth: inflation}]}]",
			"shocks.0.effects.1.growth", "Shock “Prices”, effect 2",
			"This follows the plan’s inflation rate, which is 0, so it stays the same, except under a shock that raises inflation.", LevelWarning},
		{"a cost that follows a rate of 0, with no shock that raises inflation",
			"[{name: Bill, effects: [{kind: cost, amount: -1, growth: inflation}]}]",
			"shocks.0.effects.0.growth", "Shock “Bill”, effect 1",
			"This follows the plan’s inflation rate, which is 0, so it stays the same.", LevelWarning},
		{"a fraction of a month",
			"[{name: Job, effects: [{kind: events, events: [Salary], percent: -100, months: 2.5}]}]",
			"shocks.0.effects.0.months", "Shock “Job”, effect 1", "whole number", LevelError},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			doc := sim + "shocks: " + tc.shocks + "\n" +
				"common: {events: [{name: Salary, amount: 1}], investments: [{name: Brokerage}], assets: [{name: House, value: 1}]}\n" +
				"choices: [{name: Job, options: [{name: Stay}, {name: Bonus, events: [{name: Bonus, amount: 1}]}]}]\n" +
				"scenarios: [{name: a, select: {Job: Stay}}]\n"
			problems := problemsOf(t, doc)
			if tc.path == "" {
				if len(problems) != 0 {
					t.Fatalf("want no problems, got %+v", problems)
				}
				return
			}
			p := findProblem(problems, tc.path)
			if p == nil {
				t.Fatalf("no problem at %s; got %+v", tc.path, problems)
			}
			if len(problems) != 1 {
				t.Errorf("want one problem, got %+v", problems)
			}
			if p.Level != tc.level || p.Where != tc.where || !strings.Contains(p.Message, tc.want) {
				t.Errorf("got %+v, want %s at %q containing %q", *p, tc.level, tc.where, tc.want)
			}
		})
	}
}

// AGENTS.md, User-facing text, for every problem a shock can raise except the
// list of kinds, which names them as a plan's file writes them, as the
// guardrail kinds are.
func TestShockProblemTextIsPlain(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "testdata", "problems", "shocks", "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	seen := 0
	for _, p := range problemsOf(t, string(data)) {
		if strings.HasPrefix(p.Message, "“windfall” is not a kind of effect.") {
			continue
		}
		seen++
		text := p.Where + " " + p.Message
		if m := configKey.FindString(text); m != "" && !strings.Contains(text, "“"+m+"”") {
			t.Errorf("%q names a config key, %q", p.String(), m)
		}
		if notation.MatchString(text) {
			t.Errorf("%q uses notation the reader must decode", p.String())
		}
		if !strings.HasSuffix(p.Message, ".") {
			t.Errorf("%q is not a complete sentence", p.Message)
		}
	}
	if seen < 40 {
		t.Errorf("only %d problems were raised; the plan is meant to break every rule", seen)
	}
}
