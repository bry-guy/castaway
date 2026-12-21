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

// Hold the Line: the server keeps the clock (start to end, capped at the last heartbeat + 2.5 s when the end never
// comes). Unlimited runs while open; the best counts. Points: longest +3, second +2 (ties in tenths share), +1 for
// a best over 15.0 s.
func TestHoldTheLine(t *testing.T) {
	ctx, pool := integrationPool(t)
	defer pool.Close()
	resetDatabase(t, ctx, pool)
	q := db.New(pool)
	instance := createInstanceForTest(t, ctx, q, "Hold season", 51)
	instanceID := uuid.UUID(instance.ID.Bytes).String()
	opens := time.Date(2026, 12, 3, 1, 0, 0, 0, time.UTC)
	now := opens.Add(-time.Hour)
	users := []string{"admin", "long", "tie", "mid", "short", "idle"}
	ids := map[string]string{}
	for _, user := range users {
		player := createParticipantForTest(t, ctx, q, instance.ID, user)
		ids[user] = uuid.UUID(player.ID.Bytes).String()
		if _, err := q.SetParticipantDiscordUserID(ctx, db.SetParticipantDiscordUserIDParams{ID: player.ID, DiscordUserID: pgtype.Text{String: user, Valid: true}}); err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256([]byte(user + "-hold"))
		if _, err := pool.Exec(ctx, `INSERT INTO web_sessions (token_hash, discord_user_id, discord_username, kind, expires_at) VALUES ($1,$2,$2,'browser',$3)`, hash[:], user, now.AddDate(0, 1, 0)); err != nil {
			t.Fatal(err)
		}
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
		req.AddCookie(&http.Cookie{Name: "castaway_session", Value: user + "-hold"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s as %s: HTTP %d, want %d: %s", method, path, user, rec.Code, status, rec.Body)
		}
		return rec.Body.String()
	}
	at := func(d time.Duration) { now = opens.Add(time.Hour + d) } // everyone plays an hour after it opens

	// No game yet: free play is available immediately, unscored; admins can always test.
	serve("GET", "/games/hold-the-line", "", "long", 303)
	if page := serve("GET", "/games/hold-the-line?practice=1", "", "long", 200); !strings.Contains(page, "hold-the-line.js") || strings.Contains(page, "data-action") {
		t.Fatalf("immediate free play board: %s", page)
	}
	if page := serve("GET", "/games/hold-the-line?practice=1", "", "admin", 200); !strings.Contains(page, "hold-the-line.js") || strings.Contains(page, "data-action") {
		t.Fatalf("admin test board: %s", page)
	}
	if hub := serve("GET", "/games", "", "admin", 200); !strings.Contains(hub, "/games/hold-the-line?practice=1") || strings.Contains(hub, "Test Hold the Line") {
		t.Fatal("admins get free play in the hub, and no test panel")
	}
	if hub := serve("GET", "/games", "", "long", 200); !strings.Contains(hub, "/games/hold-the-line?practice=1") {
		t.Fatal("players get Hold the Line free play when no season game is open")
	}

	create := "/api/instances/" + instanceID + "/hold-games"
	window := fmt.Sprintf(`{"episode_number":11,"opens_at":%q,"cutoff_at":"2026-12-10T00:59:00Z"}`, opens.Format(time.RFC3339))
	serve("POST", create, window, "long", 403)
	var game struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal([]byte(serve("POST", create, window, "admin", 200)), &game); err != nil {
		t.Fatal(err)
	}
	var seed int64
	if err := pool.QueryRow(ctx, `SELECT wind_seed FROM hold_games WHERE public_id = $1`, game.ID).Scan(&seed); err != nil || seed < 1 {
		t.Fatalf("wind seed %d, err %v", seed, err)
	}
	gameURL := "/games/hold-the-line/" + game.ID
	if page := serve("GET", gameURL+"?play=1", "", "long", 200); !strings.Contains(page, "Opens") || strings.Contains(page, "data-action") {
		t.Fatalf("upcoming: %s", page)
	}
	post := func(user, body string, status int) string {
		t.Helper()
		return serve("POST", gameURL+"/progress", body, user, status)
	}
	const start, beat = `{"event":"start"}`, `{"event":"heartbeat"}`
	end := func(cause string) string { return fmt.Sprintf(`{"event":"end","cause":%q}`, cause) }
	post("long", start, 409) // not open yet

	at(0)
	if page := serve("GET", "/games/hold-the-line", "", "long", 200); !strings.Contains(page, gameURL+"?play=1") {
		t.Fatalf("open game: %s", page)
	}
	board := serve("GET", gameURL+"?play=1", "", "long", 200)
	if want := fmt.Sprintf(`data-action="%s" data-seed="%d" data-best="0"`, gameURL, seed); !strings.Contains(board, want) {
		t.Fatalf("board: want %s in %s", want, board)
	}
	if hub := serve("GET", "/games", "", "long", 200); !strings.Contains(hub, gameURL) || strings.Contains(hub, "/games/hold-the-line?practice=1") {
		t.Fatal("game must be listed on /games, free play not yet")
	}

	// run plays from from, heartbeating every 2 s up to beatsTo.
	run := func(user string, from, beatsTo time.Duration) {
		t.Helper()
		at(from)
		post(user, start, 200)
		for d := from + 2*time.Second; d <= beatsTo; d += 2 * time.Second {
			at(d)
			post(user, beat, 200)
		}
	}
	post("idle", beat, 409)               // no run
	post("long", `{"event":"jump"}`, 400) // unknown event
	post("long", `{"event":"end"}`, 400)  // end needs a cause
	// long: 5.04 s, then 21.23 s (the best).
	run("long", 0, 4*time.Second)
	at(5*time.Second + 40*time.Millisecond)
	if res := post("long", end("ball"), 200); !strings.Contains(res, `"time":"0:05.0"`) {
		t.Fatalf("end: %s", res)
	}
	post("long", end("ball"), 409) // already over
	post("long", beat, 409)
	run("long", 10*time.Second, 30*time.Second)
	at(31*time.Second + 230*time.Millisecond)
	post("long", end("fell"), 200)
	if page := serve("GET", gameURL, "", "long", 200); !strings.Contains(page, "Your best: 0:21.2 · 2 runs") {
		t.Fatalf("best: %s", page)
	}
	if page := serve("GET", gameURL+"?play=1", "", "long", 200); !strings.Contains(page, `data-best="21230"`) {
		t.Fatalf("board best: %s", page)
	}
	// tie: 21.29 s, the same tenth as long. mid: closes the tab after the 14 s heartbeat, so it counts 16.5 s, and
	// a heartbeat after that is too late. short: exactly 15.0 s.
	run("tie", 0, 20*time.Second)
	at(21*time.Second + 290*time.Millisecond)
	post("tie", end("ball"), 200)
	run("mid", 0, 14*time.Second)
	at(17 * time.Second)
	post("mid", beat, 409)
	run("short", 0, 14*time.Second)
	at(15 * time.Second)
	if res := post("short", end("fell"), 200); !strings.Contains(res, `"time_ms":15000`) {
		t.Fatalf("short: %s", res)
	}

	now = time.Date(2026, 12, 10, 0, 58, 0, 0, time.UTC)
	serve("POST", "/api/hold-games/"+game.ID+"/resolve", "", "admin", 409) // before cutoff
	now = time.Date(2026, 12, 10, 0, 59, 0, 0, time.UTC)
	post("idle", start, 409) // closed
	serve("GET", gameURL+"?play=1", "", "long", 200)
	serve("POST", "/api/hold-games/"+game.ID+"/resolve", "", "long", 403)
	if err := httpapi.New(pool, httpapi.WithClock(func() time.Time { return now })).ResolveDueGames(ctx); err != nil {
		t.Fatal(err)
	}
	serve("POST", "/api/hold-games/"+game.ID+"/resolve", "", "admin", 200) // already resolved: no second award

	// Closed: free play opens.
	if page := serve("GET", "/games/hold-the-line?practice=1", "", "long", 200); !strings.Contains(page, "hold-the-line.js") || strings.Contains(page, "data-action") {
		t.Fatalf("free play after close: %s", page)
	}
	if hub := serve("GET", "/games", "", "long", 200); !strings.Contains(hub, "/games/hold-the-line?practice=1") {
		t.Fatal("free play not listed on /games after close")
	}
	if page := serve("GET", gameURL, "", "idle", 200); !strings.Contains(page, "You didn't play this one") || !strings.Contains(page, ">long</a>") || !strings.Contains(page, "0:16.5") {
		t.Fatalf("results: %s", page)
	}

	var res struct {
		Type    string `json:"type"`
		Players []struct {
			Name        string `json:"name"`
			Place       int    `json:"place"`
			Points      int    `json:"points"`
			PlacePoints int    `json:"place_points"`
			LongPoints  int    `json:"long_points"`
			TimeMS      int64  `json:"time_ms"`
			Runs        int    `json:"runs"`
		} `json:"players"`
	}
	if err := json.Unmarshal([]byte(serve("GET", "/api/instances/"+instanceID+"/game-results/11", "", "admin", 200)), &res); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, p := range res.Players {
		got = append(got, fmt.Sprintf("%s %d %d %d %d %d %d", p.Name, p.Place, p.Points, p.PlacePoints, p.LongPoints, p.TimeMS, p.Runs))
	}
	want := "tie 1 4 3 1 21290 1|long 1 4 3 1 21230 2|mid 2 3 2 1 16500 1|short 3 0 0 0 15000 1"
	if got := strings.Join(got, "|"); res.Type != "hold_the_line" || got != want {
		t.Errorf("game results: %s\n got %s\nwant %s", res.Type, got, want)
	}
	var awardRows int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM bonus_point_ledger_entries WHERE award_key = 'hold_the_line'`).Scan(&awardRows); err != nil || awardRows != 3 {
		t.Fatalf("hold_the_line ledger rows %d, err %v; want 3", awardRows, err)
	}
	if page := serve("GET", "/players/"+ids["long"], "", "idle", 200); !strings.Contains(page, "Hold the Line") || !strings.Contains(page, "0:21.2 · 2 runs · &#43;4 pts") {
		t.Fatalf("profile: %s", page)
	}
	if list := serve("GET", "/api/instances/"+instanceID+"/scheduled-games", "", "admin", 200); !strings.Contains(list, "hold_the_line") {
		t.Fatalf("scheduled games: %s", list)
	}
}
