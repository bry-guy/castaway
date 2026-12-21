package httpapi

import (
	"crypto/sha256"
	"encoding/binary"
	"net/http"
	"strings"

	"github.com/bry-guy/srvivor/apps/castaway-web/internal/castawordle"
	"github.com/gin-gonic/gin"
)

type freeCastawordleView struct {
	Seed  string
	Token string
	Best  string
}

type freeCastawordleToken struct {
	User   string `json:"u"`
	Seed   string `json:"s"`
	Answer string `json:"a"`
}

// Curated bank of recognizable 5-letter English and Survivor-themed words for Free Play Castawordle.
// Every entry is verified against castawordle.ValidWord in free_play_word_test.go; player guesses are
// validated against the full SCOWL dictionary.
var freeCastawordleWords = []string{
	"TORCH", "TRIBE", "FLAME", "BEACH", "OCEAN", "SHELL", "PALMS", "SHORE", "SANDY", "CORAL",
	"REEFS", "WAVES", "TIDES", "BOATS", "RAFTS", "OARSM", "CAMPY", "TENTS", "SLEEP", "STORM",
	"WINDS", "RAINS", "SUNNY", "SOLAR", "SHADE", "WOODS", "TREES", "VINES", "ROOTS", "LEAVES",
	"FIREY", "SPARK", "EMBER", "SMOKE", "ASHES", "BLAZE", "BURNS", "FLINT", "KNIFE", "BLADE",
	"ROPES", "KNOTS", "POLES", "STICKS", "MUDDY", "ROCKS", "STONE", "CLIFF", "CAVES", "TRAIL",
	"PATHS", "SWAMP", "RIVER", "CREEK", "WATER", "DRINK", "FRUIT", "MANGO", "BERRY", "SEEDS",
	"FISHY", "CRABS", "SHARK", "WHALE", "BIRDS", "SNAKE", "BUGGY", "BITES", "STING", "HUNGR",
	"FEAST", "RICEY", "BEANS", "MEALS", "PLATE", "SPOON", "BOWLS", "POTTS", "COOKS", "ROAST",
	"VOTES", "FINAL", "MERGE", "EXILE", "BUFFS", "IDOLS", "CLUES", "FAKES", "BLIND", "SIDES",
	"TRUST", "LYING", "TRUTH", "PLOTS", "PLANS", "RISKS", "MOVES", "PLAYS", "GAMES", "PRIZE",
	"AWARD", "BONUS", "POINT", "SCORE", "RANKS", "PLACE", "FIRST", "THIRD", "FIFTH", "SIXTH",
	"SEVEN", "EIGHT", "NIGHT", "DAWNS", "DUSKS", "STARS", "MOONS", "CLOUD", "SKIES", "LIGHT",
	"DARKS", "GLOWS", "SHINE", "GLEAM", "FLASH", "SPEED", "QUICK", "SWIFT", "AGILE", "BRAVE",
	"BOLDY", "SMART", "WITTY", "CRAFT", "SKILL", "FOCUS", "GRIND", "PUSHES", "PULLS", "CLIMB",
	"SWIMS", "DIVES", "JUMPS", "LEAPS", "RUNNS", "WALKS", "STAND", "HOLDS", "GRIPS", "CATCH",
	"THROW", "SLING", "AIMING", "SHOOT", "STRIKE", "SMASH", "CRACK", "BREAK", "SPLIT", "CHOPS",
	"CARVE", "BUILD", "STACK", "BLOCK", "TOWER", "SLIDE", "SHIFT", "TWIST", "TURNS", "PIVOT",
	"TILTS", "LEVEL", "STEAD", "SHAKE", "SWAYS", "FALLS", "DROPS", "SLIPS", "TRIPS", "SAVED",
	"SPARE", "GUARD", "SHIELD", "ARMOR", "CROWN", "ROYAL", "KINGS", "QUEEN", "LORDS", "CHIEF",
	"CHAMP", "TITAN", "GIANT", "BEAST", "TIGER", "EAGLE", "HAWKS", "RAVEN", "COBRA", "VIPER",
	"GECKO", "MONKY", "PANDA", "ZEBRA", "HORSE", "HOUND", "WOLFS", "BEARS", "DEERS", "DUCKS",
	"GOOSE", "HERON", "CRANE", "STORK", "FINCH", "ROBIN", "WRENS", "OWLET", "BATTY", "FROGS",
	"TOADS", "NEWTS", "SNAIL", "CLAMS", "SQUID", "TROUT", "PERCH", "BREAM", "CARPS", "BASSY",
	"APPLE", "GRAPE", "LEMON", "MELON", "PEACH", "PEARS", "PLUMS", "OLIVE", "ONION", "GARLI",
	"BREAD", "TOAST", "FLOUR", "SUGAR", "SPICE", "SALTY", "SWEET", "SOURS", "BITTR", "TASTE",
	"SMELL", "TOUCH", "SIGHT", "SOUND", "VOICE", "SPEAK", "WORDS", "TELLS", "TALKS", "CHATS",
	"LAUGH", "SMILE", "FROWN", "TEARS", "CRIES", "CHEER", "CLAPS", "SHOUT", "ROARS", "WHISP",
	"QUIET", "PEACE", "CALMS", "ANGRY", "FIERY", "PROUD", "LOYAL", "TRULY", "NOBLE", "HONOR",
	"GLORY", "PRIDE", "DREAM", "HOPES", "WISHY", "FAITH", "LUCKY", "CHARM", "MAGIC", "SPELL",
	"CURSE", "GHOST", "SKULL", "BONES", "GRAVE", "TOMBS", "RUINS", "TEMPL", "ALTAR", "TOTEM",
	"MASKS", "PAINT", "COLOR", "GREEN", "BLUES", "BLACK", "WHITE", "BROWN", "GOLDS", "SILVR",
	"AMBER", "IVORY", "CORAL", "OCHRE", "TEALS", "PLUMB", "BEIGE", "KHAKI", "DENIM", "LINEN",
	"CLOTH", "SHIRT", "PANTS", "BOOTS", "SHOES", "SOCKS", "HATS", "CAPES", "COATS", "BELTS",
	"RINGS", "BEADS", "PEARL", "JEWEL", "GEMS", "COINS", "CHEST", "VAULT", "LOCKS", "KEYED",
	"DOORS", "GATES", "WALLS", "FLOOR", "ROOFS", "BEAMS", "PLANK", "BOARD", "TABLE", "CHAIR",
	"BENCH", "STOOL", "COUCH", "BEDS", "SHEET", "QUILT", "PILLO", "LAMPS", "CLOCK", "WATCH",
	"TIMER", "BELLS", "GONG", "DRUMS", "FLUTE", "HARPS", "SONGS", "MUSIC", "DANCE", "PARTY",
	"STAGE", "ARENA", "FIELD", "COURT", "TRACK", "LANES", "RINGS", "GOALS", "FLAGS", "POSTS",
	"MARKS", "LINES", "CURVE", "ANGLE", "ROUND", "SQUAR", "CUBES", "CONES", "PRISM", "SPHER",
}

