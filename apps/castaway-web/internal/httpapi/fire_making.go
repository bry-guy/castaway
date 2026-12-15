package httpapi

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"regexp"
	"strings"

	"github.com/gin-gonic/gin"
)

// fireBuild hashes the prototype's script and stylesheet so a deploy never serves a stale asset from cache.
var fireBuild = func() string {
	h := sha256.New()
	for _, name := range []string{"fire-making.js", "fire-making.css"} {
		data, err := siteFiles.ReadFile("site/assets/" + name)
		if err != nil {
			panic(err) // embedded at build time
		}
		h.Write(data)
	}
	return hex.EncodeToString(h.Sum(nil))[:10]
}()

var fireAssetVersion = regexp.MustCompile(`(/assets/fire-making\.(?:js|css))\?v=\w+`)

// Fire Making: an admin-only, client-only prototype (site/assets/fire-making.js). Everyone else gets a 404.
func (s *Server) fireMakingPage(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	if !data.Admin {
		c.String(http.StatusNotFound, "404 page not found")
		return
	}
	s.serveFireBoard(c)
}

func (s *Server) serveFireBoard(c *gin.Context) {
	page, err := siteFiles.ReadFile("site/assets/fire-making.html")
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	html := fireAssetVersion.ReplaceAllString(string(page), "${1}?v="+fireBuild)
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(strings.Replace(html, "<body>", `<body data-build="`+fireBuild+`">`, 1)))
}
