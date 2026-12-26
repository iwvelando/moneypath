package config

import "math"

// The reader's name for an effect of each kind, as a sentence starts it.
var effectNoun = map[string]string{
	EffectEvents:     "An events change",
	EffectCost:       "A cost",
	EffectMarketFall: "A market fall",
	EffectReturns:    "A returns change",
	EffectInflation:  "An inflation change",
}

// The settings each kind of effect uses (spec chapter 03, Shocks).
var effectUses = map[string]map[string]bool{
	EffectEvents:     {"events": true, "contributions": true, "percent": true, "months": true},
	EffectCost:       {"amount": true, "growth": true, "months": true},
	EffectMarketFall: {"investments": true, "assets": true, "drop": true},
	EffectReturns:    {"investments": true, "annualReturnRate": true, "months": true},
	EffectInflation:  {"inflationRate": true, "months": true},
}

// changesInflation reports whether any shock has an inflation effect.
func changesInflation(shocks []*Shock) bool {
	for _, sh := range shocks {
		if sh == nil {
			continue
		}
		for _, e := range sh.Effects {
			if e != nil && e.Kind == EffectInflation {
				return true
			}
		}
	}
	return false
}

// shockClaims records, within one shock, which entries an effect of each
// kind already changes, so that a second effect of that kind cannot.
type shockClaims struct {
	// named holds the names claimed, by kind and then by list.
	named map[string]map[string]map[string]bool
	// every holds the kinds an effect of which left its investments list out.
	every map[string]bool
	// inflation says an earlier effect of the shock changes inflation.
	inflation bool
}

func (cl *shockClaims) list(kind, list string) map[string]bool {
	if cl.named[kind] == nil {
		cl.named[kind] = map[string]map[string]bool{}
	}
	if cl.named[kind][list] == nil {
		cl.named[kind][list] = map[string]bool{}
	}
	return cl.named[kind][list]
}

// shocks checks the plan's shocks and resolves each one's start month and
// each effect's months (spec chapter 03, Shocks).
func (c *checker) shocks(shocks []*Shock, plan planNames) {
	names := map[string]bool{}
	for i, sh := range shocks {
		path := join("shocks", i)
		if sh == nil {
			c.fail(path, "This shock is empty.")
			continue
		}
		at := func(field string) string { return join(path, field) }
		switch {
		case sh.Name == "":
			c.fail(at("name"), "The shock needs a name.")
		case names[sh.Name]:
			c.fail(at("name"), "Another shock is already named “%s”. Give each shock its own name.", sh.Name)
		}
		names[sh.Name] = true

		sh.ResolvedStart = c.start
		haveStart := c.window
		if sh.StartDate != "" {
			var ok bool
			sh.ResolvedStart, ok = c.month(at("startDate"), "start month", sh.StartDate)
			haveStart = haveStart && ok
		}
		switch {
		case !haveStart:
		case sh.ResolvedStart > c.end:
			c.warn(at("startDate"), "This starts after the simulation ends (%s), so the shock changes nothing.", c.end)
		case sh.ResolvedStart < c.start:
			c.warn(at("startDate"), "This starts before the simulation does (%s), so its months before then are left out, and a market fall in it does not happen.", c.start)
		}

		if len(sh.Effects) == 0 {
			c.fail(at("effects"), "The shock needs at least one effect.")
		}
		claims := &shockClaims{named: map[string]map[string]map[string]bool{}, every: map[string]bool{}}
		for j, e := range sh.Effects {
			c.effect(e, join(path, "effects", j), plan, claims)
		}
	}
}

