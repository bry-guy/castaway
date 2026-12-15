package httpapi

import (
	"bytes"
	"strings"
	"testing"
)

func TestChampionTemplate(t *testing.T) {
	picks := []championPick{{Player: "amy", Contestant: "Yuri Gagarin"}}
	for _, tc := range []struct {
		name      string
		view      championView
		want, not []string
	}{
		{
			name: "open",
			view: championView{Open: true, Options: []string{"Yuri Gagarin"}, Picks: picks},
			want: []string{"Pick one castaway still in the game", `name="contestant"`, "<td>amy</td><td>Yuri Gagarin</td>"},
			not:  []string{"closed for the season"},
		},
		{
			name: "locked",
			view: championView{Locked: true, Mine: "Yuri Gagarin", Picks: picks, Message: "Champion picks are closed"},
			want: []string{"<p>Pick Your Champion is closed for the season.</p>", "<td>amy</td><td>Yuri Gagarin</td>"},
			not:  []string{"Pick one", `name="contestant"`, "Picks locked", "Your Champion:", "role=\"status\""},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var rendered bytes.Buffer
			data := sitePageData{Allowed: true, User: &webSession{Username: "amy"}, Champion: &tc.view}
			if err := siteTemplates.ExecuteTemplate(&rendered, "champion.html", data); err != nil {
				t.Fatal(err)
			}
			html := rendered.String()
			for _, s := range tc.want {
				if !strings.Contains(html, s) {
					t.Errorf("missing %q", s)
				}
			}
			for _, s := range tc.not {
				if strings.Contains(html, s) {
					t.Errorf("unexpected %q", s)
				}
			}
		})
	}
}
