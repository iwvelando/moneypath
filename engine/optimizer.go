package engine

import (
	"fmt"
	"math"
	"strconv"

	"gopkg.in/yaml.v3"

	"github.com/iwvelando/moneypath/config"
	"github.com/iwvelando/moneypath/internal/money"
)

// runOptimized implements spec chapter 04 §7: adjust each event carrying an
// optimize block while holding its scenario to the target's floor. That is
// the guardrail the block names, or else the emergency-fund floor, which is
// each candidate plan's own emergency-fund target.
// Negative amount targets maximize affordable spending within their bounds;
// other targets require the smallest adjustment from the configured original.
// Chosen values are written back into cfg before the final forecast.
func runOptimized(cfg *config.Config, opts Options) (*Result, error) {
	type targetRef struct{ scIdx, evIdx int }
	var targets []targetRef
	needsFund := false
	for si, sc := range cfg.Scenarios {
		if !sc.ResolvedActive {
			continue
		}
		for ei, ev := range sc.Events {
			if ev.Optimize != nil {
				targets = append(targets, targetRef{si, ei})
				needsFund = needsFund || ev.Optimize.ResolvedGuardrail == nil
			}
		}
	}
	// Only a target held to the emergency fund needs the recommendation.
	if needsFund && cfg.ResolvedEmergencyFundMonths <= 0 {
		return nil, fmt.Errorf("optimization requires the emergency-fund recommendation, which is disabled")
	}

	floors := map[string]float64{}
	if needsFund {
		for _, sr := range forecast(cfg, opts).Scenarios {
			if sr.EmergencyFund != nil {
				floors[sr.Name] = sr.EmergencyFund.TargetAmount
			}
		}
	}

	summaries := map[string][]*Optimization{}
	// held lists each scenario's converged targets, whose floors the targets
	// after them keep.
	held := map[string][]heldTarget{}
	for _, tr := range targets {
		sc := cfg.Scenarios[tr.scIdx]
		ev := sc.Events[tr.evIdx]
		if ev.Optimize.ResolvedGuardrail == nil {
			if floor, ok := floors[sc.Name]; !ok || floor <= 0 {
				return nil, fmt.Errorf("optimization failed: scenario %q has no positive emergency-fund floor", sc.Name)
			}
		}
		summary, err := optimizeTarget(cfg, tr.scIdx, tr.evIdx, held[sc.Name])
		if err != nil {
			return nil, err
		}
		// Apply the chosen value so later targets see it and the
		// re-serialized config reflects it. One left as it was keeps its keys
		// as written: a month left out goes on following the plan's own.
		if summary.Value != summary.Original {
			setTarget(ev, ev.Optimize.ResolvedField, summary.OneOff, summary.Value)
		}
		summaries[sc.Name] = append(summaries[sc.Name], summary)
		if summary.Converged {
			held[sc.Name] = append(held[sc.Name], heldTarget{ev.Optimize.ResolvedGuardrail, summary})
		}
	}

	// A later target moves the path an earlier one was chosen on, so what a
	// converged target reports is read from the final forecast.
	final := forecast(cfg, opts)
	for _, sr := range final.Scenarios {
		sr.Optimizations = summaries[sr.Name]
		for _, h := range held[sr.Name] {
			h.summary.report(final.Start, floorOf(h.guardrail, final.Start, sr))
		}
	}
	return final, nil
}

// heldTarget is a converged target and the guardrail its value is held to,
// nil for the emergency fund.
type heldTarget struct {
	guardrail *config.Guardrail
	summary   *Optimization
}

// report sets the figures of the forecast e describes, in a plan that starts
// at start.
func (o *Optimization) report(start config.Month, e evalResult) {
	o.Floor = e.floor
	o.MinimumCash = e.minCash
	o.MinimumCashMonth = start + config.Month(e.minMonth)
	o.Headroom = e.headroom
	o.Guardrail = e.guardrail
}

// floorOf holds a path to the floor of a target: the guardrail g, or the
// emergency fund when it is nil (spec chapter 04 §7).
func floorOf(g *config.Guardrail, start config.Month, path *ScenarioResult) evalResult {
	if g != nil {
		return guardrailFeasibility(g, start, path)
	}
	return feasibility(path.Liquid, path.EmergencyFund.TargetAmount)
}

