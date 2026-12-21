package httpapi_test

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/bry-guy/srvivor/apps/castaway-web/internal/db"
	"github.com/bry-guy/srvivor/apps/castaway-web/internal/freetheblock"
	"github.com/bry-guy/srvivor/apps/castaway-web/internal/httpapi"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestFreePlayArcadeAndSeasonGating(t *testing.T) {
	ctx, pool := integrationPool(t)
	defer pool.Close()
	resetDatabase(t, ctx, pool)
	q := db.New(pool)
	instance := createInstanceForTest(t, ctx, q, "Season 51", 51)
	instanceID := uuid.UUID(instance.ID.Bytes).String()
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	for _, user := range []string{"admin", "player"} {
		p := createParticipantForTest(t, ctx, q, instance.ID, user)
		if _, err := q.SetParticipantDiscordUserID(ctx, db.SetParticipantDiscordUserIDParams{
			ID: p.ID, DiscordUserID: pgtype.Text{String: user, Valid: true},
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := q.CreateInstanceAdmin(ctx, db.CreateInstanceAdminParams{InstanceID: instance.ID, DiscordUserID: "admin"}); err != nil {
		t.Fatal(err)
	}
	for _, user := range []string{"admin", "player", "outsider"} {
		hash := sha256.Sum256([]byte(user + "-fp"))
		if _, err := pool.Exec(ctx, `INSERT INTO web_sessions (token_hash, discord_user_id, discord_username, kind, expires_at)
			VALUES ($1,$2,$2,'browser',$3)`, hash[:], user, now.AddDate(0, 1, 0)); err != nil {
			t.Fatal(err)
		}
	}

	const base = "https://castaway.example"
	router := httpapi.New(pool,
		httpapi.WithClock(func() time.Time { return now }),
		httpapi.WithPublic(httpapi.PublicConfig{BaseURL: base, InstanceID: instanceID, DiscordClientSecret: "test-secret"}),
	).PublicRouter()

	serve := func(method, path, body, user string, status int) string {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", base)
		req.AddCookie(&http.Cookie{Name: "castaway_session", Value: user + "-fp"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s as %s: HTTP %d, want %d: %s", method, path, user, rec.Code, status, rec.Body)
		}
		return rec.Body.String()
	}

	// 1. All 8 solo games are immediately available in Free Play for both season members and signed-in non-members.
	freePaths := []string{
		"/games/free-the-block?practice=1",
		"/games/fire-making?practice=1",
		"/games/hold-the-line?practice=1",
		"/games/stack-em-up?practice=1",
		"/games/tilt-table?practice=1",
		"/games/inside-track?practice=1",
		"/games/castawordle?practice=1",
		"/games/scramble?practice=1",
	}
	for _, user := range []string{"player", "outsider"} {
		hub := serve("GET", "/games", "", user, 200)
		for _, p := range freePaths {
			if !strings.Contains(hub, p) {
				t.Fatalf("%s /games missing %s", user, p)
			}
			page := serve("GET", p, "", user, 200)
			if strings.Contains(page, `data-action="/games/`) {
				t.Fatalf("%s %s must not carry scored data-action: %s", user, p, page)
			}
		}
		if user == "player" && (!strings.Contains(hub, "Season 51") || !strings.Contains(hub, "Scored for season")) {
			t.Fatalf("player /games missing season visual markers")
		}
		if user == "outsider" && strings.Contains(hub, "Scored for season") {
			t.Fatalf("outsider /games must not show season section")
		}
	}

	// 2. Free the Block seeded Easy / Medium / Hard puzzles return verified solvable boards with exact optimums.
	for _, diff := range []string{"easy", "medium", "hard"} {
		raw := serve("GET", "/games/free-the-block/puzzle?difficulty="+diff+"&seed=test-"+diff, "", "outsider", 200)
		var p freetheblock.Puzzle
		if err := json.Unmarshal([]byte(raw), &p); err != nil {
			t.Fatalf("unmarshal %s puzzle: %v", diff, err)
		}
		if p.Difficulty != diff || p.Seed != "test-"+diff {
			t.Fatalf("unexpected puzzle meta: %+v", p)
		}
		opt, err := freetheblock.SolvePuzzle(p.Pieces)
		if err != nil || opt != p.Optimum {
			t.Fatalf("%s SolvePuzzle opt=%d err=%v want %d", diff, opt, err, p.Optimum)
		}
	}

	// 3. Recording free-play runs stores only in free_play_runs (including for non-members) and shows personal best on /games.
	res := serve("POST", "/games/free-play/runs",
		`{"game_kind":"free_the_block","seed":"abc123","difficulty":"hard","solved":true,"score":42,"details":{"optimum":38}}`,
		"outsider", 200)
	if !strings.Contains(res, `"saved":true`) || !strings.Contains(res, `"Best 42 moves"`) {
		t.Fatalf("record free play run: %s", res)
	}
	res2 := serve("POST", "/games/free-play/runs",
		`{"game_kind":"free_the_block","seed":"def456","difficulty":"hard","solved":true,"score":39}`,
		"outsider", 200)
	if !strings.Contains(res2, `"Best 39 moves"`) || !strings.Contains(res2, `"plays":2`) {
		t.Fatalf("improved free play best: %s", res2)
	}
	if hub := serve("GET", "/games", "", "outsider", 200); !strings.Contains(hub, "Best 39 moves") {
		t.Fatalf("outsider /games missing personal best: %s", hub)
	}
	var seasonPlays int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM free_the_block_plays`).Scan(&seasonPlays); err != nil || seasonPlays != 0 {
		t.Fatalf("free play leaked into free_the_block_plays: count=%d err=%v", seasonPlays, err)
	}

	// 4. Opening an in-season Free the Block locks Free Play for an unfinished season member, but NOT for outsiders or admins.
	window := fmt.Sprintf(`{"episode_number":12,"opens_at":%q,"cutoff_at":%q}`,
		now.Add(-time.Hour).Format(time.RFC3339), now.Add(24*time.Hour).Format(time.RFC3339))
	var ftbGame struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal([]byte(serve("POST", "/api/instances/"+instanceID+"/free-the-block-games", window, "admin", 200)), &ftbGame); err != nil {
		t.Fatal(err)
	}
	ftbURL := "/games/free-the-block/" + ftbGame.ID
	if page := serve("GET", "/games/free-the-block?practice=1", "", "player", 200); !strings.Contains(page, `data-action="`+ftbURL+`"`) {
		t.Fatalf("player must be gated to scored board while season game is open: %s", page)
	}
	serve("GET", "/games/free-the-block/puzzle?difficulty=easy", "", "player", 409)
	serve("POST", "/games/free-play/runs", `{"game_kind":"free_the_block","seed":"x","difficulty":"easy","solved":true,"score":10}`, "player", 409)
	if hub := serve("GET", "/games", "", "player", 200); !strings.Contains(hub, "Complete Episode 12 first") || strings.Contains(hub, "/games/free-the-block?practice=1") {
		t.Fatalf("player /games should show locked Free the Block card pointing to episode 12")
	}
	// Outsider and admin stay unlocked.
	serve("GET", "/games/free-the-block/puzzle?difficulty=easy", "", "outsider", 200)
	serve("GET", "/games/free-the-block/puzzle?difficulty=easy", "", "admin", 200)

	// Finishing the open season Free the Block unlocks Free Play for player immediately (before cutoff!).
	sol, err := freetheblock.Solve()
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(map[string]any{"moves": sol, "finished": true})
	if err != nil {
		t.Fatal(err)
	}
	serve("POST", ftbURL+"/progress", string(body), "player", 200)
	if page := serve("GET", "/games/free-the-block?practice=1", "", "player", 200); strings.Contains(page, "data-action") || !strings.Contains(page, `data-free-play="1"`) {
		t.Fatalf("free play should unlock immediately once season game is completed: %s", page)
	}
	serve("GET", "/games/free-the-block/puzzle?difficulty=medium", "", "player", 200)

	// 5. Free Play Castawordle evaluates guesses statelessly, rejects non-words, and writes only to free_play_runs.
	cwPage := serve("GET", "/games/castawordle?practice=1&seed=cw-seed", "", "outsider", 200)
	tokRe := regexp.MustCompile(`free-token="([^"]+)"`)
	m := tokRe.FindStringSubmatch(cwPage)
	if len(m) != 2 {
		t.Fatalf("missing free-token on castawordle free page")
	}
	cwToken := m[1]
	serve("POST", "/games/castawordle/free/guess", fmt.Sprintf(`{"token":%q,"guesses":[],"guess":"ZZZZZ"}`, cwToken), "outsider", 400)
	guessResp := serve("POST", "/games/castawordle/free/guess", fmt.Sprintf(`{"token":%q,"guesses":[],"guess":"TORCH"}`, cwToken), "outsider", 200)
	if !strings.Contains(guessResp, `"feedback"`) {
		t.Fatalf("unexpected castawordle free guess response: %s", guessResp)
	}
	var cwSeasonCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM castawordle_games`).Scan(&cwSeasonCount); err != nil || cwSeasonCount != 0 {
		t.Fatalf("free castawordle leaked into castawordle_games: %d", cwSeasonCount)
	}

	// 6. Free Play Island Scramble checks guesses statelessly and writes only to free_play_runs.
	scPage := serve("GET", "/games/scramble?practice=1&seed=sc-seed", "", "outsider", 200)
	scTokRe := regexp.MustCompile(`data-token="([^"]+)"`)
	sm := scTokRe.FindStringSubmatch(scPage)
	if len(sm) != 2 {
		t.Fatalf("missing data-token on scramble free page")
	}
	scToken := sm[1]
	// Submitting a wrong arrangement using tiles should return 200 {solved:false} or 400 if invalid tiles; test tampered token rejected.
	serve("POST", "/games/scramble/free/check", fmt.Sprintf(`{"token":%q,"guess":"AAAAA","wrong_checks":0}`, scToken+"bad"), "outsider", 400)
	var scSeasonCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM scramble_games`).Scan(&scSeasonCount); err != nil || scSeasonCount != 0 {
		t.Fatalf("free scramble leaked into scramble_games: %d", scSeasonCount)
	}
}
