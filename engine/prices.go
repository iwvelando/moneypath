package engine

import "github.com/iwvelando/moneypath/config"

// priceShock is a shock's inflation effect as it raises prices on a path:
// the extra price level E (spec chapter 04 §13). A nil priceShock is no
// change, E = 1 in every month.
type priceShock struct {
	// from is the first active month inside the plan, and to the month after
	// the effect's last; E counts the active months in between.
	from, to config.Month
	// year is e, the shocked year's prices over the plan's, and month its
	// twelfth root.
	year, month float64
}

// longestEffect is more months than any plan has, whose years have four digits.
const longestEffect = 12 * 10000

// newPriceShock is the price level of an inflation effect of a shock that
// starts at s, in a plan starting at start whose inflation rate is
// planRate, both in percent.
func newPriceShock(e *config.Effect, s, start config.Month, planRate float64) *priceShock {
	year := (1 + *e.InflationRate/100) / (1 + planRate/100)
	return &priceShock{
		from: max(s, start),
		// Capped, so that a length no plan can have does not overflow.
		to:   s + config.Month(min(e.ResolvedMonths, longestEffect)),
		year: year,
		// The twelfth root as the deflator takes it (§12).
		month: twelfthRoot(year),
	}
}

// At is E(m) = e^⌊n/12⌋ · ε^(n mod 12), where n is the number of active
// months inside the plan before m, each power by repeated multiplication.
func (p *priceShock) At(m config.Month) float64 {
	if p == nil {
		return 1
	}
	n := max(int(min(m, p.to)-p.from), 0)
	years := 1.0
	for range n / 12 {
		years *= p.year
	}
	months := 1.0
	for range n % 12 {
		months *= p.month
	}
	return years * months
}

// anniversary is E at the plan anniversary m falls in or after: the price
// level an amount that follows inflation steps to for the plan year of m.
func (p *priceShock) anniversary(start, m config.Month) float64 {
	if p == nil {
		return 1
	}
	months := int(m - start)
	k := months / 12
	if months%12 < 0 {
		k--
	}
	return p.At(start + config.Month(12*k))
}

// grown is an amount already grown by its growth, base = amount · G(m), at
// the shocked prices of month m: base · E(a) when it follows inflation, and
// base as it is otherwise (§13).
func (p *priceShock) grown(g config.Growth, start, m config.Month, base float64) float64 {
	if p == nil || !g.Inflation() {
		return base
	}
	return base * p.anniversary(start, m)
}
