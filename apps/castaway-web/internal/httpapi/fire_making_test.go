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

func TestServeFireBoardBustsCache(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	(&Server{}).serveFireBoard(c, "")
	page := w.Body.String()
	for _, want := range []string{"fire-making.js?v=" + fireBuild + `"`, "fire-making.css?v=" + fireBuild + `"`, `<body data-build="` + fireBuild + `">`} {
		if !strings.Contains(page, want) {
			t.Errorf("page lacks %s", want)
		}
	}
	if got := w.Header().Get("Cache-Control"); got != "no-store" || len(fireBuild) != 10 || w.Code != http.StatusOK {
		t.Errorf("Cache-Control %q, build %q, status %d", got, fireBuild, w.Code)
	}
}

// Finishers rank by time in tenths (ties share, dense). Burning the rope is +1, fastest +3, second +2 (fire-outs
// don't affect points); an unfinished run earns nothing, whatever stage it reached.
func TestFirePoints(t *testing.T) {
	s := func(sec float64) time.Duration { return time.Duration(sec * float64(time.Second)) }
	places, points := firePoints([]firePlayer{
		{ID: "a", Finished: true, Time: s(62.43), Outs: 1}, {ID: "b", Finished: true, Time: s(62.49)}, // same tenth: tie
		{ID: "c", Finished: true, Time: s(75)}, {ID: "d", Finished: true, Time: s(90), Outs: 3},
		{ID: "e", Best: 4}, {ID: "f"},
	})
	if got := fmt.Sprint(places, points); got != "map[a:1 b:1 c:2 d:3 e:0 f:0] map[a:4 b:4 c:3 d:1 e:0 f:0]" {
		t.Errorf("places and points %s", got)
	}
}
