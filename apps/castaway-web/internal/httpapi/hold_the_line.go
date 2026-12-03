package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/bry-guy/srvivor/apps/castaway-web/internal/db"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// Hold the Line: pull two ropes with your thumbs to keep a ball off the holes at both ends of a board while the
// phone keeps your balance on a beam, for as long as you can (site/assets/hold-the-line.js). Each game row has
// its own wind seed, so every real run gets the same gusts. Unlimited real runs while the game is open; each
// player's best counts. The page saves "start" at the ball's release, a heartbeat every ~2 s and "end" when the
// run is over, and the server keeps the clock: start to end, capped at the last heartbeat + holdGrace (a closed
// tab or a reload ends the run there).
// shortcut: the physics runs on the phone, so a determined player could post a fake run; fine for a friends'
// league, as with Tilt Table and Stack 'Em Up. Server-side replay of inputs would be the upgrade.
// League points: longest best +3, second longest +2 (ties in tenths share the place, dense), and +1 to everyone
// whose best is over holdLongRun (stacks with the place points).

const (
	holdGrace   = 2500 * time.Millisecond
	holdLongRun = 150 // tenths: more than 15.0 s earns +1
)

type holdPlayer struct {
	ID, Name, Tribe string
	Runs            int
	Best            time.Duration
}

// holdPlaces ranks players by best time in tenths, longest first (dense); a best under a tenth has no place (0).
func holdPlaces(players []holdPlayer) map[string]int {
	places := map[string]int{}
	for _, p := range players {
		if tiltTenths(p.Best) <= 0 {
			places[p.ID] = 0
			continue
		}
		better := map[int64]bool{}
		for _, o := range players {
			if tiltTenths(o.Best) > tiltTenths(p.Best) {
				better[tiltTenths(o.Best)] = true
			}
		}
		places[p.ID] = len(better) + 1
	}
	return places
}

// holdLongPoints: +1 for a best over 15.0 s (exactly 15.0 doesn't count).
func holdLongPoints(p holdPlayer) int {
	if tiltTenths(p.Best) > holdLongRun {
		return 1
	}
	return 0
}

// holdPoints gives each player's league points: place points (+3, +2) and +1 for lasting over 15 s.
func holdPoints(players []holdPlayer) (map[string]int, map[string]int) {
	places, points := holdPlaces(players), map[string]int{}
	for _, p := range players {
		points[p.ID] = tiltPlacePoints(places[p.ID]) + holdLongPoints(p)
	}
	return places, points
}

// holdRunTime is a run's length in SQL: to its end, capped at its last heartbeat + holdGrace ($2).
const holdRunTime = `LEAST(COALESCE(r.ended_at, 'infinity'::timestamptz), r.heartbeat_at + $2::interval) - r.started_at`

func loadHoldPlayers(ctx context.Context, q scrambleQuerier, gameID int64) ([]holdPlayer, error) {
	rows, err := q.Query(ctx, `SELECT p.public_id::text, p.name, COALESCE(t.name, ''), count(*),
			(EXTRACT(EPOCH FROM max(`+holdRunTime+`)) * 1000)::bigint
		FROM hold_runs r JOIN participants p ON p.id = r.participant_id JOIN hold_games g ON g.id = r.game_id
		LEFT JOIN LATERAL (SELECT pg.name FROM participant_group_membership_periods m JOIN participant_groups pg ON pg.id = m.participant_group_id
			WHERE m.participant_id = p.id AND pg.kind = 'tribe' AND m.starts_at <= g.cutoff_at AND (m.ends_at IS NULL OR m.ends_at > g.cutoff_at)
			ORDER BY m.starts_at DESC LIMIT 1) t ON true
		WHERE r.game_id = $1 GROUP BY p.id, p.public_id, p.name, t.name ORDER BY p.name`, gameID, holdGrace)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (holdPlayer, error) {
		var p holdPlayer
		var ms int64
		if err := row.Scan(&p.ID, &p.Name, &p.Tribe, &p.Runs, &ms); err != nil {
			return p, err
		}
		p.Best = time.Duration(ms) * time.Millisecond
		return p, nil
	})
}