// evalResult is one candidate's outcome. Held to the emergency fund, floor
// is the candidate plan's own emergency-fund target, the level its cash was
// held to. Held to a guardrail, guardrail is its result on the candidate's
// forecast, and floor and minCash are the guardrail's floor and its balance
// at the tightest month (zero for a debtFree, which has no dollar floor).
type evalResult struct {
	feasible bool
	minCash  float64
	// minMonth is the index of the month minCash is read at.
	minMonth  int
	floor     float64
	headroom  float64
	guardrail *GuardrailResult
}

// better reports whether e is the better of two infeasible bounds (spec
// chapter 04 §7 step 4): the greater headroom or margin, and for a debtFree
// a cleared month over none, then more months to spare.
func (e evalResult) better(than evalResult) bool {
	if g, h := e.guardrail, than.guardrail; g != nil && h != nil && g.Kind == config.GuardrailDebtFree {
		if g.HasTightest != h.HasTightest {
			return g.HasTightest
		}
		return g.HasTightest && g.MarginMonths > h.MarginMonths
	}
	return e.headroom > than.headroom
}

// optimizeTarget chooses one target's value. earlier are the converged targets
// of its scenario, whose floors a candidate keeps besides its own.
func optimizeTarget(cfg *config.Config, scIdx, evIdx int, earlier []heldTarget) (*Optimization, error) {
	sc := cfg.Scenarios[scIdx]
	ev := sc.Events[evIdx]
	o := ev.Optimize
	field := o.ResolvedField

	lo, hi := fieldBounds(o, field)
	original := getEventField(ev, field)
	bounds := fmt.Sprintf("%s to %s", displayValue(field, lo), displayValue(field, hi))
	dates := field == "startDate" || field == "endDate"
	oneOff := dates && ev.ResolvedStart == ev.ResolvedEnd
	// Not every date or frequency is a candidate: the event must happen.
	eligible := func(float64) bool { return true }
	var untried []string
	none := ""
	if field != "amount" {
		tried := eligibleValues(ev, field, oneOff, lo, hi, cfg.Simulation.ResolvedStart, cfg.Simulation.ResolvedEnd)
		lo, hi, untried, none, eligible = tried.lo, tried.hi, tried.notes, tried.none, tried.eligible
	}
	// Snap each candidate to its field's value space, then clamp (spec 04 §7).
	// Amounts snap up: cash rises with an event's amount, so the extra fraction
	// of a cent can only add headroom, never eat into it.
	snapClamp := func(v float64) float64 {
		if field == "amount" {
			v = ceilCents(v)
		} else {
			v = math.Round(v)
		}
		return math.Min(math.Max(v, lo), hi)
	}

	// refused is the first earlier target whose floor alone refused a value.
	var refused *heldTarget
	forecastWith := func(v float64) (evalResult, error) {
		cp, err := copyConfig(cfg)
		if err != nil {
			return evalResult{}, err
		}
		// The original is there already, exactly as written.
		if v != original {
			setTarget(cp.Scenarios[scIdx].Events[evIdx], field, oneOff, v)
		}
		path := simulatePath(cp, cp.Scenarios[scIdx], cp.ResolvedEmergencyFundMonths, nil, true)
		e := floorOf(o.ResolvedGuardrail, cp.Simulation.ResolvedStart, path)
		for i := range earlier {
			if e.feasible && !floorOf(earlier[i].guardrail, cp.Simulation.ResolvedStart, path).feasible {
				e.feasible = false
				if refused == nil {
					refused = &earlier[i]
				}
			}
		}
		return e, nil
	}
	evaluate := func(v float64) (evalResult, error) {
		if !eligible(v) {
			return evalResult{}, nil
		}
		return forecastWith(v)
	}

	sum := &Optimization{
		TargetName:      ev.Name,
		Field:           field,
		OneOff:          oneOff,
		Original:        original,
		OriginalDisplay: displayValue(field, original),
	}
	report := func(e evalResult) { sum.report(cfg.Simulation.ResolvedStart, e) }
	keepOriginal := func(e evalResult, notes ...string) *Optimization {
		sum.Value = original
		sum.ValueDisplay = displayValue(field, original)
		report(e)
		sum.Notes = notes
		return sum
	}
	if lo > hi {
		asWritten, err := forecastWith(original)
		if err != nil {
			return nil, err
		}
		return keepOriginal(asWritten, none), nil
	}

	anchor := snapClamp(original)
	if field == "amount" && original < 0 {
		// Search for the largest affordable expense, even when the configured
		// expense already works. The most negative bound is the ideal value.
		anchor = lo
	}
	anchorEval, err := evaluate(anchor)
	if err != nil {
		return nil, err
	}
	if anchorEval.feasible {
		sum.Value = anchor
		sum.ValueDisplay = displayValue(field, anchor)
		report(anchorEval)
		sum.Converged = true
		return sum, nil
	}

	loEval, err := evaluate(lo)
	if err != nil {
		return nil, err
	}
	hiEval, err := evaluate(hi)
	if err != nil {
		return nil, err
	}

	// Search from the (infeasible) anchor toward each bound.
	unit := 1.0
	if field == "amount" {
		unit = 0.01
	}
	look := search{snap: snapClamp, unit: unit, tol: o.ResolvedTol, budget: o.ResolvedMaxIter, evaluate: evaluate}
	var candidates []candidate
	for _, end := range []candidate{{lo, loEval}, {hi, hiEval}} {
		found, ok, err := look.toward(anchor, end)
		if err != nil {
			return nil, err
		}
		if ok {
			candidates = append(candidates, found)
		}
	}

	if len(candidates) == 0 {
		// Keep the original value; report the better bound, the lower one
		// when neither is better.
		best := loEval
		if hiEval.better(loEval) {
			best = hiEval
		}
		var note string
		if g := o.ResolvedGuardrail; g != nil {
			note = fmt.Sprintf("unable to hold guardrail “%s” within bounds %s", g.Name, bounds)
		} else {
			note = fmt.Sprintf("unable to satisfy minimum cash %s within bounds %s", money.Format(best.floor), bounds)
		}
		switch {
		case refused == nil:
		case refused.guardrail == nil:
			note += " without falling below the emergency fund, which an earlier adjustment is held to"
		default:
			note += fmt.Sprintf(" without breaking guardrail “%s”, which an earlier adjustment is held to", refused.guardrail.Name)
		}
		return keepOriginal(best, append([]string{note}, untried...)...), nil
	}

	best := candidates[0]
	for _, c := range candidates[1:] {
		dBest := math.Abs(best.value - anchor)
		dC := math.Abs(c.value - anchor)
		if dC < dBest || (dC == dBest && c.value < best.value) {
			best = c
		}
	}
	sum.Value = best.value
	sum.ValueDisplay = displayValue(field, best.value)
	report(best.eval)
	sum.Iterations = look.iterations
	sum.Converged = true
	return sum, nil
}

