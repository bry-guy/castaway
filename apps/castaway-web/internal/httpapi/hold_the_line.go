package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// Hold the Line: an admin-only, unscored prototype (site/assets/hold-the-line.js). Everything runs on the phone;
// nothing is saved on the server. Everyone else gets a 404 until it becomes a real game.
func (s *Server) holdTheLinePage(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	if !data.Admin {
		c.String(http.StatusNotFound, "404 page not found")
		return
	}
	page, err := siteFiles.ReadFile("site/assets/hold-the-line.html")
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	c.Data(http.StatusOK, "text/html; charset=utf-8", page)
}