// filteredFreeCastawordleWords is built once at init so every target is guaranteed 5 letters and in SCOWL.
var filteredFreeCastawordleWords = func() []string {
	seen := make(map[string]bool)
	out := make([]string, 0, len(freeCastawordleWords))
	for _, w := range freeCastawordleWords {
		w = castawordle.Normalize(w)
		if len(w) != 5 || seen[w] || !castawordle.ValidWord(w) {
			continue
		}
		seen[w] = true
		out = append(out, w)
	}
	return out
}()

func freeCastawordleWord(seed string) string {
	sum := sha256.Sum256([]byte("castawordle-free:" + seed))
	idx := binary.BigEndian.Uint64(sum[:8]) % uint64(len(filteredFreeCastawordleWords))
	return filteredFreeCastawordleWords[idx]
}

// castawordleFreePage serves /games/castawordle?practice=1 (random seeded 5-letter Free Play Castawordle).
func (s *Server) castawordleFreePage(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	lockURL, _, err := s.freePlayLock(ctx, data, freeKindCastawordle)
	if err != nil {
		c.String(http.StatusInternalServerError, "could not load the page")
		return
	}
	if lockURL != "" {
		c.Redirect(http.StatusSeeOther, lockURL)
		return
	}
	seed := strings.TrimSpace(c.Query("seed"))
	if seed == "" || len(seed) > 64 {
		seed = randomSeedHex()
	}
	answer := freeCastawordleWord(seed)
	token, err := s.signFreePlayToken(freeCastawordleToken{
		User:   data.User.DiscordUserID,
		Seed:   seed,
		Answer: answer,
	})
	if err != nil {
		c.String(http.StatusInternalServerError, "could not start free play")
		return
	}
	stats, err := s.loadFreePlayBest(ctx, data.User.DiscordUserID, freeKindCastawordle, "")
	if err != nil {
		c.String(http.StatusInternalServerError, "could not load stats")
		return
	}
	data.FreeCastawordle = &freeCastawordleView{Seed: seed, Token: token, Best: stats.Best}
	renderSite(c, "castawordle_free.html", data)
}

