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

// Fire Making: shave magnesium, strike flint, fan the phone to grow the ember, and stack wood into a teepee
// until the flame burns through the rope (site/assets/fire-making.js). One timed run per player per game, with
// no pre-game practice. The page saves stage (1=shave, 2=flint, 3=blow, 4=build, 5=won) and fire-outs at start,
// on every phase transition or fire-out, and when the rope burns through; stage 5 finishes the run. The page also
// sends its running play time (elapsed_ms) with every save and a heartbeat, and a run is timed by that play time:
// a reload resumes the same run at the start of its saved stage with its fire-outs and clock, and time away from
// the page doesn't count. Saves without elapsed_ms (older pages) fall back to the wall clock from the first save.
// shortcut: the physics runs on the phone, so a determined player could post a fake run; fine for a friends'
// league, as with Tilt Table, Stack 'Em Up and Hold the Line.
// League points: every finisher +1, fastest +3, second fastest +2 (ties in tenths share the place, dense).

const (
	fireStageShave   = 1
	fireStageWon     = 5
	fireMaxOuts      = 10000 // only bounds a hostile request
	fireMinRun       = 10 * time.Second
	fireFirstSaveMax = time.Minute // a run's first save comes at Let's go, so its play time is near 0
)

// fireBuild hashes the game's script and stylesheet so a deploy never serves a stale asset from cache.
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

type firePlayer struct {
	ID, Name, Tribe string
	Best, Outs      int
	Finished        bool
	Time            time.Duration // finished runs only
}

// firePlaces ranks finishers by time in tenths (dense, as Tilt Table and Stack 'Em Up); unfinished runs have place 0.
func firePlaces(players []firePlayer) map[string]int {
	tilt := make([]tiltPlayer, len(players))
	for i, p := range players {
		tilt[i] = tiltPlayer{ID: p.ID, Finished: p.Finished, Time: p.Time}
	}
	return tiltPlaces(tilt)
}

// firePoints gives each player's league points: +1 for burning the rope plus place points (+3 fastest, +2 second).
func firePoints(players []firePlayer) (map[string]int, map[string]int) {
	places, points := firePlaces(players), map[string]int{}
	for _, p := range players {
		points[p.ID] = 0
		if p.Finished {
			points[p.ID] = 1 + tiltPlacePoints(places[p.ID])
		}
	}
	return places, points
}

func fireStageLabel(stage int) string {
	switch stage {
	case 1:
		return "Shavings"
	case 2:
		return "Flint"
	case 3:
		return "Blow"
	case 4:
		return "Build"
	case 5:
		return "Rope burned"
	default:
		return "Shavings"
	}
}

func loadFirePlayers(ctx context.Context, q scrambleQuerier, gameID int64) ([]firePlayer, error) {
	rows, err := q.Query(ctx, `SELECT p.public_id::text, p.name, COALESCE(t.name, ''), fp.best_stage, fp.outs,
			COALESCE(EXTRACT(EPOCH FROM fp.finished_at - fp.started_at) * 1000, -1)::bigint
		FROM fire_plays fp JOIN participants p ON p.id = fp.participant_id JOIN fire_games g ON g.id = fp.game_id
		LEFT JOIN LATERAL (SELECT pg.name FROM participant_group_membership_periods m JOIN participant_groups pg ON pg.id = m.participant_group_id
			WHERE m.participant_id = p.id AND pg.kind = 'tribe' AND m.starts_at <= g.cutoff_at AND (m.ends_at IS NULL OR m.ends_at > g.cutoff_at)
			ORDER BY m.starts_at DESC LIMIT 1) t ON true
		WHERE fp.game_id = $1 ORDER BY p.name`, gameID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (firePlayer, error) {
		var p firePlayer
		var ms int64
		if err := row.Scan(&p.ID, &p.Name, &p.Tribe, &p.Best, &p.Outs, &ms); err != nil {
			return p, err
		}
		p.Finished, p.Time = ms >= 0, time.Duration(ms)*time.Millisecond
		return p, nil
	})
}

