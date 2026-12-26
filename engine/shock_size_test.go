package engine

import "testing"

// A shock size's limit is a value the plan format accepts for that size, on
// the far side of the starting value (spec chapter 04 §14, "Shock sizes").
// Each refusal is checked at its boundary.
func TestShockSizeLimitBoundaries(t *testing.T) {
	const (
		ok          = ""
		dropRange   = "The limit must be more than 0% and at most 100%."
		wholeMonths = "The limit must be a whole number of months, 1 or more."
		wholeStep   = "The increment must be a whole number of months."
		returnsLow  = "The limit must be -1200% or more."
		percentLow  = "The limit must be -100% or more."
		inflLow     = "The limit must be more than -100%."
		notAbove    = "The limit must be above the starting value."
		notBelow    = "The limit must be below the starting value."
		returnsUp   = "A returns change is searched downward, from the highest rate it reaches."
	)
	for _, tc := range []struct {
		size      string
		start     float64
		direction string
		limit     float64
		increment float64
		want      string
	}{
		{sizeDrop, 0, "increase", 100, 1, ok},
		{sizeDrop, 0, "increase", 100.01, 1, dropRange},
		{sizeMonths, 0, "increase", 1, 1, ok},
		{sizeMonths, 0, "increase", 5.5, 1, wholeMonths},
		{sizeMonths, 0, "increase", 6, 2, ok},
		{sizeMonths, 0, "increase", 6, 0.5, wholeStep},
		{sizePercent, 0, "decrease", -100, 1, ok},
		{sizePercent, 0, "decrease", -100.01, 1, percentLow},
		{sizeInflation, 2, "decrease", -99.99, 1, ok},
		{sizeInflation, 2, "decrease", -100, 1, inflLow},
		{sizeInflation, 2, "decrease", 2, 1, notBelow},
		{sizeInflation, 2, "increase", 2, 1, notAbove},
		{sizeReturnRate, 7, "decrease", 7, 1, notBelow},
		{sizeReturnRate, 7, "increase", 10, 1, returnsUp},
		{sizeReturnRate, 7, "decrease", -1200, 1, ok},
		{sizeReturnRate, 7, "decrease", -1200.5, 1, returnsLow},
	} {
		limit, increment := tc.limit, tc.increment
		err := shockSizeLimits(ShockSizeTarget{Size: tc.size, Start: tc.start}, BreakingPointSearch{
			Direction: tc.direction, Limit: &limit, Increment: &increment,
		})
		got := ""
		if err != nil {
			got = err.Error()
		}
		if got != tc.want {
			t.Errorf("%s from %v, %s to %v by %v: got %q, want %q", tc.size, tc.start, tc.direction, tc.limit, tc.increment, got, tc.want)
		}
	}
}
