package conformance_test

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"github.com/iwvelando/moneypath/config"
	"github.com/iwvelando/moneypath/internal/app"
)

// parityQuestions is what a parity case asks beside its forecast: every
// question its manifest pins, in the shape the bridge takes (chapter 02).
type parityQuestions struct {
	Optimize       bool                `yaml:"optimize"`
	Earliest       []earliestCase      `yaml:"earliest"`
	BreakingPoints []breakingPointCase `yaml:"breakingPoints"`
	WorstTimings   []worstTimingCase   `yaml:"worstTimings"`
}

// TestNativeWASMParity is the parity check of spec chapter 08: for every
// conformance config, the results from the native engine, which the fixtures
// are checked against, and from the WASM build, which the site ships, must
// be byte-identical, unrounded numbers included, and so must the answer to
// each question the manifest asks.
func TestNativeWASMParity(t *testing.T) {
	wasm := wasmRunner(t)
	if wasm == nil {
		t.Skip("short mode, or node not available; parity check skipped")
	}
	now, err := config.ParseMonth(arbitraryNow)
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join("..", "testdata", "conformance")
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		t.Run(e.Name(), func(t *testing.T) {
			t.Parallel()
			dir := filepath.Join(root, e.Name())
			mdata, err := os.ReadFile(filepath.Join(dir, "manifest.yaml"))
			if err != nil {
				t.Fatal(err)
			}
			var ask parityQuestions
			if err := yaml.Unmarshal(mdata, &ask); err != nil {
				t.Fatal(err)
			}
			configPath := filepath.Join(dir, "config.yaml")
			plan, err := os.ReadFile(configPath)
			if err != nil {
				t.Fatal(err)
			}

			check := func(label string, in app.ForecastInput, question string) {
				t.Helper()
				in.ConfigYAML, in.Now, in.Optimize = plan, now, ask.Optimize
				f, err := app.RunForecast(in)
				if err != nil {
					t.Fatalf("%s: %v", label, err)
				}
				// The version a build without one reports.
				native, err := app.ResultsJSON(f, "dev")
				if err != nil {
					t.Fatal(err)
				}
				options := fmt.Sprintf(`{"optimize":%v,"now":%q%s}`, ask.Optimize, arbitraryNow, question)
				if got := wasm(configPath, options, "forecast"); got != string(native) {
					t.Errorf("%s: results differ between the native and WASM builds: %s", label, firstDifference(string(native), got))
				}
			}
			question := func(name string, q any) string {
				t.Helper()
				data, err := json.Marshal(q)
				if err != nil {
					t.Fatal(err)
				}
				return fmt.Sprintf(`,%q:%s`, name, data)
			}

			check("forecast", app.ForecastInput{}, "")
			for i, c := range ask.Earliest {
				a := c.Ask
				check(fmt.Sprintf("earliest/%d", i), app.ForecastInput{Earliest: &app.Earliest{
					Scenario: a.Scenario, Entry: a.Entry, Field: a.Field, From: a.From, To: a.To, Guardrails: a.Guardrails,
				}}, question("earliest", map[string]any{
					"scenario": a.Scenario, "entry": a.Entry, "field": a.Field, "from": a.From, "to": a.To, "guardrails": a.Guardrails,
				}))
			}
			for i, c := range ask.BreakingPoints {
				if c.Error == "" {
					check(fmt.Sprintf("breakingPoint/%d", i), app.ForecastInput{BreakingPoint: &c.Ask}, question("breakingPoint", c.Ask))
				}
			}
			for i, c := range ask.WorstTimings {
				if c.Error == "" {
					check(fmt.Sprintf("worstTiming/%d", i), app.ForecastInput{WorstTiming: &c.Ask}, question("worstTiming", c.Ask))
				}
			}
		})
	}
}

// firstDifference shows two strings around the first byte they differ in.
func firstDifference(a, b string) string {
	i := 0
	for i < min(len(a), len(b)) && a[i] == b[i] {
		i++
	}
	around := func(s string) string { return s[max(0, min(i, len(s))-60):min(i+40, len(s))] }
	return fmt.Sprintf("at byte %d\n native: %s\n   wasm: %s", i, around(a), around(b))
}

// fused matches the instructions that multiply and add with one rounding.
var fused = regexp.MustCompile(`\(([^()]*\.go:\d+)\)\s+(FN?M(?:ADD|SUB)[SD])\b`)

// TestNoFusedArithmetic holds the source to spec chapter 02, Determinism:
// where a processor can, Go compiles x*y + z to one instruction that rounds
// once, and WASM, which has none, rounds twice. An explicit conversion,
// float64(x*y) + z, asks for both roundings everywhere. The build is for
// arm64, which fuses, whatever machine runs the test.
func TestNoFusedArithmetic(t *testing.T) {
	build := exec.Command("go", "build", "-gcflags=github.com/iwvelando/moneypath/...=-S",
		"../config", "../engine", "../internal/...", "../render")
	build.Env = append(os.Environ(), "GOOS=linux", "GOARCH=arm64", "CGO_ENABLED=0")
	out, err := build.CombinedOutput()
	if err != nil {
		t.Fatalf("building for arm64: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "FMULD") {
		t.Fatal("the listing has no floating-point multiplication, so it shows nothing about fused ones")
	}
	var places []string
	for _, m := range fused.FindAllStringSubmatch(string(out), -1) {
		places = append(places, filepath.Join(filepath.Base(filepath.Dir(m[1])), filepath.Base(m[1])))
	}
	slices.Sort(places)
	for _, p := range slices.Compact(places) {
		t.Errorf("%s: a multiplication is fused with an addition; write float64(x*y) + z", p)
	}
}

func runCmd(t *testing.T, name string, args ...string) string {
	t.Helper()
	cmd := exec.Command(name, args...)
	out, err := cmd.Output()
	if err != nil {
		stderr := ""
		if ee, ok := err.(*exec.ExitError); ok {
			stderr = string(ee.Stderr)
		}
		t.Fatalf("%s %s: %v\n%s", name, strings.Join(args, " "), err, stderr)
	}
	return string(out)
}
