package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestServeFireBoardBustsCache(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	(&Server{}).serveFireBoard(c)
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