// castawordleFreeGuess evaluates one guess against a stateless signed Free Play Castawordle token.
// On game end (solved or exhausted), records the result in free_play_runs only.
func (s *Server) castawordleFreeGuess(c *gin.Context) {
	data, ok := s.siteData(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	if lockURL, _, err := s.freePlayLock(ctx, data, freeKindCastawordle); err != nil {
		c.Status(http.StatusInternalServerError)
		return
	} else if lockURL != "" {
		c.JSON(http.StatusConflict, errorResponse{Error: "finish your open season Castawordle first"})
		return
	}
	var req struct {
		Token   string   `json:"token"`
		Guesses []string `json:"guesses"`
		Guess   string   `json:"guess"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid guess payload"})
		return
	}
	var tok freeCastawordleToken
	if err := s.verifyFreePlayToken(req.Token, &tok); err != nil || tok.User != data.User.DiscordUserID || len(tok.Answer) != 5 {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid puzzle token"})
		return
	}
	if len(req.Guesses) >= castawordle.GuessLimit {
		c.JSON(http.StatusConflict, errorResponse{Error: "this puzzle is already finished"})
		return
	}
	guess := castawordle.Normalize(req.Guess)
	if len(guess) != len(tok.Answer) {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "Enter 5 letters first."})
		return
	}
	if !castawordle.ValidWord(guess) {
		c.JSON(http.StatusBadRequest, errorResponse{Error: "Not in word list. Your torch stays lit."})
		return
	}

	all := make([]string, 0, len(req.Guesses)+1)
	for _, prev := range req.Guesses {
		p := castawordle.Normalize(prev)
		if len(p) != len(tok.Answer) || !castawordle.ValidWord(p) {
			c.JSON(http.StatusBadRequest, errorResponse{Error: "invalid previous guess"})
			return
		}
		if p == tok.Answer {
			c.JSON(http.StatusConflict, errorResponse{Error: "this puzzle is already solved"})
			return
		}
		all = append(all, p)
	}
	all = append(all, guess)

	type guessOut struct {
		Word     string   `json:"word"`
		Feedback []string `json:"feedback"`
	}
	outGuesses := make([]guessOut, len(all))
	for i, w := range all {
		outGuesses[i] = guessOut{Word: w, Feedback: castawordle.Feedback(tok.Answer, w)}
	}

	status := "in_progress"
	solved := false
	if guess == tok.Answer {
		status = "solved"
		solved = true
	} else if len(all) >= castawordle.GuessLimit {
		status = "exhausted"
	}

	resp := gin.H{
		"game": gin.H{
			"word_length": len(tok.Answer),
			"guess_limit": castawordle.GuessLimit,
		},
		"guesses": outGuesses,
		"status":  status,
		"seed":    tok.Seed,
	}
	if status != "in_progress" {
		resp["answer"] = tok.Answer
		guessesUsed := len(all)
		if _, err := s.pool.Exec(ctx, `INSERT INTO free_play_runs
			(discord_user_id, game_kind, seed, difficulty, solved, score, details, played_at)
			VALUES ($1, $2, $3, '', $4, $5, '{}'::jsonb, $6)`,
			data.User.DiscordUserID, freeKindCastawordle, tok.Seed, solved, guessesUsed, s.now()); err != nil {
			c.Status(http.StatusInternalServerError)
			return
		}
		if stats, err := s.loadFreePlayBest(ctx, data.User.DiscordUserID, freeKindCastawordle, ""); err == nil {
			resp["best"] = stats.Best
		}
	}
	c.JSON(http.StatusOK, resp)
}
