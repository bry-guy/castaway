package httpapi_test

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/bry-guy/srvivor/apps/castaway-web/internal/db"
	"github.com/bry-guy/srvivor/apps/castaway-web/internal/httpapi"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
)

// Fire Making: one timed run per player (no pre-game practice). The server keeps the clock from the first save
// until stage 5 (rope burned). Fire-outs only go up; without a new fire-out, stage only advances; a finished run
// is locked. Points: finishing +1, fastest +3, second +2 (ties in tenths share).
func TestFireMaking(t *testing.T) {
	ctx, pool := integrationPool(t)
	defer pool.Close()
	resetDatabase(t, ctx, pool)
	q := db.New(pool)
	instance := createInstanceForTest(t, ctx, q, "Fire season", 51)
	instanceID := uuid.UUID(instance.ID.Bytes).String()
	opens := time.Date(2026, 12, 17, 1, 0, 0, 0, time.UTC)
	now := opens.Add(-time.Hour)
	users := []string{"admin", "fast", "tie", "slow", "quit", "idle"}
	ids := map[string]string{}
	for _, user := range users {
		player := createParticipantForTest(t, ctx, q, instance.ID, user)
		ids[user] = uuid.UUID(player.ID.Bytes).String()
		if _, err := q.SetParticipantDiscordUserID(ctx, db.SetParticipantDiscordUserIDParams{ID: player.ID, DiscordUserID: pgtype.Text{String: user, Valid: true}}); err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256([]byte(user + "-fire"))
		if _, err := pool.Exec(ctx, `INSERT INTO web_sessions (token_hash, discord_user_id, discord_username, kind, expires_at) VALUES ($1,$2,$2,'browser',$3)`, hash[:], user, now.AddDate(0, 1, 0)); err != nil {
			t.Fatal(err)
		}
	}
	outsiderHash := sha256.Sum256([]byte("outsider-fire"))
	if _, err := pool.Exec(ctx, `INSERT INTO web_sessions (token_hash, discord_user_id, discord_username, kind, expires_at) VALUES ($1,'outsider','outsider','browser',$2)`, outsiderHash[:], now.AddDate(0, 1, 0)); err != nil {
		t.Fatal(err)
	}
	if _, err := q.CreateInstanceAdmin(ctx, db.CreateInstanceAdminParams{InstanceID: instance.ID, DiscordUserID: "admin"}); err != nil {
		t.Fatal(err)
	}
	const base = "https://castaway.example"
	router := httpapi.New(pool, httpapi.WithClock(func() time.Time { return now }), httpapi.WithPublic(httpapi.PublicConfig{BaseURL: base, InstanceID: instanceID})).PublicRouter()
	serve := func(method, path, body, user string, status int) string {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", base)
		req.AddCookie(&http.Cookie{Name: "castaway_session", Value: user + "-fire"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s as %s: HTTP %d, want %d: %s", method, path, user, rec.Code, status, rec.Body)
		}
		return rec.Body.String()
	}
	at := func(d time.Duration) { now = opens.Add(time.Hour + d) }

	// No game yet: free play is available immediately, unscored.
	serve("GET", "/games/fire-making", "", "fast", 303)
	if page := serve("GET", "/games/fire-making?practice=1", "", "fast", 200); !strings.Contains(page, "fire-making.js") || strings.Contains(page, "data-action") {
		t.Fatalf("immediate free play board: %s", page)
	}
	if page := serve("GET", "/games/fire-making?practice=1", "", "admin", 200); !strings.Contains(page, "fire-making.js") || strings.Contains(page, "data-action") {
		t.Fatalf("admin test board: %s", page)
	}
	if hub := serve("GET", "/games", "", "admin", 200); !strings.Contains(hub, "Test Fire Making") {
		t.Fatal("admin test panel missing")
	}

	create := "/api/instances/" + instanceID + "/fire-games"
	window := fmt.Sprintf(`{"episode_number":13,"opens_at":%q,"cutoff_at":"2026-12-24T00:59:00Z"}`, opens.Format(time.RFC3339))
	serve("POST", create, window, "fast", 403)
	var game struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal([]byte(serve("POST", create, window, "admin", 200)), &game); err != nil {
		t.Fatal(err)
	}
	gameURL := "/games/fire-making/" + game.ID
	if page := serve("GET", gameURL, "", "fast", 200); !strings.Contains(page, "Opens") {
		t.Fatalf("upcoming: %s", page)
	}
	progress := func(user string, stage, outs, status int) string {
		t.Helper()
		return serve("POST", gameURL+"/progress", fmt.Sprintf(`{"stage":%d,"outs":%d}`, stage, outs), user, status)
	}
	progress("fast", 1, 0, 409) // not open yet

	at(0)
	if page := serve("GET", "/games/fire-making", "", "fast", 200); !strings.Contains(page, `data-action="`+gameURL+`"`) || strings.Contains(page, "data-resume") {
		t.Fatalf("open game: %s", page)
	}
	if page := serve("GET", "/games/fire-making?practice=1", "", "fast", 200); !strings.Contains(page, `data-action="`+gameURL+`"`) {
		t.Fatalf("no free play while open, only the scored game: %s", page)
	}
	if hub := serve("GET", "/games", "", "fast", 200); !strings.Contains(hub, gameURL) || strings.Contains(hub, "/games/fire-making?practice=1") {
		t.Fatal("game must be listed on /games, free play not yet")
	}
	// Signed-in non-member has no season game, so Free play is immediately open (never sees season games or can post progress).
	if hub := serve("GET", "/games", "", "outsider", 200); !strings.Contains(hub, "Free play") || strings.Contains(hub, gameURL) || !strings.Contains(hub, "/games/fire-making?practice=1") || strings.Contains(hub, "Scored for season") {
		t.Fatalf("outsider open /games: %s", hub)
	}
	if page := serve("GET", "/games/fire-making?practice=1", "", "outsider", 200); !strings.Contains(page, "fire-making.js") || strings.Contains(page, "data-action") {
		t.Fatalf("outsider immediate free play: %s", page)
	}
	progress("outsider", 1, 0, 409)

	progress("fast", 5, 0, 409) // finish with no run on the clock
	// fast: start at Shavings, reach Blow, fire-out back to Shavings, resume, then burn rope at 62.04s.
	progress("fast", 1, 0, 200)
	progress("fast", 5, 0, 409) // too fast to count
	progress("fast", 3, 0, 200)
	progress("fast", 1, 1, 200)
	at(15 * time.Second)
	if page := serve("GET", gameURL, "", "fast", 200); !strings.Contains(page, `data-resume="1" data-stage="1" data-outs="1" data-elapsed="15000"`) {
		t.Fatalf("resume: %s", page)
	}
	progress("fast", 4, 0, 409) // outs can't go down
	progress("fast", 4, 1, 200)
	progress("fast", 3, 1, 409) // stage can't go backwards without a fire-out
	progress("fast", 6, 1, 400)
	progress("fast", 0, 1, 400)
	at(62*time.Second + 40*time.Millisecond)
	if res := progress("fast", 5, 1, 200); !strings.Contains(res, `"time":"1:02.0"`) {
		t.Fatalf("finish: %s", res)
	}
	// Once fast finishes the open season game, free play unlocks immediately even before cutoff.
	if page := serve("GET", "/games/fire-making?practice=1", "", "fast", 200); !strings.Contains(page, "fire-making.js") || strings.Contains(page, "data-action") {
		t.Fatalf("free play unlocked after finishing season run: %s", page)
	}
	progress("fast", 5, 2, 409) // locked
	if page := serve("GET", gameURL, "", "fast", 200); !strings.Contains(page, "Your time: 1:02.0 · 1 fire-out") || strings.Contains(page, "data-action") {
		t.Fatalf("played: %s", page)
	}

	// tie: clean in 62.09s (same tenth as fast). slow: 85s with two fire-outs. quit: reached Build, then fire-out.
	at(0)
	progress("tie", 1, 0, 200)
	progress("tie", 4, 0, 200)
	at(62*time.Second + 90*time.Millisecond)
	progress("tie", 5, 0, 200)
	at(0)
	progress("slow", 1, 0, 200)
	progress("slow", 3, 1, 200)
	progress("slow", 1, 2, 200)
	at(85 * time.Second)
	progress("slow", 5, 2, 200)
	progress("quit", 4, 0, 200)
	progress("quit", 1, 1, 200)

	now = time.Date(2026, 12, 24, 0, 58, 0, 0, time.UTC)
	serve("POST", "/api/fire-games/"+game.ID+"/resolve", "", "admin", 409) // before cutoff
	now = time.Date(2026, 12, 24, 0, 59, 0, 0, time.UTC)
	progress("idle", 1, 0, 409) // closed
	serve("POST", "/api/fire-games/"+game.ID+"/resolve", "", "fast", 403)
	if err := httpapi.New(pool, httpapi.WithClock(func() time.Time { return now })).ResolveDueGames(ctx); err != nil {
		t.Fatal(err)
	}
	serve("POST", "/api/fire-games/"+game.ID+"/resolve", "", "admin", 200) // idempotent: no second award

	// Closed: free play opens to players and signed-in non-members alike.
	if page := serve("GET", "/games/fire-making?practice=1", "", "fast", 200); !strings.Contains(page, "fire-making.js") || strings.Contains(page, "data-action") {
		t.Fatalf("free play after close: %s", page)
	}
	if hub := serve("GET", "/games", "", "outsider", 200); !strings.Contains(hub, "/games/fire-making?practice=1") || strings.Contains(hub, gameURL) || strings.Contains(hub, "<h2>Season") {
		t.Fatalf("outsider closed /games: %s", hub)
	}
	if page := serve("GET", "/games/fire-making?practice=1", "", "outsider", 200); !strings.Contains(page, "fire-making.js") || strings.Contains(page, "data-action") {
		t.Fatalf("outsider free play after close: %s", page)
	}
	if page := serve("GET", gameURL, "", "outsider", 200); !strings.Contains(page, "Request access") || strings.Contains(page, "fire-making.js") {
		t.Fatalf("outsider season game page: %s", page)
	}
	if hub := serve("GET", "/games", "", "fast", 200); !strings.Contains(hub, "/games/fire-making?practice=1") {
		t.Fatal("free play not listed on /games after close")
	}

	if page := serve("GET", gameURL, "", "idle", 200); !strings.Contains(page, "You didn't play this one") || !strings.Contains(page, ">fast</a>") || !strings.Contains(page, "Build (4/4)") {
		t.Fatalf("results: %s", page)
	}
	var res struct {
		Type    string `json:"type"`
		Players []struct {
			Name        string `json:"name"`
			Place       int    `json:"place"`
			Points      int    `json:"points"`
			PlacePoints int    `json:"place_points"`
			Finished    bool   `json:"finished"`
			TimeMS      int64  `json:"time_ms"`
			Stage       int    `json:"stage"`
			Outs        int    `json:"outs"`
		} `json:"players"`
	}
	if err := json.Unmarshal([]byte(serve("GET", "/api/instances/"+instanceID+"/game-results/13", "", "admin", 200)), &res); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, p := range res.Players {
		got = append(got, fmt.Sprintf("%s %d %d %d %t %d %d %d", p.Name, p.Place, p.Points, p.PlacePoints, p.Finished, p.TimeMS, p.Stage, p.Outs))
	}
	want := "fast 1 4 3 true 62040 5 1|tie 1 4 3 true 62090 5 0|slow 2 3 2 true 85000 5 2|quit 0 0 0 false 0 4 1"
	if got := strings.Join(got, "|"); res.Type != "fire_making" || got != want {
		t.Errorf("game results: %s\n got %s\nwant %s", res.Type, got, want)
	}
	var awardRows int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM bonus_point_ledger_entries WHERE award_key = 'fire_making'`).Scan(&awardRows); err != nil || awardRows != 3 {
		t.Fatalf("fire_making ledger rows %d, err %v; want 3", awardRows, err)
	}
	if page := serve("GET", "/players/"+ids["fast"], "", "idle", 200); !strings.Contains(page, "Fire Making") || !strings.Contains(page, "1:02.0 · 1 fire-out · &#43;4 pts") {
		t.Fatalf("profile: %s", page)
	}
	if page := serve("GET", "/players/"+ids["quit"], "", "idle", 200); !strings.Contains(page, "reached Build (4/4) · 1 fire-out · &#43;0 pts") {
		t.Fatalf("quit profile: %s", page)
	}
	if list := serve("GET", "/api/instances/"+instanceID+"/scheduled-games", "", "admin", 200); !strings.Contains(list, "fire_making") {
		t.Fatalf("scheduled games: %s", list)
	}
}
