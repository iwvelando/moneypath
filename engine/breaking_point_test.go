package engine

import (
	"reflect"
	"testing"
)

func TestRankingSearchBoundaries(t *testing.T) {
	rank := func(limit, increment float64) *BreakingPointRanking {
		return &BreakingPointRanking{Limit: limit, Increment: increment}
	}
	const overReturn = "Stepping down to -10% by 0.1 point needs more than 5,000 values."
	const overCash = "Stepping down to 0% by 0.1 point needs more than 5,000 values."
	for _, tc := range []struct {
		kind      string
		value     float64
		want      *BreakingPointRanking
		notRanked string
	}{
		// An amount in cents steps by an exact hundredth of itself.
		{"eventAmount", 33.33, rank(0, 0.3333), ""},
		{"eventAmount", -33.33, rank(-66.66, 0.3333), ""},
		{"eventAmount", 0, nil, "Its amount is 0, so there is no percent to measure."},
		{"investmentReturn", -9.99, rank(-10, 0.1), ""},
		{"investmentReturn", -10, nil, "Its return is already -10% or lower, where the ranking stops."},
		{"investmentReturn", -12, nil, "Its return is already -10% or lower, where the ranking stops."},
		{"investmentReturn", 490, rank(-10, 0.1), ""},
		{"investmentReturn", 490.01, nil, overReturn},
		{"cashRate", 0.01, rank(0, 0.1), ""},
		{"cashRate", 0, nil, "The cash interest rate is already 0%, the lowest it can go."},
		{"cashRate", 500, rank(0, 0.1), ""},
		{"cashRate", 500.01, nil, overCash},
	} {
		got, reason := rankingSearch(BreakingPointTarget{Kind: tc.kind, Value: tc.value})
		if !reflect.DeepEqual(got, tc.want) || reason != tc.notRanked {
			t.Errorf("%s %v: got %+v %q, want %+v %q", tc.kind, tc.value, got, reason, tc.want, tc.notRanked)
		}
	}
}

// Every default ranking search of an event amount is 100 whole percents,
// even for amounts whose hundredth is not a whole number of cents.
func TestRankingSearchOfAnAmountStepsByWholePercents(t *testing.T) {
	for _, value := range []float64{2000, -2000, 33.33, -0.07, 1234567.89} {
		target := BreakingPointTarget{Kind: "eventAmount", Value: value}
		search, _ := rankingSearch(target)
		candidates, err := breakingCandidates(target, BreakingPointSearch{
			Direction: "decrease", Limit: &search.Limit, Increment: &search.Increment,
		})
		if err != nil {
			t.Fatalf("%v: %v", value, err)
		}
		if len(candidates) != 100 {
			t.Fatalf("%v: %d candidates, want 100", value, len(candidates))
		}
		for i, c := range candidates {
			if c.percent != float64(i+1) {
				t.Fatalf("%v: candidate %d at %v is %v%%, want %d%%", value, i, c.value, c.percent, i+1)
			}
		}
		if last := candidates[99].value; last != search.Limit {
			t.Fatalf("%v: last candidate %v, want the limit %v", value, last, search.Limit)
		}
	}
}

func TestPercentIsOnlyForEventAmounts(t *testing.T) {
	limit, increment := 0.0, 1.0
	candidates, err := breakingCandidates(BreakingPointTarget{Kind: "investmentReturn", Value: 4}, BreakingPointSearch{
		Direction: "decrease", Limit: &limit, Increment: &increment,
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range candidates {
		if c.percent != 0 {
			t.Fatalf("a rate has a percent: %+v", c)
		}
	}
}

// Spec chapter 04 §14: a return is searched no lower than the plan accepts.
func TestReturnSearchLimit(t *testing.T) {
	target := BreakingPointTarget{Kind: "investmentReturn", Value: 5}
	search := func(limit float64) error {
		increment := 100.0
		_, err := breakingCandidates(target, BreakingPointSearch{Direction: "decrease", Limit: &limit, Increment: &increment})
		return err
	}
	if err := search(-1200); err != nil {
		t.Errorf("a limit of -1200 is refused: %v", err)
	}
	if err := search(-1200.5); err == nil || err.Error() != "The annual return limit must be at least -1200." {
		t.Errorf("a limit of -1200.5: error = %v", err)
	}
}