// createFireGame creates (or, before anyone plays it, reschedules) an instance's Fire Making game for an episode.
func (s *Server) createFireGame(c *gin.Context) {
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
	err := s.pool.QueryRow(c.Request.Context(), `INSERT INTO fire_games (instance_id, episode_number, opens_at, cutoff_at)
		SELECT id, $2, $3, $4 FROM instances WHERE public_id = $1
		ON CONFLICT (instance_id, episode_number) DO UPDATE SET opens_at = EXCLUDED.opens_at, cutoff_at = EXCLUDED.cutoff_at
			WHERE fire_games.resolved_at IS NULL AND NOT EXISTS (SELECT 1 FROM fire_plays p WHERE p.game_id = fire_games.id)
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

// setFireGameCutoff moves an episode's Fire Making cutoff. Extending a resolved game into the future reopens it
// by clearing resolved_at and deleting its resolution activity (and cascaded award rows), unless manual
// corrections exist on that occurrence. Moving an open game's cutoff to now or earlier lets an admin close it early.
func (s *Server) setFireGameCutoff(c *gin.Context) {
	instanceID, ok := parseUUIDPath(c, "instanceID")
	if !ok || !s.requireInstanceAdminRequest(c, instanceID) {
		return
	}
	episode, ok := parseTrackEpisode(c)
	if !ok {
		return
	}
	var req struct {
		CutoffAt time.Time `json:"cutoff_at" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "cutoff_at is required"})
		return
	}
	ctx := c.Request.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not update game"})
		return
	}
	defer func() {
		if err := tx.Rollback(ctx); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			requestLogger.Error("rollback fire making cutoff update", "error", err)
		}
	}()
	var (
		id       int64
		instDBID int64
		game     tiltGame
		resolved bool
	)
	err = tx.QueryRow(ctx, `SELECT g.id, g.instance_id, g.public_id, g.episode_number, g.opens_at, g.cutoff_at, g.resolved_at IS NOT NULL
		FROM fire_games g JOIN instances i ON i.id = g.instance_id
		WHERE i.public_id = $1 AND g.episode_number = $2 FOR UPDATE OF g`, instanceID, episode).
		Scan(&id, &instDBID, &game.ID, &game.Episode, &game.OpensAt, &game.CutoffAt, &resolved)
	if errors.Is(err, pgx.ErrNoRows) {
		c.JSON(http.StatusNotFound, errorResponse{Error: "game not found"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not load game"})
		return
	}
	cutoff := req.CutoffAt.UTC()
	if !cutoff.After(game.OpensAt) {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "cutoff_at must be after opens_at"})
		return
	}
	if resolved {
		if !cutoff.After(s.now()) {
			c.JSON(http.StatusConflict, errorResponse{Error: "game is already resolved; give a future cutoff_at to reopen"})
			return
		}
		name := fmt.Sprintf("Fire Making: Episode %d", episode)
		var hasCorrections bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM instance_activities a
			JOIN activity_occurrences o ON o.activity_id = a.id
			JOIN bonus_point_ledger_entries e ON e.activity_occurrence_id = o.id
			WHERE a.instance_id = $1 AND a.activity_type = 'fire_making' AND a.name = $2 AND e.entry_kind <> 'award'
		)`, instDBID, name).Scan(&hasCorrections); err != nil {
			c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not check game corrections"})
			return
		}
		if hasCorrections {
			c.JSON(http.StatusConflict, errorResponse{Error: "game has manual score corrections and cannot be reopened"})
			return
		}
		if _, err := tx.Exec(ctx, `DELETE FROM instance_activities WHERE instance_id = $1 AND activity_type = 'fire_making' AND name = $2`, instDBID, name); err != nil {
			c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not clear prior game awards"})
			return
		}
		if _, err := tx.Exec(ctx, `UPDATE fire_games SET cutoff_at = $2, resolved_at = NULL WHERE id = $1`, id, cutoff); err != nil {
			c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not reopen game"})
			return
		}
		game.CutoffAt, game.Resolved = cutoff, false
	} else {
		if _, err := tx.Exec(ctx, `UPDATE fire_games SET cutoff_at = $2 WHERE id = $1`, id, cutoff); err != nil {
			c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not update cutoff"})
			return
		}
		game.CutoffAt, game.Resolved = cutoff, false
	}
	if err := tx.Commit(ctx); err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not save game"})
		return
	}
	c.JSON(http.StatusOK, game)
}

type firePlayRow struct {
	ParticipantID string     `json:"participant_id"`
	Name          string     `json:"name"`
	DiscordUserID string     `json:"discord_user_id"`
	Started       bool       `json:"started"`
	Finished      bool       `json:"finished"`
	BestStage     int        `json:"best_stage"`
	Outs          int        `json:"outs"`
	TimeMS        int64      `json:"time_ms"`
	StartedAt     *time.Time `json:"started_at,omitempty"`
	FinishedAt    *time.Time `json:"finished_at,omitempty"`
}

// listFirePlays is the admin view of an episode's Fire Making progress: every participant in the instance,
// including those who haven't started, finishers first by time. Unlike game-results it works while the game is open.
func (s *Server) listFirePlays(c *gin.Context) {
	instanceID, ok := parseUUIDPath(c, "instanceID")
	if !ok || !s.requireInstanceAdminRequest(c, instanceID) {
		return
	}
	episode, ok := parseTrackEpisode(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	var (
		id, instDBID int64
		game         tiltGame
	)
	err := s.pool.QueryRow(ctx, `SELECT g.id, g.instance_id, g.public_id, g.episode_number, g.opens_at, g.cutoff_at, g.resolved_at IS NOT NULL
		FROM fire_games g JOIN instances i ON i.id = g.instance_id WHERE i.public_id = $1 AND g.episode_number = $2`, instanceID, episode).
		Scan(&id, &instDBID, &game.ID, &game.Episode, &game.OpensAt, &game.CutoffAt, &game.Resolved)
	if errors.Is(err, pgx.ErrNoRows) {
		c.JSON(http.StatusNotFound, errorResponse{Error: "game not found"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not load game"})
		return
	}
	rows, err := s.pool.Query(ctx, `SELECT p.public_id::text, p.name, COALESCE(p.discord_user_id, ''), fp.started_at, fp.finished_at,
			COALESCE(fp.best_stage, 0), COALESCE(fp.outs, 0)
		FROM participants p LEFT JOIN fire_plays fp ON fp.participant_id = p.id AND fp.game_id = $2
		WHERE p.instance_id = $1
		ORDER BY fp.finished_at IS NULL, fp.finished_at - fp.started_at, fp.started_at IS NULL, fp.best_stage DESC NULLS LAST, p.name`, instDBID, id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not load plays"})
		return
	}
	plays, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (firePlayRow, error) {
		var r firePlayRow
		if err := row.Scan(&r.ParticipantID, &r.Name, &r.DiscordUserID, &r.StartedAt, &r.FinishedAt, &r.BestStage, &r.Outs); err != nil {
			return r, err
		}
		r.Started, r.Finished = r.StartedAt != nil, r.FinishedAt != nil
		if r.Finished && r.Started {
			r.TimeMS = r.FinishedAt.Sub(*r.StartedAt).Milliseconds()
		}
		return r, nil
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not load plays"})
		return
	}
	now := s.now()
	c.JSON(http.StatusOK, gin.H{"game_id": game.ID, "episode_number": game.Episode, "opens_at": game.OpensAt, "cutoff_at": game.CutoffAt,
		"open": !now.Before(game.OpensAt) && now.Before(game.CutoffAt), "resolved": game.Resolved, "plays": plays})
}

// setFirePlayTime is an admin correction of a finished run's time: it moves started_at so the run took time_ms,
// for example when a run's clock kept going while the game was closed. It's refused once the game resolves,
// because the awards were scored from the old time.
func (s *Server) setFirePlayTime(c *gin.Context) {
	instanceID, ok := parseUUIDPath(c, "instanceID")
	if !ok || !s.requireInstanceAdminRequest(c, instanceID) {
		return
	}
	episode, ok := parseTrackEpisode(c)
	if !ok {
		return
	}
	participantID, ok := parseUUIDPath(c, "participant")
	if !ok {
		return
	}
	var req struct {
		TimeMS int64 `json:"time_ms" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.TimeMS < fireMinRun.Milliseconds() {
		c.JSON(http.StatusBadRequest, errorResponse{Error: fmt.Sprintf("time_ms of at least %d is required", fireMinRun.Milliseconds())})
		return
	}
	var (
		resolved bool
		finished *time.Time
	)
	err := s.pool.QueryRow(c.Request.Context(), `SELECT g.resolved_at IS NOT NULL, fp.finished_at
		FROM fire_plays fp JOIN fire_games g ON g.id = fp.game_id JOIN instances i ON i.id = g.instance_id
		JOIN participants p ON p.id = fp.participant_id
		WHERE i.public_id = $1 AND g.episode_number = $2 AND p.public_id = $3`, instanceID, episode, participantID).Scan(&resolved, &finished)
	if errors.Is(err, pgx.ErrNoRows) {
		c.JSON(http.StatusNotFound, errorResponse{Error: "run not found"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not load run"})
		return
	}
	if resolved {
		c.JSON(http.StatusConflict, errorResponse{Error: "game is already resolved"})
		return
	}
	if finished == nil {
		c.JSON(http.StatusConflict, errorResponse{Error: "run hasn't finished"})
		return
	}
	_, err = s.pool.Exec(c.Request.Context(), `UPDATE fire_plays fp SET started_at = fp.finished_at - make_interval(secs => $4::double precision / 1000)
		FROM fire_games g, instances i, participants p
		WHERE g.id = fp.game_id AND i.id = g.instance_id AND p.id = fp.participant_id AND g.resolved_at IS NULL
			AND i.public_id = $1 AND g.episode_number = $2 AND p.public_id = $3`, instanceID, episode, participantID, req.TimeMS)
	if err != nil {
		c.JSON(http.StatusInternalServerError, errorResponse{Error: "could not save run"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"participant_id": participantID, "time_ms": req.TimeMS})
}

func (s *Server) resolveFireGameRequest(c *gin.Context) {
	gameID, ok := parseUUIDPath(c, "gameID")
	if !ok {
		return
	}
	var instanceID uuid.UUID
	err := s.pool.QueryRow(c.Request.Context(), `SELECT i.public_id FROM fire_games g JOIN instances i ON i.id = g.instance_id WHERE g.public_id = $1`, gameID).Scan(&instanceID)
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
	awards, err := s.resolveFireGame(c.Request.Context(), gameID)
	if err != nil {
		c.JSON(http.StatusConflict, errorResponse{Error: err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"awards": awards})
}

// resolveFireGame writes every player's points to the bonus ledger once; later calls return nil.
func (s *Server) resolveFireGame(ctx context.Context, gameID uuid.UUID) (map[string]int, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() {
		if err := tx.Rollback(ctx); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			requestLogger.Error("rollback fire making game", "error", err)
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
		FROM fire_games g JOIN instances i ON i.id = g.instance_id WHERE g.public_id = $1 FOR UPDATE OF g`, gameID).
		Scan(&id, &instance, &episode, &opens, &cutoff, &resolved); err != nil {
		return nil, err
	}
	if resolved {
		return nil, nil
	}
	if s.now().Before(cutoff) {
		return nil, errScrambleOpen
	}
	players, err := loadFirePlayers(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	places, awards := firePoints(players)
	if len(players) > 0 {
		q := s.queries.WithTx(tx)
		at := pgtype.Timestamptz{Time: cutoff, Valid: true}
		name := fmt.Sprintf("Fire Making: Episode %d", episode)
		activity, err := q.CreateInstanceActivity(ctx, db.CreateInstanceActivityParams{
			ActivityType: "fire_making", Name: name, Status: "completed", Metadata: []byte("{}"),
			StartsAt: pgtype.Timestamptz{Time: opens, Valid: true}, EndsAt: at, InstanceID: toPGUUID(instance),
		})
		if err != nil {
			return nil, err
		}
		occurrence, err := q.CreateActivityOccurrence(ctx, db.CreateActivityOccurrenceParams{
			OccurrenceType: "fire_making", Name: name, EffectiveAt: at, StartsAt: activity.StartsAt, EndsAt: at,
			Status: "resolved", Metadata: []byte("{}"), ActivityID: activity.ID,
		})
		if err != nil {
			return nil, err
		}
		for _, p := range players {
			if awards[p.ID] == 0 {
				continue
			}
			metadata, err := json.Marshal(map[string]any{"place": places[p.ID], "points": awards[p.ID], "finished": p.Finished,
				"time_ms": p.Time.Milliseconds(), "outs": p.Outs, "stage": p.Best})
			if err != nil {
				return nil, err
			}
			if _, err := q.CreateBonusPointLedgerEntry(ctx, db.CreateBonusPointLedgerEntryParams{
				EntryKind: "award", Points: int32(awards[p.ID]), Visibility: "public", Reason: name, EffectiveAt: at, // #nosec G115 -- points are 0–4
				AwardKey: pgtype.Text{String: "fire_making", Valid: true}, Metadata: metadata,
				InstanceID: toPGUUID(instance), ParticipantID: toPGUUID(uuid.MustParse(p.ID)), ActivityOccurrenceID: occurrence.ID,
			}); err != nil {
				return nil, err
			}
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE fire_games SET resolved_at = $2 WHERE id = $1`, id, s.now()); err != nil {
		return nil, err
	}
	return awards, tx.Commit(ctx)
}

func (s *Server) resolveDueFireGames(ctx context.Context) error {
	rows, err := s.pool.Query(ctx, `SELECT public_id FROM fire_games WHERE resolved_at IS NULL AND cutoff_at <= $1`, s.now())
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return err
	}
	for _, id := range ids {
		if _, err := s.resolveFireGame(ctx, id); err != nil {
			return err
		}
	}
	return nil
}

type fireView struct {
	ID          string
	Episode     int32
	Open        bool
	Upcoming    bool
	OpensAt     time.Time
	CutoffAt    time.Time
	Played      bool
	Finished    bool
	Time        string
	Best        int
	BestLabel   string
	Outs        int
	Results     []fireResult
	ResultsWait bool
}

type fireResult struct {
	Place       int
	ID, Name    string
	Tribe       string
	Finished    bool
	Time        string
	TimeMS      int64
	Best        int
	BestLabel   string
	Outs        int
	Points      int
	PlacePoints int
}

type firePlay struct {
	stage, best, outs int
	started           time.Time
	finished          *time.Time
	active            *int64 // play time so far (ms) as the page reported it; nil for runs timed by the wall clock
	exists            bool
}

// loadFire finds /games/fire-making/:gameID, or the scheduled game that's open now (else the latest one).
func (s *Server) loadFire(c *gin.Context) (*fireView, int64, error) {
	var view fireView
	var dbID int64
	var resolved bool
	query := `SELECT g.id, g.public_id::text, g.episode_number, g.opens_at, g.cutoff_at, g.resolved_at IS NOT NULL
		FROM fire_games g JOIN instances i ON i.id = g.instance_id WHERE i.public_id = $1 AND `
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
	err := s.pool.QueryRow(c.Request.Context(), query, args...).Scan(&dbID, &view.ID, &view.Episode, &view.OpensAt, &view.CutoffAt, &resolved)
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

// loadFirePlay reads the signed-in player's run; lock holds the row for the caller's transaction.
func (s *Server) loadFirePlay(ctx context.Context, q rowQuerier, dbID int64, discordID string, lock bool) (firePlay, error) {
	var p firePlay
	query := `SELECT fp.stage, fp.best_stage, fp.outs, fp.started_at, fp.finished_at, fp.active_ms FROM fire_plays fp
		JOIN participants p ON p.id = fp.participant_id JOIN instances i ON i.id = p.instance_id
		WHERE fp.game_id = $1 AND i.public_id = $2 AND p.discord_user_id = $3`
	if lock {
		query += ` FOR UPDATE OF fp`
	}
	err := q.QueryRow(ctx, query, dbID, s.public.InstanceID, discordID).Scan(&p.stage, &p.best, &p.outs, &p.started, &p.finished, &p.active)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, nil
	}
	p.exists = err == nil
	return p, err
}

// fireMakingPage: the scored board while the game is open and the player hasn't finished, otherwise their run or
// the results. Free play (?practice=1) is open immediately unless the user has an open, unfinished season game.
func (s *Server) fireMakingPage(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	if c.Param("gameID") == "" && c.Query("practice") == "1" {
		lockURL, _, err := s.freePlayLock(ctx, data, freeKindFireMaking)
		if err != nil {
			c.String(http.StatusInternalServerError, "could not load the page")
			return
		}
		if lockURL == "" {
			s.serveFireBoard(c, ` data-free-play="1"`)
			return
		}
	}
	if !data.Allowed {
		renderSite(c, "home.html", data)
		return
	}
	view, dbID, err := s.loadFire(c)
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
	play, err := s.loadFirePlay(ctx, s.pool, dbID, data.User.DiscordUserID, false)
	if err != nil {
		c.String(http.StatusInternalServerError, "could not load the page")
		return
	}
	if view.Open && play.finished == nil {
		attrs := fmt.Sprintf(` data-action="/games/fire-making/%s" data-episode="%d"`, view.ID, view.Episode)
		if play.exists {
			elapsed := s.now().Sub(play.started).Milliseconds()
			if play.active != nil {
				elapsed = *play.active
			}
			attrs += fmt.Sprintf(` data-resume="1" data-stage="%d" data-outs="%d" data-elapsed="%d"`,
				play.stage, play.outs, elapsed)
		}
		s.serveFireBoard(c, attrs)
		return
	}
	if play.exists {
		view.Played, view.Best, view.BestLabel, view.Outs = true, play.best, fireStageLabel(play.best), play.outs
		if play.finished != nil {
			view.Finished, view.Time = true, tiltClock(play.finished.Sub(play.started))
		}
	}
	if !view.Open && !view.Upcoming && !view.ResultsWait {
		players, err := loadFirePlayers(ctx, s.pool, dbID)
		if err != nil {
			c.String(http.StatusInternalServerError, "could not load the page")
			return
		}
		view.Results = fireResults(players)
	}
	data.Fire = view
	renderSite(c, "fire_making.html", data)
}

func fireResults(players []firePlayer) []fireResult {
	places, points := firePoints(players)
	out := make([]fireResult, 0, len(players))
	for _, p := range players {
		r := fireResult{Place: places[p.ID], ID: p.ID, Name: p.Name, Tribe: p.Tribe, Finished: p.Finished,
			Best: p.Best, BestLabel: fireStageLabel(p.Best), Outs: p.Outs, Points: points[p.ID], PlacePoints: tiltPlacePoints(places[p.ID])}
		if p.Finished {
			r.Time, r.TimeMS = tiltClock(p.Time), p.Time.Milliseconds()
		}
		out = append(out, r)
	}
	sort.SliceStable(out, func(i, j int) bool { // places first, unfinished last (furthest stage first)
		a, b := out[i], out[j]
		if (a.Place == 0) != (b.Place == 0) {
			return a.Place != 0
		}
		if a.Place != b.Place {
			return a.Place < b.Place
		}
		return a.Best > b.Best
	})
	return out
}

// serveFireBoard sends the standalone game page with cache-busting asset versions; attrs go on <body> for the script.
func (s *Server) serveFireBoard(c *gin.Context, attrs string) {
	page, err := siteFiles.ReadFile("site/assets/fire-making.html")
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	html := fireAssetVersion.ReplaceAllString(string(page), "${1}?v="+fireBuild)
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(strings.Replace(html, "<body>", `<body data-build="`+fireBuild+`"`+attrs+">", 1)))
}

// fireMakingProgress saves a run at start, on every stage change or fire-out, on a heartbeat, and when the rope
// burns through. Outs only go up; without a new fire-out, stage only advances. Stage 5 finishes the run, which
// then can't change.
func (s *Server) fireMakingProgress(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	view, dbID, err := s.loadFire(c)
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
		Stage     int    `json:"stage"`
		Outs      int    `json:"outs"`
		ElapsedMS *int64 `json:"elapsed_ms"` // the page's running play time; absent from older pages, which use the wall clock
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Stage < fireStageShave || req.Stage > fireStageWon || req.Outs < 0 || req.Outs > fireMaxOuts ||
		(req.ElapsedMS != nil && *req.ElapsedMS < 0) {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "bad progress"})
		return
	}
	ctx := c.Request.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	defer func() {
		if err := tx.Rollback(ctx); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			requestLogger.Error("rollback fire making progress", "error", err)
		}
	}()
	old, err := s.loadFirePlay(ctx, tx, dbID, data.User.DiscordUserID, true)
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	if old.finished != nil || req.Outs < old.outs || (req.Outs == old.outs && req.Stage < old.stage) {
		c.JSON(http.StatusConflict, errorResponse{Error: "already finished, or progress went backwards"})
		return
	}
	now := s.now()
	// Play time only goes up, and never past the wall clock since the run's first save.
	active := old.active
	if req.ElapsedMS != nil {
		a := min(*req.ElapsedMS, fireFirstSaveMax.Milliseconds())
		if old.exists {
			a = min(*req.ElapsedMS, now.Sub(old.started).Milliseconds())
			if old.active != nil {
				a = max(a, *old.active)
			}
		}
		active = &a
	}
	run := now.Sub(old.started)
	if active != nil {
		run = time.Duration(*active) * time.Millisecond
	}
	var finished any
	started := now
	if old.exists {
		started = old.started
	}
	if req.Stage == fireStageWon {
		if !old.exists || run < fireMinRun {
			c.JSON(http.StatusConflict, errorResponse{Error: "that run is too fast to count"})
			return
		}
		finished = now
		// Results time every run as finished_at - started_at, so a run timed by play time starts that long before.
		started = now.Add(-run)
	}
	tag, err := tx.Exec(ctx, `INSERT INTO fire_plays (game_id, participant_id, started_at, stage, best_stage, outs, finished_at, active_ms)
		SELECT $1, p.id, $4, $5, $5, $6, $7, $8 FROM participants p JOIN instances i ON i.id = p.instance_id WHERE i.public_id = $2 AND p.discord_user_id = $3
		ON CONFLICT (game_id, participant_id) DO UPDATE SET stage = EXCLUDED.stage, started_at = EXCLUDED.started_at,
			best_stage = GREATEST(fire_plays.best_stage, EXCLUDED.stage), outs = EXCLUDED.outs, finished_at = EXCLUDED.finished_at,
			active_ms = EXCLUDED.active_ms`,
		dbID, s.public.InstanceID, data.User.DiscordUserID, started, req.Stage, req.Outs, finished, active)
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	if tag.RowsAffected() == 0 {
		c.JSON(http.StatusConflict, errorResponse{Error: "not a player in this game"})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	resp := gin.H{"stage": req.Stage, "outs": req.Outs}
	if req.Stage == fireStageWon {
		resp["time_ms"], resp["time"] = run.Milliseconds(), tiltClock(run)
	}
	c.JSON(http.StatusOK, resp)
}

