package engine

import (
	"fmt"
	"math"
	"math/big"
	"slices"
	"strconv"

	"github.com/iwvelando/moneypath/config"
)

const (
	defaultBreakingPointSteps = 500
	maxBreakingPointSteps     = 5000
)

// Ranking searches step rates by a tenth of a point (chapter 04 §14).
var (
	rankingRateStep    = big.NewRat(1, 10)
	rankingReturnFloor = big.NewRat(-10, 1)
)

// BreakingPointTarget is one assumption on a resolved scenario's path.
type BreakingPointTarget struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Kind  string  `json:"kind"`
	Value float64 `json:"value"`
	// Exactly one of Ranking and NotRanked is set (chapter 04 §14).
	Ranking   *BreakingPointRanking `json:"ranking,omitempty"`
	NotRanked string                `json:"notRanked,omitempty"`

	field *float64
}

// BreakingPointRanking is an assumption's default ranking search, always
// in the decrease direction.
type BreakingPointRanking struct {
	Limit     float64 `json:"limit"`
	Increment float64 `json:"increment"`
}

// BreakingPointTargets lists assumptions in the order defined in chapter 02.
func BreakingPointTargets(cfg *config.Config, sc *config.Scenario) []BreakingPointTarget {
	events := slices.Concat(sc.Resolved.Events, sc.ResolvedShared.Events)
	investments := slices.Concat(sc.Resolved.Investments, sc.ResolvedShared.Investments)
	out := make([]BreakingPointTarget, 0, len(events)+len(investments)+1)
	for i, event := range events {
		name := event.Name
		if name == "" {
			name = fmt.Sprintf("Event %d", i+1)
		}
		out = append(out, BreakingPointTarget{
			ID: fmt.Sprintf("event-%d", i+1), Name: name, Kind: "eventAmount", Value: *event.Amount, field: event.Amount,
		})
	}
	for i, investment := range investments {
		out = append(out, BreakingPointTarget{
			ID: fmt.Sprintf("investment-%d", i+1), Name: investment.Name, Kind: "investmentReturn",
			Value: investment.AnnualReturnRate, field: &investment.AnnualReturnRate,
		})
	}
	rate := &cfg.Simulation.CashInterestRate
	out = append(out, BreakingPointTarget{ID: "cash", Name: "Cash interest rate", Kind: "cashRate", Value: *rate, field: rate})
	for i := range out {
		out[i].Ranking, out[i].NotRanked = rankingSearch(out[i])
	}
	return out
}

// rankingSearch gives a target's default ranking search, or the reason it
// has none (chapter 04 §14).
func rankingSearch(t BreakingPointTarget) (*BreakingPointRanking, string) {
	value := decimal(t.Value)
	if value == nil {
		return nil, "Its value cannot be stepped through."
	}
	switch t.Kind {
	case "eventAmount":
		if value.Sign() == 0 {
			return nil, "Its amount is 0, so there is no percent to measure."
		}
		// 1% of the amount, to 100% below it: an income reaches 0 and an
		// expense doubles.
		step := new(big.Rat).Quo(new(big.Rat).Abs(value), big.NewRat(100, 1))
		limit := new(big.Rat)
		if value.Sign() < 0 {
			limit.Add(value, value)
		}
		return ranking(limit, step), ""
	case "investmentReturn":
		if value.Cmp(rankingReturnFloor) <= 0 {
			return nil, "Its return is already -10% or lower, where the ranking stops."
		}
		if steps(value, rankingReturnFloor) {
			return nil, "Stepping down to -10% by 0.1 point needs more than 5,000 values."
		}
		return ranking(rankingReturnFloor, rankingRateStep), ""
	default:
		zero := new(big.Rat)
		if value.Cmp(zero) <= 0 {
			return nil, "The cash interest rate is already 0%, the lowest it can go."
		}
		if steps(value, zero) {
			return nil, "Stepping down to 0% by 0.1 point needs more than 5,000 values."
		}
		return ranking(zero, rankingRateStep), ""
	}
}

// steps reports whether stepping a rate down to limit by a tenth of a point
// needs more values than a search may test.
func steps(value, limit *big.Rat) bool {
	count := new(big.Rat).Quo(new(big.Rat).Sub(value, limit), rankingRateStep)
	return count.Cmp(big.NewRat(maxBreakingPointSteps, 1)) > 0
}

func ranking(limit, increment *big.Rat) *BreakingPointRanking {
	l, _ := limit.Float64()
	i, _ := increment.Float64()
	return &BreakingPointRanking{Limit: l, Increment: i}
}

// BreakingPoint is the outcome of testing one assumption (chapter 04 §14).
type BreakingPoint struct {
	Configured float64
	Outcome    string
	Value      float64 // meaningful with firstFailure
	Distance   float64 // meaningful with firstFailure
	// Percent is the distance as a percent of an event amount's forecast
	// value; meaningful with firstFailure when HasPercent.
	Percent    float64
	HasPercent bool
	Breach     config.Month
	// ShockSize says the question varied a shock's size: Configured is the
	// size as written and Start the value the search started from.
	// NoDistance says Distance is not reported (chapter 04 §14).
	ShockSize  bool
	Start      float64
	NoDistance bool
}

type breakingCandidate struct {
	value, distance, percent float64
}

// BreakingPointSearch specifies the values to scan for one assumption.
type BreakingPointSearch struct {
	Target, Direction          string
	Limit, Increment, MaxSteps *float64
}