// createHoldGame creates (or, before anyone plays it, reschedules) an instance's game for an episode. The wind
// seed is drawn when the row is created and kept on a reschedule.
func (s *Server) createHoldGame(c *gin.Context) {
	instanceID, ok := parseUUIDPath(c, "instanceID")
	if !ok || !s.requireInstanceAdminRequest(c, instanceID) {
		return
	}
	var req struct {
		Episode  int32     `json:"episode_number" binding:"required"`
		OpensAt  time.Time `json:"opens_at" binding:"required"`
		CutoffAt time.Time `json:"cutoff_at" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || !req.CutoffAt.After(req.OpensAt) {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "episode_number, opens_at and a later cutoff_at are required"})
		return
	}
	game := tiltGame{Episode: req.Episode}
	err := s.pool.QueryRow(c.Request.Context(), `INSERT INTO hold_games (instance_id, episode_number, opens_at, cutoff_at)
		SELECT id, $2, $3, $4 FROM instances WHERE public_id = $1
		ON CONFLICT (instance_id, episode_number) DO UPDATE SET opens_at = EXCLUDED.opens_at, cutoff_at = EXCLUDED.cutoff_at
			WHERE hold_games.resolved_at IS NULL AND NOT EXISTS (SELECT 1 FROM hold_runs r WHERE r.game_id = hold_games.id)
		RETURNING public_id, opens_at, cutoff_at, resolved_at IS NOT NULL`, instanceID, req.Episode, req.OpensAt, req.CutoffAt).
		Scan(&game.ID, &game.OpensAt, &game.CutoffAt, &game.Resolved)
	if errors.Is(err, pgx.ErrNoRows) {
		c.JSON(http.StatusConflict, errorResponse{Error: "instance not found, or this episode's game already started or resolved"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not save game"})
		return
	}
	c.JSON(http.StatusOK, game)
}

func (s *Server) resolveHoldGameRequest(c *gin.Context) {
	gameID, ok := parseUUIDPath(c, "gameID")
	if !ok {
		return
	}
	var instanceID uuid.UUID
	err := s.pool.QueryRow(c.Request.Context(), `SELECT i.public_id FROM hold_games g JOIN instances i ON i.id = g.instance_id WHERE g.public_id = $1`, gameID).Scan(&instanceID)
	if errors.Is(err, pgx.ErrNoRows) {
		c.JSON(http.StatusNotFound, errorResponse{Error: "game not found"})
		return
	}
	if err != nil || !s.requireInstanceAdminRequest(c, instanceID) {
		if err != nil {
			c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not load game"})
		}
		return
	}
	awards, err := s.resolveHoldGame(c.Request.Context(), gameID)
	if err != nil {
		c.JSON(http.StatusConflict, errorResponse{Error: err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"awards": awards})
}

// resolveHoldGame writes every player's points to the bonus ledger once; later calls return nil.
func (s *Server) resolveHoldGame(ctx context.Context, gameID uuid.UUID) (map[string]int, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() {
		if err := tx.Rollback(ctx); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			requestLogger.Error("rollback hold the line game", "error", err)
		}
	}()
	var (
		id            int64
		instance      uuid.UUID
		episode       int32
		opens, cutoff time.Time
		resolved      bool
	)
	if err := tx.QueryRow(ctx, `SELECT g.id, i.public_id, g.episode_number, g.opens_at, g.cutoff_at, g.resolved_at IS NOT NULL
		FROM hold_games g JOIN instances i ON i.id = g.instance_id WHERE g.public_id = $1 FOR UPDATE OF g`, gameID).
		Scan(&id, &instance, &episode, &opens, &cutoff, &resolved); err != nil {
		return nil, err
	}
	if resolved {
		return nil, nil
	}
	if s.now().Before(cutoff) {
		return nil, errScrambleOpen
	}
	players, err := loadHoldPlayers(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	places, awards := holdPoints(players)
	if len(players) > 0 {
		q := s.queries.WithTx(tx)
		at := pgtype.Timestamptz{Time: cutoff, Valid: true}
		name := fmt.Sprintf("Hold the Line: Episode %d", episode)
		activity, err := q.CreateInstanceActivity(ctx, db.CreateInstanceActivityParams{
			ActivityType: "hold_the_line", Name: name, Status: "completed", Metadata: []byte("{}"),
			StartsAt: pgtype.Timestamptz{Time: opens, Valid: true}, EndsAt: at, InstanceID: toPGUUID(instance),
		})
		if err != nil {
			return nil, err
		}
		occurrence, err := q.CreateActivityOccurrence(ctx, db.CreateActivityOccurrenceParams{
			OccurrenceType: "hold_the_line", Name: name, EffectiveAt: at, StartsAt: activity.StartsAt, EndsAt: at,
			Status: "resolved", Metadata: []byte("{}"), ActivityID: activity.ID,
		})
		if err != nil {
			return nil, err
		}
		for _, p := range players {
			if awards[p.ID] == 0 {
				continue
			}
			metadata, err := json.Marshal(map[string]any{"place": places[p.ID], "points": awards[p.ID], "time_ms": p.Best.Milliseconds(), "runs": p.Runs})
			if err != nil {
				return nil, err
			}
			if _, err := q.CreateBonusPointLedgerEntry(ctx, db.CreateBonusPointLedgerEntryParams{
				EntryKind: "award", Points: int32(awards[p.ID]), Visibility: "public", Reason: name, EffectiveAt: at, // #nosec G115 -- points are 0–4
				AwardKey: pgtype.Text{String: "hold_the_line", Valid: true}, Metadata: metadata,
				InstanceID: toPGUUID(instance), ParticipantID: toPGUUID(uuid.MustParse(p.ID)), ActivityOccurrenceID: occurrence.ID,
			}); err != nil {
				return nil, err
			}
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE hold_games SET resolved_at = $2 WHERE id = $1`, id, s.now()); err != nil {
		return nil, err
	}
	return awards, tx.Commit(ctx)
}