// scanSteps is how many equal steps the scan divides the way to a bound into
// (spec chapter 04 §7).
const scanSteps = 64

// candidate is a value the search evaluated, with its outcome.
type candidate struct {
	value float64
	eval  evalResult
}

// search looks for the feasible value nearest an infeasible anchor (spec
// chapter 04 §7).
type search struct {
	// snap puts a value in its field's space and inside the bounds, and unit
	// is the space's step.
	snap      func(float64) float64
	unit, tol float64
	// budget caps iterations, the midpoints evaluated so far in either
	// direction. The scan's values are not counted.
	budget, iterations int
	evaluate           func(float64) (evalResult, error)
}

// toward searches from anchor to the bound end. Bisecting from a feasible
// bound finds the nearest feasible value when feasibility changes once on
// the way. It can change more often, so the scan then tries evenly spaced
// values from the anchor out, and narrows to the edge of the first feasible
// stretch it meets. ok is false when nothing tried is feasible.
func (s *search) toward(anchor float64, end candidate) (found candidate, ok bool, err error) {
	found, ok = end, end.eval.feasible
	if ok {
		if found, err = s.narrow(anchor, end); err != nil {
			return candidate{}, false, err
		}
	}
	span := math.Abs(found.value - anchor)
	step := math.Copysign(math.Max(s.unit, span/scanSteps), found.value-anchor)
	last := anchor
	for i := 1; i < scanSteps; i++ {
		v := s.snap(anchor + float64(step*float64(i)))
		if math.Abs(v-anchor) >= span {
			break
		}
		if v == last {
			continue
		}
		e, err := s.evaluate(v)
		if err != nil {
			return candidate{}, false, err
		}
		if e.feasible {
			found, err = s.narrow(last, candidate{v, e})
			return found, err == nil, err
		}
		last = v
	}
	return found, ok, nil
}

