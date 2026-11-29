package engine

import (
	"slices"

	"github.com/iwvelando/moneypath/config"
)

// ShockResult is one shock laid over one scenario: the shocked path (spec
// chapter 04 §13).
type ShockResult struct {
	Name string
	// Path is the shocked path's series, key figures and guardrail results.
	// Its notes are not reported, and it has no emergency fund or
	// optimizations.
	Path *ScenarioResult
	// Unreached lists, in order, the positions of the shock's effects that
	// reach nothing on the path; nil when every effect reaches something.
	Unreached []int
	// prices is the shock's extra price level, which the path reads today's
	// dollars at; nil when it has no inflation effect.
	prices *priceShock
}

// scaled is an events effect as it changes one event or one investment's
// contributions: by factor, in its active months.
type scaled struct {
	effect *config.Effect
	factor float64
}

// overlay is one shock as it reaches the entries of one path. A nil overlay
// changes nothing.
type overlay struct {
	// start is the shock's start month: the one month a fall happens in, and
	// the first month of every effect.
	start  config.Month
	events map[*config.Event]scaled
	costs  []*config.Effect
	assets map[*config.Asset]float64 // the drop, in percent
	invs   map[*config.Investment]*invShock
	// prices is the shock's inflation effect; nil for none.
	prices *priceShock
}

// invShock is what a shock does to one investment.
type invShock struct {
	start config.Month
	// contributions scale the investment's contributions; nil for none.
	contributions *scaled
	// fall is the drop in percent in month start; hasFall says there is one.
	fall    float64
	hasFall bool
	// returns replaces the investment's rate in its active months; nil for
	// none.
	returns *config.Effect
}

// newOverlay reaches a shock's effects to the entries of a path with the two
// resolved lists own and shared, in a plan that starts at start with the
// inflation rate planRate, and lists the effects that reach nothing.
func newOverlay(sh *config.Shock, own, shared config.Section, start config.Month, planRate float64) (*overlay, []int) {
	ov := &overlay{
		start:  sh.ResolvedStart,
		events: map[*config.Event]scaled{},
		assets: map[*config.Asset]float64{},
		invs:   map[*config.Investment]*invShock{},
	}
	events := slices.Concat(own.Events, shared.Events)
	invs := slices.Concat(own.Investments, shared.Investments)
	assets := slices.Concat(own.Assets, shared.Assets)
	inv := func(i *config.Investment) *invShock {
		if ov.invs[i] == nil {
			ov.invs[i] = &invShock{start: sh.ResolvedStart}
		}
		return ov.invs[i]
	}
	// listed reports whether a list names name; a nil list, left out, names
	// every entry when every is set.
	listed := func(list []string, name string, every bool) bool {
		if list == nil {
			return every
		}
		return slices.Contains(list, name)
	}
	var unreached []int
	for j, e := range sh.Effects {
		reached := false
		switch e.Kind {
		case config.EffectEvents:
			s := scaled{effect: e, factor: 1 + *e.Percent/100}
			for _, ev := range events {
				if ev.Name != "" && slices.Contains(e.Events, ev.Name) {
					ov.events[ev] = s
					reached = true
				}
			}
			for _, i := range invs {
				if slices.Contains(e.Contributions, i.Name) {
					inv(i).contributions = &s
					reached = true
				}
			}
		case config.EffectCost:
			ov.costs = append(ov.costs, e)
			reached = true
		case config.EffectMarketFall:
			for _, i := range invs {
				if listed(e.Investments, i.Name, true) {
					is := inv(i)
					is.fall, is.hasFall = *e.Drop, true
					reached = true
				}
			}
			for _, a := range assets {
				if slices.Contains(e.Assets, a.Name) {
					ov.assets[a] = *e.Drop
					reached = true
				}
			}
		case config.EffectReturns:
			for _, i := range invs {
				if listed(e.Investments, i.Name, true) {
					inv(i).returns = e
					reached = true
				}
			}
		case config.EffectInflation:
			ov.prices = newPriceShock(e, sh.ResolvedStart, start, planRate)
			reached = true
		}
		if !reached {
			unreached = append(unreached, j)
		}
	}
	return ov, unreached
}

// event is what an occurrence of ev in month m moves on the path: amount,
// the event's own, unless the shock scales it.
func (ov *overlay) event(ev *config.Event, m config.Month, amount float64) float64 {
	if ov == nil {
		return amount
	}
	if s, ok := ov.events[ev]; ok && s.effect.ActiveAt(ov.start, m) {
		return amount * s.factor
	}
	return amount
}

// priceLevel is the shock's inflation effect; nil for none.
func (ov *overlay) priceLevel() *priceShock {
	if ov == nil {
		return nil
	}
	return ov.prices
}

// startOr0 is the shock's start month, or 0 for none.
func (ov *overlay) startOr0() config.Month {
	if ov == nil {
		return 0
	}
	return ov.start
}

// investment is what the shock does to inv; nil for nothing.
func (ov *overlay) investment(inv *config.Investment) *invShock {
	if ov == nil {
		return nil
	}
	return ov.invs[inv]
}

// assetFall is the drop, in percent, an asset takes from the shock's start
// month on: an asset the shock reaches and that is held then, in a plan
// whose months include it (§13). ok is false for none.
func (ov *overlay) assetFall(a *config.Asset, start, end config.Month) (drop float64, ok bool) {
	if ov == nil {
		return 0, false
	}
	drop, reached := ov.assets[a]
	s := ov.start
	held := a.ResolvedFirst <= s && (a.ResolvedSell < 0 || a.ResolvedSell >= s)
	return drop, reached && held && s >= start && s <= end
}

// shockScenario lays every shock of the plan over one active scenario, the
// scenario as run, and reads each shocked path (spec chapter 04 §13).
func shockScenario(cfg *config.Config, sc *config.Scenario) []*ShockResult {
	out := make([]*ShockResult, len(cfg.Shocks))
	for i, sh := range cfg.Shocks {
		start := cfg.Simulation.ResolvedStart
		ov, unreached := newOverlay(sh, sc.Resolved, sc.ResolvedShared, start, cfg.Simulation.InflationRate)
		path := simulateScenario(cfg, sc, 0, ov)
		path.Notes = nil
		path.Guardrails = evaluateGuardrails(cfg.Guardrails, start, path, ov.prices)
		out[i] = &ShockResult{Name: sh.Name, Path: path, Unreached: unreached, prices: ov.prices}
	}
	return out
}
