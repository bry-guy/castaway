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

// Reopening a resolved Fire Making game via PUT /instances/:id/fire-games/:episode/cutoff clears its prior
// resolution activity and award rows so late finishers can complete and re-resolving awards cleanly without
// double-counting; moving an open game's cutoff to now allows immediate manual close + resolve.
func TestFireMakingReopenAndEarlyClose(t *testing.T) {
	ctx, pool := integrationPool(t)
	defer pool.Close()
	resetDatabase(t, ctx, pool)
	q := db.New(pool)
	instance := createInstanceForTest(t, ctx, q, "Fire reopen season", 51)
	instanceID := uuid.UUID(instance.ID.Bytes).String()
	opens := time.Date(2026, 12, 17, 1, 0, 0, 0, time.UTC)
	cutoff := time.Date(2026, 12, 24, 0, 59, 0, 0, time.UTC)
	now := opens.Add(time.Hour)
	for _, user := range []string{"admin", "early", "resumer", "late"} {
		player := createParticipantForTest(t, ctx, q, instance.ID, user)
		if _, err := q.SetParticipantDiscordUserID(ctx, db.SetParticipantDiscordUserIDParams{ID: player.ID, DiscordUserID: pgtype.Text{String: user, Valid: true}}); err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256([]byte(user + "-fire-reopen"))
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
		req.AddCookie(&http.Cookie{Name: "castaway_session", Value: user + "-fire-reopen"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s as %s: HTTP %d, want %d: %s", method, path, user, rec.Code, status, rec.Body)
		}
		return rec.Body.String()
	}

	var game struct {
		ID string `json:"id"`
	}
	window := fmt.Sprintf(`{"episode_number":13,"opens_at":%q,"cutoff_at":%q}`, opens.Format(time.RFC3339), cutoff.Format(time.RFC3339))
	if err := json.Unmarshal([]byte(serve("POST", "/api/instances/"+instanceID+"/fire-games", window, "admin", 200)), &game); err != nil {
		t.Fatal(err)
	}
	gameURL := "/games/fire-making/" + game.ID
	cutoffPath := "/api/instances/" + instanceID + "/fire-games/13/cutoff"

	// early finishes in 120s; resumer starts and reaches stage 3.
	serve("POST", gameURL+"/progress", `{"stage":1,"outs":0}`, "early", 200)
	serve("POST", gameURL+"/progress", `{"stage":1,"outs":0}`, "resumer", 200)
	now = now.Add(60 * time.Second)
	serve("POST", gameURL+"/progress", `{"stage":3,"outs":1}`, "resumer", 200)
	now = now.Add(60 * time.Second)
	serve("POST", gameURL+"/progress", `{"stage":5,"outs":0}`, "early", 200)

	// Cutoff passes and the game resolves: 1 award row for early (+4).
	now = cutoff.Add(time.Minute)
	serve("POST", "/api/fire-games/"+game.ID+"/resolve", "", "admin", 200)
	var awardRows int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM bonus_point_ledger_entries WHERE award_key = 'fire_making'`).Scan(&awardRows); err != nil || awardRows != 1 {
		t.Fatalf("initial award rows %d, err %v; want 1", awardRows, err)
	}

	// Non-admin is forbidden; resolved game refuses non-future cutoff; before opens_at is 400.
	extended := cutoff.Add(7 * 24 * time.Hour)
	serve("PUT", cutoffPath, fmt.Sprintf(`{"cutoff_at":%q}`, extended.Format(time.RFC3339)), "early", 403)
	serve("PUT", cutoffPath, fmt.Sprintf(`{"cutoff_at":%q}`, now.Add(-time.Minute).Format(time.RFC3339)), "admin", 409)
	serve("PUT", cutoffPath, fmt.Sprintf(`{"cutoff_at":%q}`, opens.Add(-time.Minute).Format(time.RFC3339)), "admin", 400)

	// Reopen until next week: clears prior award rows and allows unfinished/new players to play.
	var reopened struct {
		ID       string    `json:"id"`
		CutoffAt time.Time `json:"cutoff_at"`
		Resolved bool      `json:"resolved"`
	}
	if err := json.Unmarshal([]byte(serve("PUT", cutoffPath, fmt.Sprintf(`{"cutoff_at":%q}`, extended.Format(time.RFC3339)), "admin", 200)), &reopened); err != nil {
		t.Fatal(err)
	}
	if reopened.ID != game.ID || reopened.Resolved || !reopened.CutoffAt.Equal(extended) {
		t.Fatalf("unexpected reopened game: %+v", reopened)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM bonus_point_ledger_entries WHERE award_key = 'fire_making'`).Scan(&awardRows); err != nil || awardRows != 0 {
		t.Fatalf("award rows after reopen %d, err %v; want 0", awardRows, err)
	}

	// late beats early in 60s; resumer finishes their existing run; early remains finished.
	now = now.Add(time.Hour)
	serve("POST", gameURL+"/progress", `{"stage":5,"outs":0}`, "early", 409)
	serve("POST", gameURL+"/progress", `{"stage":1,"outs":0}`, "late", 200)
	now = now.Add(60 * time.Second)
	serve("POST", gameURL+"/progress", `{"stage":5,"outs":0}`, "late", 200)
	serve("POST", gameURL+"/progress", `{"stage":5,"outs":1}`, "resumer", 200)

	// Early manual close: move cutoff to now and resolve cleanly without duplicate rows.
	now = now.Add(time.Minute)
	serve("PUT", cutoffPath, fmt.Sprintf(`{"cutoff_at":%q}`, now.Format(time.RFC3339)), "admin", 200)
	serve("POST", "/api/fire-games/"+game.ID+"/resolve", "", "admin", 200)

	if err := pool.QueryRow(ctx, `SELECT count(*) FROM bonus_point_ledger_entries WHERE award_key = 'fire_making'`).Scan(&awardRows); err != nil || awardRows != 3 {
		t.Fatalf("re-resolved award rows %d, err %v; want 3", awardRows, err)
	}
	var res struct {
		Players []struct {
			Name   string `json:"name"`
			Place  int    `json:"place"`
			Points int    `json:"points"`
		} `json:"players"`
	}
	if err := json.Unmarshal([]byte(serve("GET", "/api/instances/"+instanceID+"/game-results/13", "", "admin", 200)), &res); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, p := range res.Players {
		got = append(got, fmt.Sprintf("%s %d %d", p.Name, p.Place, p.Points))
	}
	if want := "late 1 4|early 2 3|resumer 3 1"; strings.Join(got, "|") != want {
		t.Fatalf("re-resolved results = %q, want %q", strings.Join(got, "|"), want)
	}

	// Once a manual correction exists on the occurrence, reopening is refused so corrections aren't lost.
	var occID string
	if err := pool.QueryRow(ctx, `SELECT o.public_id::text FROM activity_occurrences o JOIN instance_activities a ON a.id = o.activity_id WHERE a.activity_type = 'fire_making' AND a.name = 'Fire Making: Episode 13'`).Scan(&occID); err != nil {
		t.Fatal(err)
	}
	var lateID string
	if err := pool.QueryRow(ctx, `SELECT public_id::text FROM participants WHERE name = 'late'`).Scan(&lateID); err != nil {
		t.Fatal(err)
	}
	serve("POST", "/api/instances/"+instanceID+"/occurrences/"+occID+"/corrections",
		fmt.Sprintf(`{"participant_id":%q,"points":1,"reason":"bonus fix"}`, lateID), "admin", 201)
	serve("PUT", cutoffPath, fmt.Sprintf(`{"cutoff_at":%q}`, extended.Add(time.Hour).Format(time.RFC3339)), "admin", 409)
}