// narrow bisects between an infeasible and a feasible value, and returns the
// feasible side once they are within the tolerance or the budget is spent.
func (s *search) narrow(infeasible float64, feasible candidate) (candidate, error) {
	for math.Abs(feasible.value-infeasible) > s.tol && s.iterations < s.budget {
		mid := s.snap((infeasible + feasible.value) / 2)
		if mid == infeasible || mid == feasible.value {
			break
		}
		s.iterations++
		e, err := s.evaluate(mid)
		if err != nil {
			return candidate{}, err
		}
		if e.feasible {
			feasible = candidate{mid, e}
		} else {
			infeasible = mid
		}
	}
	return feasible, nil
}

// feasibility: find the first month where liquid >= floor; feasible iff it
// exists and liquid stays >= floor from there through the end. Both sides
// compare in whole cents, so float noise cannot decide the outcome. minCash
// is the minimum over that suffix (over the whole series when the floor is
// never reached, for failure reporting).
func feasibility(liquid []float64, floor float64) evalResult {
	centFloor := round2(floor)
	first := -1
	for i, v := range liquid {
		if round2(v) >= centFloor {
			first = i
			break
		}
	}
	if first < 0 {
		min, at := least(liquid, 0)
		return evalResult{feasible: false, minCash: min, minMonth: at, floor: floor, headroom: min - floor}
	}
	min, at := least(liquid, first)
	return evalResult{feasible: round2(min) >= centFloor, minCash: min, minMonth: at, floor: floor, headroom: min - floor}
}

// least is the minimum of series[from:] and the earliest index holding it.
func least(series []float64, from int) (float64, int) {
	min, at := math.Inf(1), from
	for i, v := range series[from:] {
		if v < min {
			at = from + i
		}
		min = math.Min(min, v)
	}
	return min, at
}

// guardrailFeasibility holds a candidate's path to a guardrail: feasible iff
// the guardrail holds (spec chapter 04 §7, §10). A cashFloor or a lasts
// reports its floor, its balance at the tightest month and its margin there;
// a debtFree reports only its result.
func guardrailFeasibility(g *config.Guardrail, start config.Month, path *ScenarioResult) evalResult {
	r := EvaluateGuardrail(g, start, path)
	e := evalResult{feasible: r.Result == GuardrailHolds, guardrail: &r}
	if balance, ok := guardrailBalance(g, start, path); ok && r.HasTightest {
		e.floor, e.minCash, e.headroom = guardrailFloor(g, start, r.Tightest), balance(r.Tightest), r.Margin
		e.minMonth = int(r.Tightest - start)
	}
	return e
}

// fieldBounds returns the numeric search bounds (dates as month indexes).
func fieldBounds(o *config.Optimize, field string) (float64, float64) {
	switch field {
	case "amount", "frequency":
		return *o.Min, *o.Max
	default:
		return float64(o.ResolvedMinDate), float64(o.ResolvedMaxDate)
	}
}

func getEventField(ev *config.Event, field string) float64 {
	switch field {
	case "amount":
		return *ev.Amount
	case "frequency":
		return float64(ev.ResolvedFrequency)
	case "startDate":
		return float64(ev.ResolvedStart)
	default: // endDate
		return float64(ev.ResolvedEnd)
	}
}

// candidates is what a date or frequency search may try within its bounds:
// the first and last candidate, lo above hi when there is none, and what to
// say of the values left out.
type candidates struct {
	lo, hi   float64
	eligible func(float64) bool
	notes    []string
	none     string
}

