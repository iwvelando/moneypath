package engine

import (
	"math"

	"github.com/iwvelando/moneypath/config"
)

// Deflator reads nominal figures in today's dollars: the plan's start month's
// prices (spec chapter 04 §12). Its methods return converted copies and leave
// what they are given alone.
type Deflator struct {
	start config.Month
	// year is a year's inflation, 1 + i/100, and month its twelfth root.
	year, month float64
	// prices is a shocked path's extra price level, which it is read at as
	// well; nil for the scenario's own (§12, §13).
	prices *priceShock
}

// NewDeflator is the deflator of a plan starting in start at a yearly
// inflation rate in percent; nil when the rate is 0, which has no today's
// dollars.
func NewDeflator(start config.Month, inflationRate float64) *Deflator {
	if inflationRate == 0 {
		return nil
	}
	year := 1 + inflationRate/100
	return &Deflator{start: start, year: year, month: twelfthRoot(year)}
}

// twelfthRoot is the twelfth root of a year's prices over the last's, the
// cube root and then two square roots (spec chapter 04 §12). It takes no
// fractional power, which builds compute differently in the last bit.
func twelfthRoot(year float64) float64 {
	return math.Sqrt(math.Sqrt(cubeRoot(year)))
}

// cubeRoot is math.Cbrt with its last step taken here. The library's step is
// a product and a sum that some processors fuse, so about one result in ten
// million differs between builds. It starts from the library's root in
// single precision, where such a difference is rounded away and t*t is exact.
func cubeRoot(x float64) float64 {
	t := float64(float32(math.Cbrt(x)))
	r := x / (t * t)
	r = (r - t) / (t + t + r)
	return t + float64(t*r)
}

// Deflator is the result's deflator, nil when the plan has no inflation rate.
func (r *Result) Deflator() *Deflator {
	return NewDeflator(r.Start, r.InflationRate)
}

// At is D(m) = year^k · month^j, where m − start = 12k + j and 0 ≤ j < 12,
// each power taken by repeated multiplication.
func (d *Deflator) At(m config.Month) float64 {
	n := int(m - d.start)
	k, j := n/12, n%12
	if j < 0 {
		k, j = k-1, j+12
	}
	years := 1.0
	for range max(k, -k) {
		years *= d.year
	}
	if k < 0 {
		years = 1 / years
	}
	months := 1.0
	for range j {
		months *= d.month
	}
	if d.prices != nil {
		return years * months * d.prices.At(m)
	}
	return years * months
}

// shocked is the deflator of a shocked path, read at D(m) · E(m) (§12).
func (d *Deflator) shocked(prices *priceShock) *Deflator {
	out := *d
	out.prices = prices
	return &out
}

// series divides each month of a series whose index i is month start+i.
func (d *Deflator) series(s []float64) []float64 {
	if s == nil {
		return nil
	}
	out := make([]float64, len(s))
	for i, v := range s {
		out[i] = v / d.At(d.start+config.Month(i))
	}
	return out
}

// Result reads a whole result in today's dollars; nil for a nil deflator.
func (d *Deflator) Result(r *Result) *Result {
	if d == nil {
		return nil
	}
	out := &Result{Start: r.Start, End: r.End, InflationRate: r.InflationRate, HasAssets: r.HasAssets}
	for _, sr := range r.Scenarios {
		out.Scenarios = append(out.Scenarios, d.Path(sr))
	}
	return out
}

// Path reads one path in today's dollars: its series month by month, its key
// figures from those, the amounts of its guardrails and optimizations at
// their months, and its shocked paths the same way. Notes, the emergency fund and the per-loan and per-account
// balances guardrails read are carried as they are.
func (d *Deflator) Path(sr *ScenarioResult) *ScenarioResult {
	out := *sr
	out.Liquid, out.Total = d.series(sr.Liquid), d.series(sr.Total)
	out.Liabilities, out.NetWorth = d.series(sr.Liabilities), d.series(sr.NetWorth)
	out.Assets, out.Equity = d.series(sr.Assets), d.series(sr.Equity)
	out.KeyFigures = keyFigures(d.start, out.Liquid, out.Total, out.NetWorth)
	out.Guardrails = d.Guardrails(sr.Guardrails)
	out.Optimizations = nil
	for _, o := range sr.Optimizations {
		out.Optimizations = append(out.Optimizations, d.Optimization(o))
	}
	// A shocked path is converted as its scenario is, at its own prices
	// (§12, §13).
	if sr.Shocks != nil {
		out.Shocks = make([]*ShockResult, len(sr.Shocks))
		for i, sh := range sr.Shocks {
			converted := *sh
			converted.Path = d.shocked(sh.prices).Path(sh.Path)
			out.Shocks[i] = &converted
		}
	}
	return &out
}

// Guardrails converts each result's margin at its tightest month and its
// owed at its first breach; the outcome and months are as decided.
func (d *Deflator) Guardrails(results []GuardrailResult) []GuardrailResult {
	if results == nil {
		return nil
	}
	out := make([]GuardrailResult, len(results))
	for i, g := range results {
		out[i] = g
		if g.HasTightest {
			out[i].Margin = g.Margin / d.At(g.Tightest)
		}
		if g.Result == GuardrailBreaks {
			out[i].Owed = g.Owed / d.At(g.FirstBreach)
		}
	}
	return out
}

// Optimization converts a summary's floor, minimum cash and headroom at the
// month they describe. The values searched are plan values and stay.
func (d *Deflator) Optimization(o *Optimization) *Optimization {
	out := *o
	if o.Guardrail == nil || o.Guardrail.Kind != config.GuardrailDebtFree {
		at := d.At(o.MinimumCashMonth)
		out.Floor, out.MinimumCash, out.Headroom = o.Floor/at, o.MinimumCash/at, o.Headroom/at
	}
	if o.Guardrail != nil {
		g := d.Guardrails([]GuardrailResult{*o.Guardrail})[0]
		out.Guardrail = &g
	}
	return &out
}

// Comparison divides each month's difference and keeps the break-even
// months, decided in nominal dollars.
func (d *Deflator) Comparison(c Comparison) Comparison {
	series := func(s SeriesComparison) SeriesComparison {
		return SeriesComparison{Difference: d.series(s.Difference), BreakEven: s.BreakEven}
	}
	return Comparison{Cash: series(c.Cash), Total: series(c.Total), NetWorth: series(c.NetWorth)}
}
