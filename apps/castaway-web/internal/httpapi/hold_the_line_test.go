package httpapi

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

// The game page is never cached and asks for its script and stylesheet by build hash, so a deploy can't run stale JS.
func TestServeHoldBoardBustsCache(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	(&Server{}).serveHoldBoard(c, ` data-seed="1"`)
	page := w.Body.String()
	for _, want := range []string{"hold-the-line.js?v=" + holdBuild + `"`, "hold-the-line.css?v=" + holdBuild + `"`, `<body data-seed="1" data-build="` + holdBuild + `">`} {
		if !strings.Contains(page, want) {
			t.Errorf("page lacks %s", want)
		}
	}
	if got := w.Header().Get("Cache-Control"); got != "no-store" || len(holdBuild) != 10 || w.Code != http.StatusOK {
		t.Errorf("Cache-Control %q, build %q, status %d", got, holdBuild, w.Code)
	}
}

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
