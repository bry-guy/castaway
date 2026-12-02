package httpapi_test

import (
	"crypto/sha256"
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

// Hold the Line is an admin-only prototype: admins get the page, players a 404 and no link on /games.
func TestHoldTheLineIsAdminOnly(t *testing.T) {
	ctx, pool := integrationPool(t)
	defer pool.Close()
	resetDatabase(t, ctx, pool)
	q := db.New(pool)
	instance := createInstanceForTest(t, ctx, q, "Hold season", 51)
	for _, user := range []string{"admin", "player"} {
		player := createParticipantForTest(t, ctx, q, instance.ID, user)
		if _, err := q.SetParticipantDiscordUserID(ctx, db.SetParticipantDiscordUserIDParams{ID: player.ID, DiscordUserID: pgtype.Text{String: user, Valid: true}}); err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256([]byte(user + "-hold"))
		if _, err := pool.Exec(ctx, `INSERT INTO web_sessions (token_hash, discord_user_id, discord_username, kind, expires_at) VALUES ($1,$2,$2,'browser',$3)`, hash[:], user, time.Now().AddDate(0, 1, 0)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := q.CreateInstanceAdmin(ctx, db.CreateInstanceAdminParams{InstanceID: instance.ID, DiscordUserID: "admin"}); err != nil {
		t.Fatal(err)
	}
	router := httpapi.New(pool, httpapi.WithPublic(httpapi.PublicConfig{BaseURL: "https://castaway.example", InstanceID: uuid.UUID(instance.ID.Bytes).String()})).PublicRouter()
	get := func(path, user string, status int) string {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.AddCookie(&http.Cookie{Name: "castaway_session", Value: user + "-hold"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("GET %s as %s: HTTP %d, want %d", path, user, rec.Code, status)
		}
		return rec.Body.String()
	}
	if page := get("/games/hold-the-line", "admin", 200); !strings.Contains(page, "hold-the-line.js") {
		t.Fatalf("admin page: %s", page)
	}
	if !strings.Contains(get("/games", "admin", 200), "/games/hold-the-line") {
		t.Fatal("admin link missing on /games")
	}
	get("/games/hold-the-line", "player", 404)
	if strings.Contains(get("/games", "player", 200), "/games/hold-the-line") {
		t.Fatal("players must not see the prototype on /games")
	}
}