// eligibleValues finds the candidates from lo to hi: those that leave the
// event's start on or before its end, and an occurrence of it inside the plan,
// start to end (spec chapter 04 §7).
func eligibleValues(ev *config.Event, field string, oneOff bool, lo, hi float64, start, end config.Month) candidates {
	bounds := fmt.Sprintf("%s to %s", displayValue(field, lo), displayValue(field, hi))
	inverts := func(v float64) bool {
		return !oneOff && (field == "startDate" && v > float64(ev.ResolvedEnd) || field == "endDate" && v < float64(ev.ResolvedStart))
	}
	out := candidates{lo: 1, hi: 0}
	out.eligible = func(v float64) bool {
		moved := *ev
		setTarget(&moved, field, oneOff, v)
		return !inverts(v) && moved.HappensWithin(start, end)
	}

	// A frequency longer than the plan's last month is from the event's start
	// acts as any other that long, so the walk below stays short.
	last := hi
	if field == "frequency" {
		last = math.Min(hi, math.Max(lo, float64(end-ev.ResolvedStart)+1))
	}
	inverted, absent, found := false, false, false
	for i := range int(last-lo) + 1 {
		v := lo + float64(i)
		switch {
		case out.eligible(v):
			if !found {
				out.lo, found = v, true
			}
			out.hi = v
		case inverts(v):
			inverted = true
		default:
			absent = true
		}
	}
	if found && last < hi && out.hi == last {
		out.hi = hi
	}

	values, when := "months in which", "in any month"
	if field == "frequency" {
		values, when = "frequencies at which", "at any frequency"
	}
	startSearch := field == "startDate"
	if inverted && startSearch {
		out.notes = append(out.notes, fmt.Sprintf("start months after %s were not tried, since the event would start after it ends", ev.ResolvedEnd))
	} else if inverted {
		out.notes = append(out.notes, fmt.Sprintf("end months before %s were not tried, since the event would end before it starts", ev.ResolvedStart))
	}
	if absent {
		out.notes = append(out.notes, values+" the event would not happen inside the plan were not tried")
	}
	switch {
	case absent || !inverted:
		out.none = fmt.Sprintf("the event would not happen inside the plan (%s to %s) %s from %s", start, end, when, bounds)
	case startSearch:
		out.none = fmt.Sprintf("every start month from %s is after the event ends (%s)", bounds, ev.ResolvedEnd)
	default:
		out.none = fmt.Sprintf("every end month from %s is before the event starts (%s)", bounds, ev.ResolvedStart)
	}
	return out
}

// setTarget writes a target's value into its field, and into both months of a
// one-off, which moves as a whole.
func setTarget(ev *config.Event, field string, oneOff bool, v float64) {
	if oneOff {
		setEventField(ev, "startDate", v)
		setEventField(ev, "endDate", v)
		return
	}
	setEventField(ev, field, v)
}

// setEventField writes v into both the raw (serialized) and resolved forms.
func setEventField(ev *config.Event, field string, v float64) {
	switch field {
	case "amount":
		a := v
		ev.Amount = &a
	case "frequency":
		f := int(math.Round(v))
		ev.Frequency = &f
		ev.ResolvedFrequency = f
	case "startDate":
		m := config.Month(int(math.Round(v)))
		ev.StartDate = m.String()
		ev.ResolvedStart = m
	default: // endDate
		m := config.Month(int(math.Round(v)))
		ev.EndDate = m.String()
		ev.ResolvedEnd = m
	}
}

func displayValue(field string, v float64) string {
	switch field {
	case "amount":
		return money.Format(v)
	case "frequency":
		return strconv.FormatFloat(math.Round(v), 'f', 0, 64)
	default:
		return config.Month(int(math.Round(v))).String()
	}
}

// copyConfig deep-copies a validated config via YAML round-trip and
// re-validation (candidate evaluations must not mutate the original).
func copyConfig(cfg *config.Config) (*config.Config, error) {
	data, err := yaml.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	cp, _, err := config.Parse(data)
	if err != nil {
		return nil, err
	}
	if _, err := config.Validate(cp, cfg.Simulation.ResolvedStart); err != nil {
		return nil, err
	}
	return cp, nil
}