func (s *Server) resolveDueHoldGames(ctx context.Context) error {
	rows, err := s.pool.Query(ctx, `SELECT public_id FROM hold_games WHERE resolved_at IS NULL AND cutoff_at <= $1`, s.now())
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return err
	}
	for _, id := range ids {
		if _, err := s.resolveHoldGame(ctx, id); err != nil {
			return err
		}
	}
	return nil
}

type holdView struct {
	ID          string
	Episode     int32
	Open        bool
	Upcoming    bool
	OpensAt     time.Time
	CutoffAt    time.Time
	Runs        int
	Best        string
	Results     []holdResult
	ResultsWait bool
	seed        int64
}

type holdResult struct {
	Place    int
	ID, Name string
	Tribe    string
	Runs     int
	Time     string
	TimeMS   int64
	Points   int
	// The breakdown behind Points: place points (longest +3, second +2) and +1 for a best over 15 s.
	PlacePoints, LongPoints int
}

// loadHold finds /games/hold-the-line/:gameID, or the scheduled game that's open now (else the latest one).
func (s *Server) loadHold(c *gin.Context) (*holdView, int64, error) {
	var view holdView
	var dbID int64
	var resolved bool
	query := `SELECT g.id, g.public_id::text, g.episode_number, g.opens_at, g.cutoff_at, g.resolved_at IS NOT NULL, g.wind_seed
		FROM hold_games g JOIN instances i ON i.id = g.instance_id WHERE i.public_id = $1 AND `
	args := []any{s.public.InstanceID}
	if id := c.Param("gameID"); id != "" {
		if _, err := uuid.Parse(id); err != nil {
			return nil, 0, errScrambleNotFound
		}
		query += `g.public_id::text = $2`
		args = append(args, id)
	} else {
		query += `g.opens_at <= $2 ORDER BY g.opens_at DESC LIMIT 1`
		args = append(args, s.now())
	}
	err := s.pool.QueryRow(c.Request.Context(), query, args...).Scan(&dbID, &view.ID, &view.Episode, &view.OpensAt, &view.CutoffAt, &resolved, &view.seed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, 0, errScrambleNotFound
	}
	if err != nil {
		return nil, 0, err
	}
	now := s.now()
	view.Open = !now.Before(view.OpensAt) && now.Before(view.CutoffAt)
	view.Upcoming = now.Before(view.OpensAt)
	view.ResultsWait = !view.Open && !view.Upcoming && !resolved
	view.OpensAt, view.CutoffAt = easternTime(view.OpensAt), easternTime(view.CutoffAt)
	return &view, dbID, nil
}

