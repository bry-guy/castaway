package httpapi

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

const (
	freeKindFreeTheBlock = "free_the_block"
	freeKindFireMaking   = "fire_making"
	freeKindHoldTheLine  = "hold_the_line"
	freeKindStackEmUp    = "stack_em_up"
	freeKindTiltTable    = "tilt_table"
	freeKindInsideTrack  = "inside_track"
	freeKindCastawordle  = "castawordle"
	freeKindScramble     = "scramble"
)

var validFreePlayKinds = map[string]bool{
	freeKindFreeTheBlock: true,
	freeKindFireMaking:   true,
	freeKindHoldTheLine:  true,
	freeKindStackEmUp:    true,
	freeKindTiltTable:    true,
	freeKindInsideTrack:  true,
	freeKindCastawordle:  true,
	freeKindScramble:     true,
}

type freePlayCard struct {
	Kind        string
	Name        string
	Badge       string
	URL         string
	Hint        string
	Locked      bool
	LockURL     string
	LockEpisode int32
	Best        string
	Plays       int
}

type freePlayStats struct {
	Best  string
	Plays int
}

// freePlayLock reports whether the user must complete an open in-season game of kind before accessing Free Play.
// Signed-in non-members and instance admins are never locked.
// Single-run games unlock as soon as the player finishes their season run (even before cutoff);
// Hold the Line allows unlimited scored runs until cutoff, so it stays locked until the open game closes.
func (s *Server) freePlayLock(ctx context.Context, data sitePageData, kind string) (string, int32, error) {
	if !data.Allowed || data.Admin || data.User == nil {
		return "", 0, nil
	}
	now := s.now()
	var (
		gameID  string
		episode int32
		err     error
		prefix  string
	)
	switch kind {
	case freeKindFreeTheBlock:
		prefix = "/games/free-the-block/"
		err = s.pool.QueryRow(ctx, `SELECT g.public_id::text, g.episode_number
			FROM free_the_block_games g
			JOIN instances i ON i.id = g.instance_id
			WHERE i.public_id = $1 AND g.opens_at <= $2 AND g.cutoff_at > $2
			  AND NOT EXISTS (
				SELECT 1 FROM free_the_block_plays fp
				JOIN participants p ON p.id = fp.participant_id
				WHERE fp.game_id = g.id AND p.discord_user_id = $3 AND fp.finished_at IS NOT NULL
			  )
			ORDER BY g.opens_at DESC LIMIT 1`, s.public.InstanceID, now, data.User.DiscordUserID).Scan(&gameID, &episode)
	case freeKindFireMaking:
		prefix = "/games/fire-making/"
		err = s.pool.QueryRow(ctx, `SELECT g.public_id::text, g.episode_number
			FROM fire_games g
			JOIN instances i ON i.id = g.instance_id
			WHERE i.public_id = $1 AND g.opens_at <= $2 AND g.cutoff_at > $2
			  AND NOT EXISTS (
				SELECT 1 FROM fire_plays fp
				JOIN participants p ON p.id = fp.participant_id
				WHERE fp.game_id = g.id AND p.discord_user_id = $3 AND fp.finished_at IS NOT NULL
			  )
			ORDER BY g.opens_at DESC LIMIT 1`, s.public.InstanceID, now, data.User.DiscordUserID).Scan(&gameID, &episode)
	case freeKindTiltTable:
		prefix = "/games/tilt-table/"
		err = s.pool.QueryRow(ctx, `SELECT g.public_id::text, g.episode_number
			FROM tilt_games g
			JOIN instances i ON i.id = g.instance_id
			WHERE i.public_id = $1 AND g.opens_at <= $2 AND g.cutoff_at > $2
			  AND NOT EXISTS (
				SELECT 1 FROM tilt_plays tp
				JOIN participants p ON p.id = tp.participant_id
				WHERE tp.game_id = g.id AND p.discord_user_id = $3 AND tp.finished_at IS NOT NULL
			  )
			ORDER BY g.opens_at DESC LIMIT 1`, s.public.InstanceID, now, data.User.DiscordUserID).Scan(&gameID, &episode)
	case freeKindStackEmUp:
		prefix = "/games/stack-em-up/"
		err = s.pool.QueryRow(ctx, `SELECT g.public_id::text, g.episode_number
			FROM stack_games g
			JOIN instances i ON i.id = g.instance_id
			WHERE i.public_id = $1 AND g.opens_at <= $2 AND g.cutoff_at > $2
			  AND NOT EXISTS (
				SELECT 1 FROM stack_plays sp
				JOIN participants p ON p.id = sp.participant_id
				WHERE sp.game_id = g.id AND p.discord_user_id = $3 AND sp.finished_at IS NOT NULL
			  )
			ORDER BY g.opens_at DESC LIMIT 1`, s.public.InstanceID, now, data.User.DiscordUserID).Scan(&gameID, &episode)
	case freeKindInsideTrack:
		prefix = "/games/inside-track/"
		err = s.pool.QueryRow(ctx, `SELECT g.public_id::text, g.episode_number
			FROM track_games g
			JOIN instances i ON i.id = g.instance_id
			WHERE i.public_id = $1 AND g.opens_at <= $2 AND g.cutoff_at > $2
			  AND NOT EXISTS (
				SELECT 1 FROM track_plays tp
				JOIN participants p ON p.id = tp.participant_id
				WHERE tp.game_id = g.id AND p.discord_user_id = $3 AND tp.finished_at IS NOT NULL
			  )
			ORDER BY g.opens_at DESC LIMIT 1`, s.public.InstanceID, now, data.User.DiscordUserID).Scan(&gameID, &episode)
	case freeKindHoldTheLine:
		prefix = "/games/hold-the-line/"
		err = s.pool.QueryRow(ctx, `SELECT g.public_id::text, g.episode_number
			FROM hold_games g
			JOIN instances i ON i.id = g.instance_id
			WHERE i.public_id = $1 AND g.opens_at <= $2 AND g.cutoff_at > $2
			ORDER BY g.opens_at DESC LIMIT 1`, s.public.InstanceID, now).Scan(&gameID, &episode)
	case freeKindCastawordle:
		prefix = "/games/castawordle/"
		err = s.pool.QueryRow(ctx, `SELECT g.public_id::text, g.episode_number
			FROM castawordle_games g
			JOIN instances i ON i.id = g.instance_id
			LEFT JOIN castawordle_private_games pg ON pg.game_id = g.id
			LEFT JOIN participants privp ON privp.id = pg.participant_id
			WHERE i.public_id = $1 AND g.episode_number IS NOT NULL AND g.opens_at <= $2 AND g.cutoff_at > $2
			  AND (pg.game_id IS NULL OR privp.discord_user_id = $3)
			  AND NOT EXISTS (
				SELECT 1 FROM castawordle_plays cp
				JOIN participants p ON p.id = cp.participant_id
				WHERE cp.game_id = g.id AND p.discord_user_id = $3 AND cp.status IN ('solved', 'failed')
			  )
			ORDER BY g.opens_at DESC LIMIT 1`, s.public.InstanceID, now, data.User.DiscordUserID).Scan(&gameID, &episode)
	case freeKindScramble:
		prefix = "/games/scramble/"
		err = s.pool.QueryRow(ctx, `SELECT g.public_id::text, g.episode_number
			FROM scramble_games g
			JOIN instances i ON i.id = g.instance_id
			WHERE i.public_id = $1 AND g.episode_number IS NOT NULL AND g.opens_at <= $2 AND g.cutoff_at > $2
			  AND NOT EXISTS (
				SELECT 1 FROM scramble_plays sp
				JOIN participants p ON p.id = sp.participant_id
				WHERE sp.game_id = g.id AND p.discord_user_id = $3 AND sp.solved_at IS NOT NULL
			  )
			ORDER BY g.opens_at DESC LIMIT 1`, s.public.InstanceID, now, data.User.DiscordUserID).Scan(&gameID, &episode)
	default:
		return "", 0, nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0, nil
	}
	if err != nil {
		return "", 0, err
	}
	return prefix + gameID, episode, nil
}

