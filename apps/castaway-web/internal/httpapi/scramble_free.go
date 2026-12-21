package httpapi

import (
	"crypto/sha256"
	"encoding/binary"
	"math/rand/v2"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type freeScrambleView struct {
	Seed      string
	Token     string
	Words     [][][]int
	Tiles     []string
	StartedAt int64
	Best      string
}

type freeScrambleToken struct {
	User      string `json:"u"`
	Seed      string `json:"s"`
	Phrase    string `json:"p"`
	Tray      string `json:"t"`
	StartedAt int64  `json:"at"`
}

// Curated bank of iconic Survivor phrases for Free Play Island Scramble (all A-Z and spaces, <= 30 letters).
var freeScramblePhrases = []string{
	"THE TRIBE HAS SPOKEN",
	"OUTWIT OUTPLAY OUTLAST",
	"HIDDEN IMMUNITY IDOL",
	"COME ON IN GUYS",
	"GOT NOTHIN FOR YA",
	"DIG DEEP",
	"DROP YOUR BUFFS",
	"INDIVIDUAL IMMUNITY",
	"FIRE REPRESENTS YOUR LIFE",
	"SURVIVORS READY GO",
	"BLINDSIDE AT TRIBAL",
	"SHOT IN THE DARK",
	"LIVE TRIBAL COUNCIL",
	"SPLIT THE VOTE",
	"EXILE ISLAND",
	"REDEMPTION ISLAND",
	"EDGE OF EXTINCTION",
	"FINAL FOUR FIRE MAKING",
	"MERGE FEAST",
	"WORTH PLAYING FOR",
	"WANNA KNOW WHAT YOU PLAY FOR",
	"TIME TO VOTE",
	"READ THE VOTES",
	"LAST ONE STANDING",
	"IMMUNITY IS BACK UP FOR GRABS",
	"SAFE AT TRIBAL COUNCIL",
	"ALLIANCE CRUMBLES",
	"SOLE SURVIVOR",
	"JURY QUESTIONING",
	"REWARD CHALLENGE",
	"TRIBAL TORCH",
	"KEEP YOUR TORCH LIT",
	"FLINT AND MACHETE",
	"COCONUT HUSK",
	"BAMBOO SHELTER",
	"TREEMAIL CLUE",
	"AUCTION TIME",
	"TOUCHY SUBJECTS",
	"HEAD BACK TO CAMP",
	"BEWARE ADVANTAGE",
}

func freeScramblePuzzle(seed string) (phrase, tray string) {
	sum := sha256.Sum256([]byte("scramble-free:" + seed))
	s1 := binary.BigEndian.Uint64(sum[:8])
	s2 := binary.BigEndian.Uint64(sum[8:16])
	rng := rand.New(rand.NewPCG(s1, s2)) // #nosec G404 -- deterministic seeded phrase and tile shuffle

	phrase = freeScramblePhrases[rng.IntN(len(freeScramblePhrases))]
	letters := strings.ReplaceAll(phrase, " ", "")
	decoyCount := 3 + rng.IntN(4) // 3–6 decoys
	if len(letters)+decoyCount > scrambleMaxLetters+scrambleMaxDecoys {
		decoyCount = max(0, scrambleMaxLetters+scrambleMaxDecoys-len(letters))
	}
	tiles := make([]byte, 0, len(letters)+decoyCount)
	tiles = append(tiles, letters...)
	for range decoyCount {
		tiles = append(tiles, byte('A'+rng.IntN(26)))
	}
	rng.Shuffle(len(tiles), func(i, j int) { tiles[i], tiles[j] = tiles[j], tiles[i] })
	return phrase, string(tiles)
}

func (s *Server) serveScrambleFreePlay(c *gin.Context, data sitePageData) {
	seed := strings.TrimSpace(c.Query("seed"))
	if seed == "" || len(seed) > 64 {
		seed = randomSeedHex()
	}
	phrase, tray := freeScramblePuzzle(seed)
	started := s.now().UnixMilli()
	token, err := s.signFreePlayToken(freeScrambleToken{
		User:      data.User.DiscordUserID,
		Seed:      seed,
		Phrase:    phrase,
		Tray:      tray,
		StartedAt: started,
	})
	if err != nil {
		c.String(http.StatusInternalServerError, "could not start free play")
		return
	}
	stats, err := s.loadFreePlayBest(c.Request.Context(), data.User.DiscordUserID, freeKindScramble, "")
	if err != nil {
		c.String(http.StatusInternalServerError, "could not load stats")
		return
	}
	tiles := make([]string, len(tray))
	for i := range tray {
		tiles[i] = tray[i : i+1]
	}
	data.FreeScramble = &freeScrambleView{
		Seed:      seed,
		Token:     token,
		Words:     scrambleSlots(phrase),
		Tiles:     tiles,
		StartedAt: started,
		Best:      stats.Best,
	}
	renderSite(c, "scramble_free.html", data)
}

// scrambleFreeCheck verifies a Free Play Island Scramble guess against its signed token.
// On solve, records the completion in free_play_runs only.
func (s *Server) scrambleFreeCheck(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	if lockURL, _, err := s.freePlayLock(ctx, data, freeKindScramble); err != nil {
		c.Status(http.StatusInternalServerError)
		return
	} else if lockURL != "" {
		c.JSON(http.StatusConflict, errorResponse{Error: "finish your open season Island Scramble first"})
		return
	}
	var req struct {
		Token       string `json:"token"`
		Guess       string `json:"guess"`
		WrongChecks int    `json:"wrong_checks"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid check payload"})
		return
	}
	var tok freeScrambleToken
	if err := s.verifyFreePlayToken(req.Token, &tok); err != nil || tok.User != data.User.DiscordUserID || tok.Phrase == "" {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid puzzle token"})
		return
	}
	guess := strings.ToUpper(strings.TrimSpace(req.Guess))
	want := strings.ReplaceAll(tok.Phrase, " ", "")
	if len(guess) != len(want) || !fromTray(tok.Tray, guess) {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "guess must use your tiles to fill every slot"})
		return
	}
	if guess != want {
		wrong := max(0, req.WrongChecks) + 1
		c.JSON(http.StatusOK, gin.H{"solved": false, "wrong_checks": wrong})
		return
	}
	dur := max(time.Duration(0), s.now().Sub(time.UnixMilli(tok.StartedAt)))
	durMS := int(dur.Milliseconds())
	wrong := max(0, req.WrongChecks)
	if _, err := s.pool.Exec(ctx, `INSERT INTO free_play_runs
		(discord_user_id, game_kind, seed, difficulty, solved, score, duration_ms, details, played_at)
		VALUES ($1, $2, $3, '', true, $4, $5, '{}'::jsonb, $6)`,
		data.User.DiscordUserID, freeKindScramble, tok.Seed, wrong, durMS, s.now()); err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	best := ""
	if stats, err := s.loadFreePlayBest(ctx, data.User.DiscordUserID, freeKindScramble, ""); err == nil {
		best = stats.Best
	}
	c.JSON(http.StatusOK, gin.H{
		"solved":       true,
		"phrase":       tok.Phrase,
		"time":         tiltClock(dur),
		"wrong_checks": wrong,
		"best":         best,
	})
}