// effect checks one effect of a shock, in the order its keys are written,
// and resolves its months.
func (c *checker) effect(e *Effect, path string, plan planNames, claims *shockClaims) {
	if e == nil {
		c.fail(path, "This effect is empty.")
		return
	}
	at := func(field string) string { return join(path, field) }
	uses, known := effectUses[e.Kind]
	switch {
	case e.Kind == "":
		c.fail(at("kind"), "The effect needs a kind.")
		return
	case !known:
		c.fail(at("kind"), "“%s” is not a kind of effect. Use events, cost, marketFall, returns or inflation.", e.Kind)
		return
	}
	noun := effectNoun[e.Kind]
	// unused warns about a setting the kind does not use; it reports whether
	// the setting is the kind's to check.
	unused := func(field, label string, present bool) bool {
		if uses[field] {
			return true
		}
		if present {
			c.warn(at(field), "%s does not use %s, so this has no effect.", noun, label)
		}
		return false
	}

	if unused("events", "events", e.Events != nil) {
		if len(e.Events) == 0 && len(e.Contributions) == 0 {
			c.fail(at("events"), "List at least one event, or one investment whose contributions change.")
		}
		c.shockNames(at("events"), e.Events, plan.events, "event", claims.list(e.Kind, "events"),
			"Another events change in this shock already changes “%s”.", false)
	}
	if unused("contributions", "contributions", e.Contributions != nil) {
		c.shockNames(at("contributions"), e.Contributions, plan.investments, "investment", claims.list(e.Kind, "contributions"),
			"Another events change in this shock already changes the contributions to “%s”.", false)
	}
	if unused("investments", "investments", e.Investments != nil) {
		reach := map[string]string{
			EffectMarketFall: "Another market fall in this shock already falls on “%s”.",
			EffectReturns:    "Another returns change in this shock already sets the rate of “%s”.",
		}[e.Kind]
		every := map[string]string{
			EffectMarketFall: "Another market fall in this shock already falls on an investment this one reaches. List the investments, so that each falls once.",
			EffectReturns:    "Another returns change in this shock already sets the rate of an investment this one reaches. List the investments, so that each is set once.",
		}[e.Kind]
		claimed := claims.list(e.Kind, "investments")
		switch {
		case e.Investments == nil:
			if len(plan.investments) > 0 && (claims.every[e.Kind] || len(claimed) > 0) {
				c.fail(path, "%s", every)
			}
			claims.every[e.Kind] = true
		case len(e.Investments) == 0:
			fall := map[string]string{EffectMarketFall: "fall on", EffectReturns: "change"}[e.Kind]
			c.fail(at("investments"), "List at least one investment, or leave the list out to %s every investment.", fall)
		default:
			c.shockNames(at("investments"), e.Investments, plan.investments, "investment", claimed, reach, claims.every[e.Kind])
		}
	}
	if unused("assets", "assets", e.Assets != nil) {
		c.shockNames(at("assets"), e.Assets, plan.assets, "asset", claims.list(e.Kind, "assets"),
			"Another market fall in this shock already falls on “%s”.", false)
	}
	if unused("percent", "a percent", e.Percent != nil) {
		switch p := e.Percent; {
		case p == nil:
			c.fail(at("percent"), "The percent is required.")
		case !(*p >= -100) || math.IsInf(*p, 0):
			c.fail(at("percent"), "The percent must be -100 or more.")
		}
	}
	if unused("amount", "an amount", e.Amount != nil) {
		switch a := e.Amount; {
		case a == nil:
			c.fail(at("amount"), "The amount is required.")
		case !(*a < 0) || math.IsInf(*a, 0):
			c.fail(at("amount"), "The amount must be less than 0, since a cost takes money away.")
		}
	}
	growthUnused := ""
	if !uses["growth"] {
		growthUnused = noun + " does not use growth, so this has no effect."
	}
	c.growth(&e.Growth, at("growth"), "Growth", growthUnused)
	if unused("drop", "a drop", e.Drop != nil) {
		switch d := e.Drop; {
		case d == nil:
			c.fail(at("drop"), "The drop is required.")
		case !(*d > 0 && *d <= 100):
			c.fail(at("drop"), "The drop must be more than 0 and at most 100.")
		}
	}
	if unused("annualReturnRate", "an annual return rate", e.AnnualReturnRate != nil) {
		switch r := e.AnnualReturnRate; {
		case r == nil:
			c.fail(at("annualReturnRate"), "The annual return rate is required.")
		case math.IsNaN(*r) || math.IsInf(*r, 0):
			c.fail(at("annualReturnRate"), "The annual return rate must be a number.")
		case *r < LowestReturn:
			c.fail(at("annualReturnRate"), returnTooLow)
		}
	}
	if unused("inflationRate", "an inflation rate", e.InflationRate != nil) {
		if claims.inflation {
			c.fail(path, "This shock already changes inflation in another effect. A shock can have only one inflation change.")
		}
		claims.inflation = true
		switch r := e.InflationRate; {
		case r == nil:
			c.fail(at("inflationRate"), "The inflation rate is required.")
		case !(*r > -100) || math.IsInf(*r, 0):
			c.fail(at("inflationRate"), "The inflation rate must be more than -100.")
		}
	}

	e.ResolvedMonths = 1
	switch {
	case e.Kind == EffectMarketFall:
		if e.Months != nil {
			c.warn(at("months"), "A market fall happens in one month, so this has no effect.")
		}
	case e.Months == nil && e.Kind != EffectCost:
		c.fail(at("months"), "The number of months is required.")
	case e.Months == nil:
	case *e.Months < 1:
		c.fail(at("months"), "The number of months must be 1 or more.")
	default:
		e.ResolvedMonths = *e.Months
	}
}

// shockNames checks the names an effect lists: each once, each the name of
// an entry of that kind in the plan, and none an earlier effect of the same
// kind already claims. taken says every name of the list is already claimed.
func (c *checker) shockNames(path string, names []string, known map[string]bool, noun string, claimed map[string]bool, conflict string, taken bool) {
	listed := map[string]bool{}
	for k, name := range names {
		switch {
		case listed[name]:
			c.fail(join(path, k), "“%s” is already listed.", name)
		case !known[name]:
			c.fail(join(path, k), "No %s in the plan is named “%s”.", noun, name)
		case taken || claimed[name]:
			c.fail(join(path, k), conflict, name)
		}
		listed[name] = true
	}
	for name := range listed {
		claimed[name] = true
	}
}