// freePlayCatalog builds the 8-game Free Play showcase for /games, including per-user personal bests
// from free_play_runs and in-season lock pointers when the user has an unfinished open season game.
func (s *Server) freePlayCatalog(ctx context.Context, data sitePageData) ([]freePlayCard, error) {
	defs := []freePlayCard{
		{Kind: freeKindFreeTheBlock, Name: "Free the Block", Badge: "🧱", URL: "/games/free-the-block?practice=1", Hint: "Easy / Medium / Hard · random seed"},
		{Kind: freeKindFireMaking, Name: "Fire Making", Badge: "🔥", URL: "/games/fire-making?practice=1", Hint: "Phones only · random seed"},
		{Kind: freeKindHoldTheLine, Name: "Hold the Line", Badge: "🪢", URL: "/games/hold-the-line?practice=1", Hint: "Phones only · random wind"},
		{Kind: freeKindStackEmUp, Name: "Stack 'Em Up", Badge: "🪵", URL: "/games/stack-em-up?practice=1", Hint: "Phones only · random word"},
		{Kind: freeKindTiltTable, Name: "Tilt Table", Badge: "🌴", URL: "/games/tilt-table?practice=1", Hint: "Phones only · random board"},
		{Kind: freeKindInsideTrack, Name: "Inside Track", Badge: "🎯", URL: "/games/inside-track?practice=1", Hint: "Random track layout"},
		{Kind: freeKindCastawordle, Name: "Castawordle", Badge: "🟩", URL: "/games/castawordle?practice=1", Hint: "Random 5-letter word"},
		{Kind: freeKindScramble, Name: "Island Scramble", Badge: "🔤", URL: "/games/scramble?practice=1", Hint: "Random Survivor phrase"},
	}
	stats, err := s.loadFreePlayStatsByUser(ctx, data.User.DiscordUserID)
	if err != nil {
		return nil, err
	}
	for i := range defs {
		st := stats[defs[i].Kind]
		defs[i].Best, defs[i].Plays = st.Best, st.Plays
		lockURL, ep, err := s.freePlayLock(ctx, data, defs[i].Kind)
		if err != nil {
			return nil, err
		}
		if lockURL != "" {
			defs[i].Locked = true
			defs[i].LockURL = lockURL
			defs[i].LockEpisode = ep
		}
	}
	return defs, nil
}