// loadHoldBest is the signed-in player's run count and best run so far.
func (s *Server) loadHoldBest(ctx context.Context, dbID int64, discordID string) (int, time.Duration, error) {
	var runs int
	var ms int64
	err := s.pool.QueryRow(ctx, `SELECT count(*), COALESCE((EXTRACT(EPOCH FROM max(`+holdRunTime+`)) * 1000)::bigint, 0)
		FROM hold_runs r JOIN participants p ON p.id = r.participant_id JOIN instances i ON i.id = p.instance_id
		WHERE r.game_id = $1 AND i.public_id = $3 AND p.discord_user_id = $4`, dbID, holdGrace, s.public.InstanceID, discordID).Scan(&runs, &ms)
	return runs, time.Duration(ms) * time.Millisecond, err
}

// holdPage: the rules, your best and (once scored) the results; ?play=1 is the scored board while the game is
// open. Free play (?practice=1) opens to players once a game has closed; admins can always use it to test.
func (s *Server) holdPage(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	if !data.Allowed {
		renderSite(c, "home.html", data)
		return
	}
	ctx := c.Request.Context()
	if c.Param("gameID") == "" && c.Query("practice") == "1" {
		free, err := data.Admin, error(nil)
		if !free {
			free, err = s.holdFreePlay(ctx)
		}
		if err != nil {
			c.String(http.StatusInternalServerError, "could not load the page")
			return
		}
		if free {
			s.serveHoldBoard(c, "")
			return
		}
	}
	view, dbID, err := s.loadHold(c)
	if errors.Is(err, errScrambleNotFound) {
		if c.Param("gameID") == "" {
			c.Redirect(http.StatusSeeOther, "/games")
			return
		}
		c.String(http.StatusNotFound, "game not found")
		return
	}
	if err != nil {
		c.String(http.StatusInternalServerError, "could not load the page")
		return
	}
	runs, best, err := s.loadHoldBest(ctx, dbID, data.User.DiscordUserID)
	if err != nil {
		c.String(http.StatusInternalServerError, "could not load the page")
		return
	}
	if view.Open && c.Query("play") == "1" {
		s.serveHoldBoard(c, fmt.Sprintf(` data-action="/games/hold-the-line/%s" data-seed="%d" data-best="%d"`, view.ID, view.seed, best.Milliseconds()))
		return
	}
	view.Runs = runs
	if runs > 0 {
		view.Best = tiltClock(best)
	}
	if !view.Open && !view.Upcoming && !view.ResultsWait {
		players, err := loadHoldPlayers(ctx, s.pool, dbID)
		if err != nil {
			c.String(http.StatusInternalServerError, "could not load the page")
			return
		}
		view.Results = holdResults(players)
	}
	data.Hold = view
	renderSite(c, "hold_the_line.html", data)
}

