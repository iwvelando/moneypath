package conformance_test

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"github.com/iwvelando/moneypath/config"
	"github.com/iwvelando/moneypath/engine"
)

// planNames is every named event, investment and asset of a plan, each once.
func planNames(cfg *config.Config) (events, investments, assets []string) {
	sections := []*config.Section{&cfg.Common}
	for _, ch := range cfg.Choices {
		for _, o := range ch.Options {
			sections = append(sections, &o.Section)
		}
	}
	for _, sc := range cfg.Scenarios {
		sections = append(sections, &sc.Section)
	}
	add := func(list []string, name string) []string {
		if name == "" || slices.Contains(list, name) {
			return list
		}
		return append(list, name)
	}
	for _, s := range sections {
		for _, ev := range s.Events {
			events = add(events, ev.Name)
		}
		for _, inv := range s.Investments {
			investments = add(investments, inv.Name)
		}
		for _, a := range s.Assets {
			assets = add(assets, a.Name)
		}
	}
	return events, investments, assets
}

// yamlList writes names as a flow list of quoted strings.
func yamlList(names []string) string {
	quoted := make([]string, len(names))
	for i, name := range names {
		quoted[i] = strconv.Quote(name)
	}
	return "[" + strings.Join(quoted, ", ") + "]"
}

// Spec chapter 04 §13, over every conformance plan: a shock of each kind at
// the middle of the plan, naming every entry it can, leaves every month
// before it bit-identical to the scenario (and an inflation shock its start
// month too), and a change of 0 %, or inflation at the plan's own rate,
// leaves every month identical. The plan's CSV is the same with the shocks
// as without.
func TestShocksChangeNothingBeforeTheyStart(t *testing.T) {
	root := filepath.Join("..", "testdata", "conformance")
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	now, _ := config.ParseMonth(arbitraryNow)
	runs := 0
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		t.Run(e.Name(), func(t *testing.T) {
			dir := filepath.Join(root, e.Name())
			var mf manifest
			mdata, _ := os.ReadFile(filepath.Join(dir, "manifest.yaml"))
			if err := yaml.Unmarshal(mdata, &mf); err != nil {
				t.Fatal(err)
			}
			cdata, err := os.ReadFile(filepath.Join(dir, "config.yaml"))
			if err != nil {
				t.Fatal(err)
			}
			cfg, _, err := config.Parse(cdata)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := config.Validate(cfg, now); err != nil {
				t.Fatal(err)
			}
			if cfg.Shocks != nil {
				t.Skip("the plan has shocks of its own")
			}
			events, investments, assets := planNames(cfg)
			start, end := cfg.Simulation.ResolvedStart, cfg.Simulation.ResolvedEnd
			mid := start + (end-start+1)/2
			n := int(end-start) + 1

			var effects []string
			if len(events) > 0 || len(investments) > 0 {
				var lists []string
				if len(events) > 0 {
					lists = append(lists, "events: "+yamlList(events))
				}
				if len(investments) > 0 {
					lists = append(lists, "contributions: "+yamlList(investments))
				}
				effects = append(effects, "{kind: events, "+strings.Join(lists, ", ")+", percent: -60, months: 12}")
			}
			effects = append(effects, "{kind: cost, amount: -5000, growth: 4, months: 3}")
			fall := "{kind: marketFall, drop: 40"
			if len(assets) > 0 {
				fall += ", assets: " + yamlList(assets)
			}
			effects = append(effects, fall+"}")
			effects = append(effects, "{kind: returns, annualReturnRate: -30, months: 6}")
			effects = append(effects, "{kind: inflation, inflationRate: 11, months: 14}")

			var shocks strings.Builder
			shocks.WriteString("shocks:\n")
			for i, eff := range effects {
				fmt.Fprintf(&shocks, "  - name: shock %d\n    startDate: %s\n    effects: [%s]\n", i, mid, eff)
			}
			if len(events) > 0 || len(investments) > 0 {
				nothing := strings.Replace(effects[0], "percent: -60, months: 12", fmt.Sprintf("percent: 0, months: %d", n), 1)
				fmt.Fprintf(&shocks, "  - name: nothing\n    startDate: %s\n    effects: [%s]\n", start, nothing)
			}
			planRate := strconv.FormatFloat(cfg.Simulation.InflationRate, 'g', -1, 64)
			fmt.Fprintf(&shocks, "  - name: nothing at the plan's rate\n    startDate: %s\n    effects: [{kind: inflation, inflationRate: %s, months: %d}]\n", start, planRate, n)
			doc := strings.Replace(string(cdata), "\nscenarios:", "\n"+shocks.String()+"scenarios:", 1)
			shocked, _, err := config.Parse([]byte(doc))
			if err != nil {
				t.Fatal(err)
			}
			if _, err := config.Validate(shocked, now); err != nil {
				t.Fatalf("%v\n%s", err, shocks.String())
			}
			res, err := engine.Run(shocked, engine.Options{Optimize: mf.Optimize, Shocks: true})
			if err != nil {
				t.Fatal(err)
			}
			for _, sr := range res.Scenarios {
				for _, sh := range sr.Shocks {
					upTo := int(mid - start)
					switch {
					case strings.HasPrefix(sh.Name, "nothing"):
						upTo = n
					case sh.Name == fmt.Sprintf("shock %d", len(effects)-1):
						// The inflation shock: prices first differ the month after it starts.
						upTo = int(mid-start) + 1
					}
					runs++
					for _, pair := range []struct {
						name string
						a, b []float64
					}{
						{"liquid", sh.Path.Liquid, sr.Liquid}, {"total", sh.Path.Total, sr.Total},
						{"assets", sh.Path.Assets, sr.Assets}, {"liabilities", sh.Path.Liabilities, sr.Liabilities},
						{"netWorth", sh.Path.NetWorth, sr.NetWorth}, {"equity", sh.Path.Equity, sr.Equity},
					} {
						for i := 0; i < upTo; i++ {
							if math.Float64bits(pair.a[i]) != math.Float64bits(pair.b[i]) {
								t.Errorf("%s, %s: %s in month %d differs: %v, scenario %v", sr.Name, sh.Name, pair.name, i, pair.a[i], pair.b[i])
								break
							}
						}
					}
				}
			}
		})
	}
	if runs < 150 {
		t.Errorf("only %d shocked paths were checked", runs)
	}
}