func (s *Server) loadFreePlayStatsByUser(ctx context.Context, discordID string) (map[string]freePlayStats, error) {
	rows, err := s.pool.Query(ctx, `SELECT game_kind,
		COUNT(*),
		COUNT(*) FILTER (WHERE solved),
		MIN(score) FILTER (WHERE solved AND score IS NOT NULL),
		MAX(score) FILTER (WHERE score IS NOT NULL),
		MIN(duration_ms) FILTER (WHERE solved AND duration_ms IS NOT NULL),
		MAX(duration_ms) FILTER (WHERE duration_ms IS NOT NULL)
		FROM free_play_runs
		WHERE discord_user_id = $1
		GROUP BY game_kind`, discordID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]freePlayStats)
	for rows.Next() {
		var kind string
		var plays, solved int
		var minScore, maxScore, minDur, maxDur *int
		if err := rows.Scan(&kind, &plays, &solved, &minScore, &maxScore, &minDur, &maxDur); err != nil {
			return nil, err
		}
		out[kind] = freePlayStats{
			Plays: plays,
			Best:  formatFreePlayBest(kind, solved, minScore, maxScore, minDur, maxDur),
		}
	}
	return out, rows.Err()
}

func (s *Server) loadFreePlayBest(ctx context.Context, discordID, kind, difficulty string) (freePlayStats, error) {
	var plays, solved int
	var minScore, maxScore, minDur, maxDur *int
	err := s.pool.QueryRow(ctx, `SELECT
		COUNT(*),
		COUNT(*) FILTER (WHERE solved),
		MIN(score) FILTER (WHERE solved AND score IS NOT NULL),
		MAX(score) FILTER (WHERE score IS NOT NULL),
		MIN(duration_ms) FILTER (WHERE solved AND duration_ms IS NOT NULL),
		MAX(duration_ms) FILTER (WHERE duration_ms IS NOT NULL)
		FROM free_play_runs
		WHERE discord_user_id = $1 AND game_kind = $2 AND ($3 = '' OR difficulty = $3)`,
		discordID, kind, difficulty).Scan(&plays, &solved, &minScore, &maxScore, &minDur, &maxDur)
	if err != nil {
		return freePlayStats{}, err
	}
	return freePlayStats{
		Plays: plays,
		Best:  formatFreePlayBest(kind, solved, minScore, maxScore, minDur, maxDur),
	}, nil
}