func holdResults(players []holdPlayer) []holdResult {
	places, points := holdPoints(players)
	out := make([]holdResult, 0, len(players))
	for _, p := range players {
		out = append(out, holdResult{Place: places[p.ID], ID: p.ID, Name: p.Name, Tribe: p.Tribe, Runs: p.Runs,
			Time: tiltClock(p.Best), TimeMS: p.Best.Milliseconds(), Points: points[p.ID],
			PlacePoints: tiltPlacePoints(places[p.ID]), LongPoints: holdLongPoints(p)})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].TimeMS > out[j].TimeMS })
	return out
}

// holdBuild is a hash of the game's script and stylesheet: their URLs carry it, so a deploy is never served a stale
// copy from a cache, and the page shows it in its ?debug=1 readout.
var holdBuild = func() string {
	h := sha256.New()
	for _, name := range []string{"hold-the-line.js", "hold-the-line.css"} {
		data, err := siteFiles.ReadFile("site/assets/" + name)
		if err != nil {
			panic(err) // embedded at build time: can't happen
		}
		h.Write(data)
	}
	return hex.EncodeToString(h.Sum(nil))[:10]
}()

var holdAssetVersion = regexp.MustCompile(`(/assets/hold-the-line\.(?:js|css))\?v=\w+`)

// serveHoldBoard sends the standalone game page; attrs (data-action etc.) go on <body> for the script.
func (s *Server) serveHoldBoard(c *gin.Context, attrs string) {
	page, err := siteFiles.ReadFile("site/assets/hold-the-line.html")
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	html := holdAssetVersion.ReplaceAllString(string(page), "${1}?v="+holdBuild)
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(strings.Replace(html, "<body>", "<body"+attrs+` data-build="`+holdBuild+`">`, 1)))
}

// holdProgress records a real run: "start" at the ball's release begins a new run, "heartbeat" keeps the latest
// run alive (it fails once the run has gone holdGrace without one) and "end" (cause ball or fell) finishes it.
func (s *Server) holdProgress(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	view, dbID, err := s.loadHold(c)
	if errors.Is(err, errScrambleNotFound) {
		c.Status(http.StatusNotFound)
		return
	}
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	if !data.Allowed || !view.Open {
		c.JSON(http.StatusConflict, errorResponse{Error: "this game is closed"})
		return
	}
	var req struct {
		Event string `json:"event"`
		Cause string `json:"cause"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || (req.Event != "start" && req.Event != "heartbeat" && req.Event != "end") ||
		(req.Event == "end" && req.Cause != "ball" && req.Cause != "fell") {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "bad progress"})
		return
	}
	ctx, now := c.Request.Context(), s.now()
	if req.Event == "start" {
		tag, err := s.pool.Exec(ctx, `INSERT INTO hold_runs (game_id, participant_id, started_at, heartbeat_at)
			SELECT $1, p.id, $4, $4 FROM participants p JOIN instances i ON i.id = p.instance_id WHERE i.public_id = $2 AND p.discord_user_id = $3`,
			dbID, s.public.InstanceID, data.User.DiscordUserID, now)
		if err != nil {
			c.Status(http.StatusInternalServerError)
			return
		}
		if tag.RowsAffected() == 0 {
			c.JSON(http.StatusConflict, errorResponse{Error: "not a player in this game"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"event": "start"})
		return
	}
	// Only the player's latest run, while it's going: a heartbeat after the grace period is too late (the run
	// ended there); a late end still counts only up to the cap.
	set, args := `heartbeat_at = $4 WHERE r.heartbeat_at + $5::interval >= $4 AND`, []any{dbID, s.public.InstanceID, data.User.DiscordUserID, now, holdGrace}
	if req.Event == "end" {
		set, args = `ended_at = $4, cause = $6 WHERE`, append(args, req.Cause)
	}
	var ms int64
	err = s.pool.QueryRow(ctx, `UPDATE hold_runs r SET `+set+` r.ended_at IS NULL AND r.id = (
			SELECT r2.id FROM hold_runs r2 JOIN participants p ON p.id = r2.participant_id JOIN instances i ON i.id = p.instance_id
			WHERE r2.game_id = $1 AND i.public_id = $2 AND p.discord_user_id = $3 ORDER BY r2.id DESC LIMIT 1)
		RETURNING (EXTRACT(EPOCH FROM LEAST(COALESCE(r.ended_at, 'infinity'::timestamptz), r.heartbeat_at + $5::interval) - r.started_at) * 1000)::bigint`,
		args...).Scan(&ms)
	if errors.Is(err, pgx.ErrNoRows) {
		c.JSON(http.StatusConflict, errorResponse{Error: "no run in progress"})
		return
	}
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	resp := gin.H{"event": req.Event}
	if req.Event == "end" {
		d := time.Duration(ms) * time.Millisecond
		resp["time_ms"], resp["time"] = d.Milliseconds(), tiltClock(d)
	}
	c.JSON(http.StatusOK, resp)
}

// holdFreePlay says whether any Hold the Line game has closed.
func (s *Server) holdFreePlay(ctx context.Context) (bool, error) {
	var free bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM hold_games g JOIN instances i ON i.id = g.instance_id
		WHERE i.public_id = $1 AND g.cutoff_at <= $2)`, s.public.InstanceID, s.now()).Scan(&free)
	return free, err
}