// FindBreakingPoint scans one scenario's candidates, starting from the values
// used in baseline. It restores the selected assumption before returning.
func FindBreakingPoint(cfg *config.Config, sc *config.Scenario, baseline *ScenarioResult, g *config.Guardrail, search BreakingPointSearch) (BreakingPoint, error) {
	targets := BreakingPointTargets(cfg, sc)
	i := slices.IndexFunc(targets, func(t BreakingPointTarget) bool { return t.ID == search.Target })
	if i < 0 {
		sizes := ShockSizeTargets(cfg, sc)
		if j := slices.IndexFunc(sizes, func(t ShockSizeTarget) bool { return t.ID == search.Target }); j >= 0 {
			return findShockSize(cfg, sc, g, sizes[j], search)
		}
		return BreakingPoint{}, fmt.Errorf("Choose an assumption from this scenario.")
	}
	t := targets[i]
	candidates, err := breakingCandidates(t, search)
	if err != nil {
		return BreakingPoint{}, err
	}

	start := cfg.Simulation.ResolvedStart
	original := EvaluateGuardrail(g, start, baseline)
	switch original.Result {
	case GuardrailDoesNotApply:
		return BreakingPoint{}, fmt.Errorf("Guardrail “%s” does not apply to “%s”.", g.Name, sc.Name)
	case GuardrailBreaks:
		return BreakingPoint{Configured: t.Value, Outcome: "alreadyBreaks", Breach: original.FirstBreach}, nil
	}

	defer func() { *t.field = t.Value }()
	for _, candidate := range candidates {
		*t.field = candidate.value
		path := simulateQuietly(cfg, sc, nil)
		result := EvaluateGuardrail(g, start, path)
		if result.Result == GuardrailBreaks {
			return BreakingPoint{
				Configured: t.Value, Outcome: "firstFailure", Value: candidate.value,
				Distance: candidate.distance, Breach: result.FirstBreach,
				Percent: candidate.percent, HasPercent: t.Kind == "eventAmount" && t.Value != 0,
			}, nil
		}
	}
	return BreakingPoint{Configured: t.Value, Outcome: "holdsThroughLimit"}, nil
}

func breakingCandidates(t BreakingPointTarget, search BreakingPointSearch) ([]breakingCandidate, error) {
	limit, increment := search.Limit, search.Increment
	maxSteps := int64(defaultBreakingPointSteps)
	if search.MaxSteps != nil {
		asked := *search.MaxSteps
		if asked < 1 || asked > maxBreakingPointSteps || asked != math.Trunc(asked) {
			return nil, fmt.Errorf("Maximum values must be a whole number from 1 to 5,000.")
		}
		maxSteps = int64(asked)
	}
	if limit == nil || math.IsNaN(*limit) || math.IsInf(*limit, 0) {
		return nil, fmt.Errorf("Enter a finite limit.")
	}
	if increment == nil || !(*increment > 0) || math.IsInf(*increment, 0) {
		return nil, fmt.Errorf("Enter an increment greater than 0.")
	}
	if math.IsNaN(t.Value) || math.IsInf(t.Value, 0) {
		return nil, fmt.Errorf("This assumption needs a finite forecast value.")
	}
	if t.Kind == "cashRate" && *limit < 0 {
		return nil, fmt.Errorf("The cash interest rate limit must be at least 0.")
	}

	if t.Kind == "investmentReturn" && *limit < config.LowestReturn {
		return nil, fmt.Errorf("The annual return limit must be at least %d.", config.LowestReturn)
	}

	// Accumulate the requested decimal steps exactly, so values such as
	// 500 steps of 0.012 end at 6 without a spurious extra step.
	start, end, step := decimal(t.Value), decimal(*limit), decimal(*increment)
	switch search.Direction {
	case "increase":
		if end.Cmp(start) <= 0 {
			return nil, fmt.Errorf("The limit must be above the forecast value.")
		}
	case "decrease":
		if end.Cmp(start) >= 0 {
			return nil, fmt.Errorf("The limit must be below the forecast value.")
		}
		step.Neg(step)
	default:
		return nil, fmt.Errorf("Choose whether to increase or decrease the assumption.")
	}

	span := new(big.Rat).Sub(end, start)
	count := new(big.Rat).Quo(span, step)
	if count.Cmp(big.NewRat(maxSteps, 1)) > 0 {
		return nil, fmt.Errorf("The range needs more than %d values. Raise Maximum values, use a larger increment, or choose a closer limit.", maxSteps)
	}

	var out []breakingCandidate
	current := new(big.Rat).Set(start)
	previous := t.Value
	for {
		current.Add(current, step)
		atLimit := current.Cmp(end)*step.Sign() >= 0
		if atLimit {
			current.Set(end)
		}
		value, _ := current.Float64()
		gap := new(big.Rat).Abs(new(big.Rat).Sub(current, start))
		distance, _ := gap.Float64()
		if value == previous || math.IsInf(distance, 0) {
			return nil, fmt.Errorf("Use a larger increment or a closer limit so each tested value is distinct and finite.")
		}
		candidate := breakingCandidate{value: value, distance: distance}
		if t.Kind == "eventAmount" && start.Sign() != 0 {
			// The exact decimal distance over the exact forecast amount.
			ratio := new(big.Rat).Quo(gap, new(big.Rat).Abs(start))
			candidate.percent, _ = ratio.Mul(ratio, big.NewRat(100, 1)).Float64()
		}
		out = append(out, candidate)
		if atLimit {
			return out, nil
		}
		previous = value
	}
}

// decimal uses the shortest decimal that round-trips to the forecast float.
func decimal(value float64) *big.Rat {
	r, _ := new(big.Rat).SetString(strconv.FormatFloat(value, 'g', -1, 64))
	return r
}