// addFireGames lists an instance's Fire Making games on /games.
func (s *Server) addFireGames(ctx context.Context, data *sitePageData, instanceID string) error {
	rows, err := s.pool.Query(ctx, `SELECT g.public_id::text, g.episode_number, g.opens_at, g.cutoff_at, g.resolved_at IS NOT NULL
		FROM fire_games g JOIN instances i ON i.id = g.instance_id WHERE i.public_id::text = $1 ORDER BY g.opens_at`, instanceID)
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
		data.addGame(&episode, gameEntry{Kind: "Fire Making", Name: "Fire Making", URL: "/games/fire-making/" + id, Badge: "Scored", Status: gameStatus(now, opens, cutoff, resolved)})
	}
	return rows.Err()
}

// fireProfileGames is a player's scored Fire Making results.
func (s *Server) fireProfileGames(ctx context.Context, participantID string) ([]profileGame, error) {
	rows, err := s.pool.Query(ctx, `SELECT g.id, g.public_id::text, g.episode_number FROM fire_games g JOIN fire_plays fp ON fp.game_id = g.id
		JOIN participants p ON p.id = fp.participant_id WHERE p.public_id = $1 AND g.resolved_at IS NOT NULL`, participantID)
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
		players, err := loadFirePlayers(ctx, s.pool, r.dbID)
		if err != nil {
			return nil, err
		}
		_, points := firePoints(players)
		for _, p := range players {
			if p.ID != participantID {
				continue
			}
			result := fmt.Sprintf("reached %s (%d/4)", fireStageLabel(p.Best), p.Best)
			if p.Finished {
				result = tiltClock(p.Time)
			}
			games = append(games, profileGame{Episode: r.episode, Kind: "Fire Making", URL: "/games/fire-making/" + r.id,
				Result: fmt.Sprintf("%s · %d %s · %+d pts", result, p.Outs, map[bool]string{true: "fire-out", false: "fire-outs"}[p.Outs == 1], points[p.ID])})
		}
	}
	return games, nil
}