// addHoldGames lists an instance's Hold the Line games on /games.
func (s *Server) addHoldGames(ctx context.Context, data *sitePageData, instanceID string) error {
	data.HoldFreePlay = data.Admin
	rows, err := s.pool.Query(ctx, `SELECT g.public_id::text, g.episode_number, g.opens_at, g.cutoff_at, g.resolved_at IS NOT NULL
		FROM hold_games g JOIN instances i ON i.id = g.instance_id WHERE i.public_id::text = $1 ORDER BY g.opens_at`, instanceID)
	if err != nil {
		return err
	}
	defer rows.Close()
	now := s.now()
	for rows.Next() {
		var id string
		var episode int32
		var opens, cutoff time.Time
		var resolved bool
		if err := rows.Scan(&id, &episode, &opens, &cutoff, &resolved); err != nil {
			return err
		}
		data.addGame(&episode, gameEntry{Kind: "Hold the Line", Name: "Hold the Line", URL: "/games/hold-the-line/" + id, Badge: "Scored", Status: gameStatus(now, opens, cutoff, resolved)})
		data.HoldFreePlay = data.HoldFreePlay || !now.Before(cutoff)
	}
	return rows.Err()
}

// holdProfileGames is a player's scored Hold the Line results.
func (s *Server) holdProfileGames(ctx context.Context, participantID string) ([]profileGame, error) {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT g.id, g.public_id::text, g.episode_number FROM hold_games g JOIN hold_runs r ON r.game_id = g.id
		JOIN participants p ON p.id = r.participant_id WHERE p.public_id = $1 AND g.resolved_at IS NOT NULL`, participantID)
	if err != nil {
		return nil, err
	}
	type ref struct {
		dbID    int64
		id      string
		episode int32
	}
	refs, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (ref, error) {
		var r ref
		return r, row.Scan(&r.dbID, &r.id, &r.episode)
	})
	if err != nil {
		return nil, err
	}
	var games []profileGame
	for _, r := range refs {
		players, err := loadHoldPlayers(ctx, s.pool, r.dbID)
		if err != nil {
			return nil, err
		}
		_, points := holdPoints(players)
		for _, p := range players {
			if p.ID != participantID {
				continue
			}
			games = append(games, profileGame{Episode: r.episode, Kind: "Hold the Line", URL: "/games/hold-the-line/" + r.id,
				Result: fmt.Sprintf("%s · %d %s · %+d pts", tiltClock(p.Best), p.Runs, map[bool]string{true: "run", false: "runs"}[p.Runs == 1], points[p.ID])})
		}
	}
	return games, nil
}