func formatFreePlayBest(kind string, solved int, minScore, maxScore, minDur, maxDur *int) string {
	switch kind {
	case freeKindFreeTheBlock:
		if minScore != nil {
			return fmt.Sprintf("Best %d moves", *minScore)
		}
	case freeKindFireMaking, freeKindTiltTable, freeKindStackEmUp, freeKindScramble:
		if minDur != nil {
			return "Best " + tiltClock(time.Duration(*minDur)*time.Millisecond)
		}
	case freeKindHoldTheLine:
		if maxDur != nil {
			return "Best " + tiltClock(time.Duration(*maxDur)*time.Millisecond)
		}
	case freeKindInsideTrack:
		if maxScore != nil {
			return fmt.Sprintf("Best %d pts", *maxScore)
		}
	case freeKindCastawordle:
		if minScore != nil {
			return fmt.Sprintf("Best %d/6 · %d won", *minScore, solved)
		}
	}
	return ""
}

// recordFreePlayRun stores a completed unscored free-play run in free_play_runs.
// It never writes to any season, episode, or bonus-ledger table.
func (s *Server) recordFreePlayRun(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	var req struct {
		GameKind   string          `json:"game_kind"`
		Seed       string          `json:"seed"`
		Difficulty string          `json:"difficulty"`
		Solved     *bool           `json:"solved"`
		Score      *int            `json:"score"`
		DurationMS *int            `json:"duration_ms"`
		Details    json.RawMessage `json:"details"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid free-play run payload"})
		return
	}
	if !validFreePlayKinds[req.GameKind] {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "unknown game_kind"})
		return
	}
	req.Seed = strings.TrimSpace(req.Seed)
	if len(req.Seed) > 64 {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "seed too long"})
		return
	}
	switch req.Difficulty {
	case "", "easy", "medium", "hard":
	default:
		c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid difficulty"})
		return
	}
	if req.DurationMS != nil && (*req.DurationMS < 0 || *req.DurationMS > 24*60*60*1000) {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid duration_ms"})
		return
	}
	if req.Score != nil && (*req.Score < 0 || *req.Score > 100000) {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid score"})
		return
	}
	details := []byte("{}")
	if len(req.Details) > 0 {
		if len(req.Details) > 2048 || !json.Valid(req.Details) {
			c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid details"})
			return
		}
		details = req.Details
	}
	ctx := c.Request.Context()
	if lockURL, _, err := s.freePlayLock(ctx, data, req.GameKind); err != nil {
		c.Status(http.StatusInternalServerError)
		return
	} else if lockURL != "" {
		c.JSON(http.StatusConflict, errorResponse{Error: "finish your open season game first"})
		return
	}
	solved := true
	if req.Solved != nil {
		solved = *req.Solved
	}
	if _, err := s.pool.Exec(ctx, `INSERT INTO free_play_runs
		(discord_user_id, game_kind, seed, difficulty, solved, score, duration_ms, details, played_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
		data.User.DiscordUserID, req.GameKind, req.Seed, req.Difficulty, solved, req.Score, req.DurationMS, string(details), s.now()); err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	stats, err := s.loadFreePlayBest(ctx, data.User.DiscordUserID, req.GameKind, req.Difficulty)
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, gin.H{"saved": true, "best": stats.Best, "plays": stats.Plays})
}

// freePlayHMACKey derives a server-side signing key for stateless free-play word/phrase puzzle tokens.
func (s *Server) freePlayHMACKey() []byte {
	sum := sha256.Sum256([]byte("castaway-free-play-v1:" + s.public.DiscordClientSecret + ":" + s.public.InstanceID))
	return sum[:]
}

func (s *Server) signFreePlayToken(payload any) (string, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	mac := hmac.New(sha256.New, s.freePlayHMACKey())
	mac.Write(raw)
	sig := mac.Sum(nil)
	return base64.RawURLEncoding.EncodeToString(raw) + "." + base64.RawURLEncoding.EncodeToString(sig), nil
}

func (s *Server) verifyFreePlayToken(token string, dst any) error {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return errors.New("malformed token")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return err
	}
	gotSig, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return err
	}
	mac := hmac.New(sha256.New, s.freePlayHMACKey())
	mac.Write(raw)
	if !hmac.Equal(gotSig, mac.Sum(nil)) {
		return errors.New("invalid token signature")
	}
	return json.Unmarshal(raw, dst)
}

func randomSeedHex() string {
	var buf [4]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return fmt.Sprintf("%08x", uint32(time.Now().UnixNano()))
	}
	return fmt.Sprintf("%08x", binary.BigEndian.Uint32(buf[:]))
}

func randomUint64() uint64 {
	var buf [8]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return uint64(time.Now().UnixNano())
	}
	return binary.BigEndian.Uint64(buf[:])
}