// GET /instances/:id/fire-games/:episode/plays shows admins every participant's progress while the game is
// still open (game-results refuses until it resolves): finishers by time, then started runs, then not started.
func TestFireMakingAdminPlays(t *testing.T) {
	ctx, pool := integrationPool(t)
	defer pool.Close()
	resetDatabase(t, ctx, pool)
	q := db.New(pool)
	instance := createInstanceForTest(t, ctx, q, "Fire plays season", 51)
	instanceID := uuid.UUID(instance.ID.Bytes).String()
	opens := time.Date(2026, 12, 17, 1, 0, 0, 0, time.UTC)
	cutoff := time.Date(2026, 12, 24, 0, 59, 0, 0, time.UTC)
	now := opens.Add(time.Hour)
	for _, user := range []string{"admin", "fast", "slow", "idle"} {
		player := createParticipantForTest(t, ctx, q, instance.ID, user)
		if _, err := q.SetParticipantDiscordUserID(ctx, db.SetParticipantDiscordUserIDParams{ID: player.ID, DiscordUserID: pgtype.Text{String: user, Valid: true}}); err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256([]byte(user + "-fire-plays"))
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
		req.AddCookie(&http.Cookie{Name: "castaway_session", Value: user + "-fire-plays"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s as %s: HTTP %d, want %d: %s", method, path, user, rec.Code, status, rec.Body)
		}
		return rec.Body.String()
	}

	var game struct {
		ID string `json:"id"`
	}
	window := fmt.Sprintf(`{"episode_number":13,"opens_at":%q,"cutoff_at":%q}`, opens.Format(time.RFC3339), cutoff.Format(time.RFC3339))
	if err := json.Unmarshal([]byte(serve("POST", "/api/instances/"+instanceID+"/fire-games", window, "admin", 200)), &game); err != nil {
		t.Fatal(err)
	}
	gameURL := "/games/fire-making/" + game.ID
	serve("POST", gameURL+"/progress", `{"stage":1,"outs":0}`, "fast", 200)
	serve("POST", gameURL+"/progress", `{"stage":1,"outs":0}`, "slow", 200)
	now = now.Add(30 * time.Second)
	serve("POST", gameURL+"/progress", `{"stage":3,"outs":1}`, "slow", 200)
	now = now.Add(60 * time.Second)
	serve("POST", gameURL+"/progress", `{"stage":5,"outs":0}`, "fast", 200)

	playsPath := "/api/instances/" + instanceID + "/fire-games/13/plays"
	serve("GET", playsPath, "", "fast", 403)
	serve("GET", "/api/instances/"+instanceID+"/fire-games/12/plays", "", "admin", 404)
	var res struct {
		GameID   string `json:"game_id"`
		Open     bool   `json:"open"`
		Resolved bool   `json:"resolved"`
		Plays    []struct {
			Name          string `json:"name"`
			DiscordUserID string `json:"discord_user_id"`
			Started       bool   `json:"started"`
			Finished      bool   `json:"finished"`
			BestStage     int    `json:"best_stage"`
			Outs          int    `json:"outs"`
			TimeMS        int64  `json:"time_ms"`
		} `json:"plays"`
	}
	if err := json.Unmarshal([]byte(serve("GET", playsPath, "", "admin", 200)), &res); err != nil {
		t.Fatal(err)
	}
	if res.GameID != game.ID || !res.Open || res.Resolved {
		t.Fatalf("game = %+v, want open unresolved %s", res, game.ID)
	}
	var names []string
	for _, p := range res.Plays {
		names = append(names, p.Name)
	}
	if strings.Join(names, ",") != "fast,slow,admin,idle" {
		t.Fatalf("plays order = %v, want fast,slow,admin,idle", names)
	}
	fast, slow, idle := res.Plays[0], res.Plays[1], res.Plays[3]
	if !fast.Finished || !fast.Started || fast.BestStage != 5 || fast.TimeMS != 90000 {
		t.Fatalf("fast = %+v, want finished in 90000 ms", fast)
	}
	if !slow.Started || slow.Finished || slow.BestStage != 3 || slow.Outs != 1 || slow.TimeMS != 0 {
		t.Fatalf("slow = %+v, want started at stage 3 with 1 out", slow)
	}
	if idle.Started || idle.Finished || idle.DiscordUserID != "idle" {
		t.Fatalf("idle = %+v, want not started with discord id", idle)
	}
}

// PUT /instances/:id/fire-games/:episode/plays/:participant/time corrects a finished run's time (admin only)
// before the game resolves, and the corrected time is what places and scores the run.
func TestFireMakingSetPlayTime(t *testing.T) {
	ctx, pool := integrationPool(t)
	defer pool.Close()
	resetDatabase(t, ctx, pool)
	q := db.New(pool)
	instance := createInstanceForTest(t, ctx, q, "Fire time season", 51)
	instanceID := uuid.UUID(instance.ID.Bytes).String()
	opens := time.Date(2026, 12, 17, 1, 0, 0, 0, time.UTC)
	cutoff := time.Date(2026, 12, 24, 0, 59, 0, 0, time.UTC)
	now := opens.Add(time.Hour)
	ids := map[string]string{}
	for _, user := range []string{"admin", "quick", "stale", "idle"} {
		player := createParticipantForTest(t, ctx, q, instance.ID, user)
		ids[user] = uuid.UUID(player.ID.Bytes).String()
		if _, err := q.SetParticipantDiscordUserID(ctx, db.SetParticipantDiscordUserIDParams{ID: player.ID, DiscordUserID: pgtype.Text{String: user, Valid: true}}); err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256([]byte(user + "-fire-time"))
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
		req.AddCookie(&http.Cookie{Name: "castaway_session", Value: user + "-fire-time"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s as %s: HTTP %d, want %d: %s", method, path, user, rec.Code, status, rec.Body)
		}
		return rec.Body.String()
	}

	var game struct {
		ID string `json:"id"`
	}
	window := fmt.Sprintf(`{"episode_number":13,"opens_at":%q,"cutoff_at":%q}`, opens.Format(time.RFC3339), cutoff.Format(time.RFC3339))
	if err := json.Unmarshal([]byte(serve("POST", "/api/instances/"+instanceID+"/fire-games", window, "admin", 200)), &game); err != nil {
		t.Fatal(err)
	}
	gameURL := "/games/fire-making/" + game.ID
	// stale starts, then finishes three days later; quick finishes in 120 s.
	serve("POST", gameURL+"/progress", `{"stage":1,"outs":0}`, "stale", 200)
	now = now.Add(72 * time.Hour)
	serve("POST", gameURL+"/progress", `{"stage":1,"outs":0}`, "quick", 200)
	now = now.Add(120 * time.Second)
	serve("POST", gameURL+"/progress", `{"stage":5,"outs":0}`, "quick", 200)
	serve("POST", gameURL+"/progress", `{"stage":5,"outs":2}`, "stale", 200)

	timePath := func(user string) string {
		return "/api/instances/" + instanceID + "/fire-games/13/plays/" + ids[user] + "/time"
	}
	serve("PUT", timePath("stale"), `{"time_ms":95000}`, "stale", 403)
	serve("PUT", timePath("stale"), `{"time_ms":5000}`, "admin", 400)
	serve("PUT", timePath("idle"), `{"time_ms":95000}`, "admin", 404)
	serve("PUT", timePath("stale"), `{"time_ms":95000}`, "admin", 200)

	var res struct {
		Plays []struct {
			Name   string `json:"name"`
			TimeMS int64  `json:"time_ms"`
		} `json:"plays"`
	}
	if err := json.Unmarshal([]byte(serve("GET", "/api/instances/"+instanceID+"/fire-games/13/plays", "", "admin", 200)), &res); err != nil {
		t.Fatal(err)
	}
	if len(res.Plays) < 2 || res.Plays[0].Name != "stale" || res.Plays[0].TimeMS != 95000 || res.Plays[1].Name != "quick" {
		t.Fatalf("plays after correction = %+v, want stale 95000 ms first, then quick", res.Plays)
	}

	now = cutoff.Add(time.Minute)
	var resolved struct {
		Awards map[string]int `json:"awards"`
	}
	if err := json.Unmarshal([]byte(serve("POST", "/api/fire-games/"+game.ID+"/resolve", "", "admin", 200)), &resolved); err != nil {
		t.Fatal(err)
	}
	if resolved.Awards[ids["stale"]] != 4 || resolved.Awards[ids["quick"]] != 3 {
		t.Fatalf("awards = %v, want stale 4 (fastest) and quick 3", resolved.Awards)
	}
	serve("PUT", timePath("stale"), `{"time_ms":96000}`, "admin", 409)
}

// A run timed by play time: the page reports elapsed_ms with each save, a reload resumes at the saved stage with
// the saved play time (not the wall clock), time away doesn't count, and the finished time is the play time.
// Play time only goes up and can't pass the wall clock since the first save.
func TestFireMakingPlayTimeResume(t *testing.T) {
	ctx, pool := integrationPool(t)
	defer pool.Close()
	resetDatabase(t, ctx, pool)
	q := db.New(pool)
	instance := createInstanceForTest(t, ctx, q, "Fire resume season", 51)
	instanceID := uuid.UUID(instance.ID.Bytes).String()
	opens := time.Date(2026, 12, 17, 1, 0, 0, 0, time.UTC)
	cutoff := time.Date(2026, 12, 24, 0, 59, 0, 0, time.UTC)
	now := opens.Add(time.Hour)
	for _, user := range []string{"admin", "napper", "rusher"} {
		player := createParticipantForTest(t, ctx, q, instance.ID, user)
		if _, err := q.SetParticipantDiscordUserID(ctx, db.SetParticipantDiscordUserIDParams{ID: player.ID, DiscordUserID: pgtype.Text{String: user, Valid: true}}); err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256([]byte(user + "-fire-resume"))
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
		req.AddCookie(&http.Cookie{Name: "castaway_session", Value: user + "-fire-resume"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s as %s: HTTP %d, want %d: %s", method, path, user, rec.Code, status, rec.Body)
		}
		return rec.Body.String()
	}
	var game struct {
		ID string `json:"id"`
	}
	window := fmt.Sprintf(`{"episode_number":13,"opens_at":%q,"cutoff_at":%q}`, opens.Format(time.RFC3339), cutoff.Format(time.RFC3339))
	if err := json.Unmarshal([]byte(serve("POST", "/api/instances/"+instanceID+"/fire-games", window, "admin", 200)), &game); err != nil {
		t.Fatal(err)
	}
	gameURL := "/games/fire-making/" + game.ID
	progress := func(user, body string, status int) string {
		t.Helper()
		return serve("POST", gameURL+"/progress", body, user, status)
	}

	// napper plays 40 s to Blow with a fire-out, leaves for a day, and comes back.
	progress("napper", `{"stage":1,"outs":0,"elapsed_ms":0}`, 200)
	now = now.Add(40 * time.Second)
	progress("napper", `{"stage":3,"outs":1,"elapsed_ms":40000}`, 200)
	now = now.Add(24 * time.Hour)
	if page := serve("GET", gameURL, "", "napper", 200); !strings.Contains(page, `data-resume="1" data-stage="3" data-outs="1" data-elapsed="40000"`) {
		t.Fatalf("resume attrs should carry the saved stage, outs and play time:\n%s", page)
	}
	// A stale lower clock can't take play time back; the resumed page reports from 40 s on.
	progress("napper", `{"stage":3,"outs":1,"elapsed_ms":30000}`, 200)
	now = now.Add(50 * time.Second)
	var done struct {
		TimeMS int64 `json:"time_ms"`
	}
	if err := json.Unmarshal([]byte(progress("napper", `{"stage":5,"outs":1,"elapsed_ms":90000}`, 200)), &done); err != nil || done.TimeMS != 90000 {
		t.Fatalf("finish time_ms = %d (err %v), want 90000 play time, not the day away", done.TimeMS, err)
	}
	if page := serve("GET", gameURL, "", "napper", 200); !strings.Contains(page, "1:30.0") {
		t.Fatalf("finished page should show the play time 1:30.0:\n%s", page)
	}

	// rusher claims more play time than the wall clock allows: it's capped, and a too-fast finish is refused.
	progress("rusher", `{"stage":1,"outs":0,"elapsed_ms":0}`, 200)
	now = now.Add(5 * time.Second)
	progress("rusher", `{"stage":5,"outs":0,"elapsed_ms":600000}`, 409)
	now = now.Add(20 * time.Second)
	if err := json.Unmarshal([]byte(progress("rusher", `{"stage":5,"outs":0,"elapsed_ms":600000}`, 200)), &done); err != nil || done.TimeMS != 25000 {
		t.Fatalf("rusher time_ms = %d (err %v), want 25000 (capped at the wall clock)", done.TimeMS, err)
	}

	var plays struct {
		Plays []struct {
			Name   string `json:"name"`
			TimeMS int64  `json:"time_ms"`
		} `json:"plays"`
	}
	if err := json.Unmarshal([]byte(serve("GET", "/api/instances/"+instanceID+"/fire-games/13/plays", "", "admin", 200)), &plays); err != nil {
		t.Fatal(err)
	}
	if len(plays.Plays) < 2 || plays.Plays[0].Name != "rusher" || plays.Plays[0].TimeMS != 25000 || plays.Plays[1].Name != "napper" || plays.Plays[1].TimeMS != 90000 {
		t.Fatalf("plays = %+v, want rusher 25000 then napper 90000", plays.Plays)
	}
}
