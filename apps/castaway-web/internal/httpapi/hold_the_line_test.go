package httpapi

import (
	"fmt"
	"testing"
	"time"
)

// Players rank by best time in tenths, longest first (ties share, dense): longest +3, second +2, and +1 for a best
// over 15.0 s (exactly 15.0 doesn't count; it stacks with the place points).
func TestHoldPoints(t *testing.T) {
	s := func(sec float64) time.Duration { return time.Duration(sec * float64(time.Second)) }
	places, points := holdPoints([]holdPlayer{
		{ID: "a", Best: s(41.23)}, {ID: "b", Best: s(41.27)}, // same tenth: a tie for first
		{ID: "c", Best: s(15.0)}, {ID: "d", Best: s(15.1)}, {ID: "e", Best: s(15.09)}, // 15.09 is 15.0 in tenths
		{ID: "f", Best: s(3)}, {ID: "g"},
	})
	if got := fmt.Sprint(places, points); got != "map[a:1 b:1 c:3 d:2 e:3 f:4 g:0] map[a:4 b:4 c:0 d:3 e:0 f:0 g:0]" {
		t.Errorf("places and points %s", got)
	}
}
