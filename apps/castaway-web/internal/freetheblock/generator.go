package freetheblock

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"strings"
)

// Difficulty tiers for seeded Free Play boards, classified by exact optimal move count.
const (
	DifficultyEasy   = "easy"
	DifficultyMedium = "medium"
	DifficultyHard   = "hard"
)

// Piece describes one block on a Free the Block board: size (W×H) and top-left cell (X, Y).
// Piece 0 is always the 2×2 idol.
type Piece struct {
	W int `json:"w"`
	H int `json:"h"`
	X int `json:"x"`
	Y int `json:"y"`
}

// Puzzle is a generated, verified-solvable 4×5 Klotski board with its exact optimal move count.
type Puzzle struct {
	Seed       string  `json:"seed"`
	Difficulty string  `json:"difficulty"`
	Optimum    int     `json:"optimum"`
	Pieces     []Piece `json:"pieces"`
}

type pieceShape struct {
	code uint64 // 1 idol (2x2), 2 vertical (1x2), 3 horizontal (2x1), 4 soldier (1x1)
	w, h int
}

type diffSpec struct {
	minOpt, maxOpt int
	maxStates      int
	pools          [][]pieceShape
}

var (
	shIdol = pieceShape{1, 2, 2}
	shVert = pieceShape{2, 1, 2}
	shHorz = pieceShape{3, 2, 1}
	shSold = pieceShape{4, 1, 1}
)

func makePool(verts, horzs, soldiers int) []pieceShape {
	out := make([]pieceShape, 0, 1+verts+horzs+soldiers)
	out = append(out, shIdol)
	for range verts {
		out = append(out, shVert)
	}
	for range horzs {
		out = append(out, shHorz)
	}
	for range soldiers {
		out = append(out, shSold)
	}
	return out
}

var difficultySpecs = map[string]diffSpec{
	DifficultyEasy: {
		minOpt: 6, maxOpt: 13, maxStates: 4000,
		pools: [][]pieceShape{
			makePool(3, 1, 4), // 16 cells, 4 empty
			makePool(2, 2, 4), // 16 cells, 4 empty
			makePool(4, 0, 4), // 16 cells, 4 empty
			makePool(3, 1, 5), // 17 cells, 3 empty
		},
	},
	DifficultyMedium: {
		minOpt: 16, maxOpt: 28, maxStates: 9000,
		pools: [][]pieceShape{
			makePool(4, 0, 5), // 17 cells, 3 empty (same mix as scored)
			makePool(3, 1, 5), // 17 cells, 3 empty
			makePool(2, 2, 5), // 17 cells, 3 empty
			makePool(3, 2, 4), // 18 cells, 2 empty
			makePool(4, 1, 4), // 18 cells, 2 empty (classic Klotski)
		},
	},
	DifficultyHard: {
		minOpt: 32, maxOpt: 95, maxStates: 28000,
		pools: [][]pieceShape{
			makePool(4, 1, 4), // 18 cells, 2 empty (classic Huarong Dao)
			makePool(3, 2, 4), // 18 cells, 2 empty
			makePool(2, 3, 4), // 18 cells, 2 empty
			makePool(1, 4, 4), // 18 cells, 2 empty
		},
	},
}

// NormalizeDifficulty maps user input to easy, medium, or hard (defaulting to medium).
func NormalizeDifficulty(d string) string {
	switch strings.ToLower(strings.TrimSpace(d)) {
	case DifficultyEasy:
		return DifficultyEasy
	case DifficultyHard:
		return DifficultyHard
	default:
		return DifficultyMedium
	}
}

// hashSeed maps an arbitrary seed string (plus difficulty) into two 64-bit PCG seeds.
func hashSeed(diff, seed string) (uint64, uint64) {
	var h1 uint64 = 14695981039346656037
	var h2 uint64 = 0x9e3779b97f4a7c15
	for _, b := range []byte(diff + ":" + seed) {
		h1 ^= uint64(b)
		h1 *= 1099511628211
		h2 = (h2*6364136223846793005 + 1442695040888963407) ^ uint64(b)
	}
	return h1, h2
}

// Generate builds a deterministic, verified-solvable 4×5 Klotski puzzle for the given difficulty and seed.
func Generate(difficulty, seed string) (Puzzle, error) {
	diff := NormalizeDifficulty(difficulty)
	seed = strings.TrimSpace(seed)
	if seed == "" {
		seed = "1"
	}
	spec := difficultySpecs[diff]
	s1, s2 := hashSeed(diff, seed)
	rng := rand.New(rand.NewPCG(s1, s2)) // #nosec G404 -- deterministic seeded puzzle generation

	const maxAttempts = 80
	for attempt := 0; attempt < maxAttempts; attempt++ {
		pool := spec.pools[rng.IntN(len(spec.pools))]
		goalPos, ok := randomGoalLayout(pool, rng)
		if !ok {
			continue
		}
		candidates := exploreFromGoal(pool, goalPos, spec.minOpt, spec.maxStates, rng)
		if len(candidates) == 0 {
			continue
		}
		// Check up to 4 candidates from this component with exact forward BFS.
		checks := min(4, len(candidates))
		for i := 0; i < checks; i++ {
			cand := candidates[rng.IntN(len(candidates))]
			opt, ok := solveMinMoves(pool, cand)
			if !ok || opt < spec.minOpt || opt > spec.maxOpt {
				continue
			}
			pieces := make([]Piece, len(pool))
			for p, sh := range pool {
				pieces[p] = Piece{W: sh.w, H: sh.h, X: cand[p][0], Y: cand[p][1]}
			}
			return Puzzle{
				Seed:       seed,
				Difficulty: diff,
				Optimum:    opt,
				Pieces:     pieces,
			}, nil
		}
	}
	return Puzzle{}, fmt.Errorf("could not generate %s puzzle for seed %q", diff, seed)
}

// SolvePuzzle computes the exact minimum move count for an arbitrary valid Puzzle.
func SolvePuzzle(pieces []Piece) (int, error) {
	if len(pieces) == 0 || pieces[0].W != 2 || pieces[0].H != 2 {
		return 0, errors.New("piece 0 must be the 2x2 idol")
	}
	pool := make([]pieceShape, len(pieces))
	pos := make([][2]int, len(pieces))
	var used [Height][Width]bool
	for i, p := range pieces {
		var code uint64
		switch {
		case p.W == 2 && p.H == 2:
			code = 1
		case p.W == 1 && p.H == 2:
			code = 2
		case p.W == 2 && p.H == 1:
			code = 3
		case p.W == 1 && p.H == 1:
			code = 4
		default:
			return 0, fmt.Errorf("unsupported piece %d size %dx%d", i, p.W, p.H)
		}
		if p.X < 0 || p.Y < 0 || p.X+p.W > Width || p.Y+p.H > Height {
			return 0, fmt.Errorf("piece %d out of bounds", i)
		}
		for dy := 0; dy < p.H; dy++ {
			for dx := 0; dx < p.W; dx++ {
				if used[p.Y+dy][p.X+dx] {
					return 0, fmt.Errorf("piece %d overlaps", i)
				}
				used[p.Y+dy][p.X+dx] = true
			}
		}
		pool[i] = pieceShape{code: code, w: p.W, h: p.H}
		pos[i] = [2]int{p.X, p.Y}
	}
	opt, ok := solveMinMoves(pool, pos)
	if !ok {
		return 0, errors.New("no solution")
	}
	return opt, nil
}

// randomGoalLayout places the idol at goal [1,3] and randomly packs the remaining pieces into the other 16 cells.
func randomGoalLayout(pool []pieceShape, rng *rand.Rand) ([][2]int, bool) {
	pos := make([][2]int, len(pool))
	var g [Height][Width]bool
	pos[0] = goal
	for dy := 0; dy < 2; dy++ {
		for dx := 0; dx < 2; dx++ {
			g[goal[1]+dy][goal[0]+dx] = true
		}
	}
	var place func(idx int) bool
	place = func(idx int) bool {
		if idx == len(pool) {
			return true
		}
		sh := pool[idx]
		var spots [][2]int
		for y := 0; y <= Height-sh.h; y++ {
			for x := 0; x <= Width-sh.w; x++ {
				ok := true
				for dy := 0; dy < sh.h && ok; dy++ {
					for dx := 0; dx < sh.w; dx++ {
						if g[y+dy][x+dx] {
							ok = false
							break
						}
					}
				}
				if ok {
					spots = append(spots, [2]int{x, y})
				}
			}
		}
		rng.Shuffle(len(spots), func(i, j int) { spots[i], spots[j] = spots[j], spots[i] })
		for _, sp := range spots {
			for dy := 0; dy < sh.h; dy++ {
				for dx := 0; dx < sh.w; dx++ {
					g[sp[1]+dy][sp[0]+dx] = true
				}
			}
			pos[idx] = sp
			if place(idx + 1) {
				return true
			}
			for dy := 0; dy < sh.h; dy++ {
				for dx := 0; dx < sh.w; dx++ {
					g[sp[1]+dy][sp[0]+dx] = false
				}
			}
		}
		return false
	}
	if !place(1) {
		return nil, false
	}
	return pos, true
}

func dynOccupancy(pool []pieceShape, pos [][2]int) [Height][Width]int {
	var g [Height][Width]int
	for p, xy := range pos {
		sh := pool[p]
		for dy := 0; dy < sh.h; dy++ {
			for dx := 0; dx < sh.w; dx++ {
				g[xy[1]+dy][xy[0]+dx] = p + 1
			}
		}
	}
	return g
}

func dynFits(g *[Height][Width]int, sh pieceShape, p, x, y int) bool {
	if x < 0 || y < 0 || x+sh.w > Width || y+sh.h > Height {
		return false
	}
	for dy := 0; dy < sh.h; dy++ {
		for dx := 0; dx < sh.w; dx++ {
			if c := g[y+dy][x+dx]; c != 0 && c != p+1 {
				return false
			}
		}
	}
	return true
}

func dynKey(pool []pieceShape, pos [][2]int) uint64 {
	var codes [Height][Width]uint64
	for p, xy := range pos {
		sh := pool[p]
		for dy := 0; dy < sh.h; dy++ {
			for dx := 0; dx < sh.w; dx++ {
				codes[xy[1]+dy][xy[0]+dx] = sh.code
			}
		}
	}
	var k uint64
	for _, row := range codes {
		for _, c := range row {
			k = k*5 + c
		}
	}
	return k
}

var unitDirs = [4][2]int{{0, -1}, {0, 1}, {-1, 0}, {1, 0}}

func dynReach(g *[Height][Width]int, sh pieceShape, p int, start [2]int, out *[][2]int) {
	*out = (*out)[:0]
	var seen [Height][Width]bool
	seen[start[1]][start[0]] = true
	var q [Height * Width][2]int
	q[0] = start
	tail := 1
	for head := 0; head < tail; head++ {
		at := q[head]
		for _, d := range unitDirs {
			nx, ny := at[0]+d[0], at[1]+d[1]
			if nx < 0 || ny < 0 || nx >= Width || ny >= Height || seen[ny][nx] {
				continue
			}
			if !dynFits(g, sh, p, nx, ny) {
				continue
			}
			seen[ny][nx] = true
			pt := [2]int{nx, ny}
			q[tail] = pt
			tail++
			*out = append(*out, pt)
		}
	}
}

// exploreFromGoal runs a reverse BFS from a goal layout and collects candidate starting states
// at depth >= minDepth where the idol is away from the bottom exit (y <= 1).
func exploreFromGoal(pool []pieceShape, goalPos [][2]int, minDepth, maxStates int, rng *rand.Rand) [][][2]int {
	type node struct {
		pos   [][2]int
		depth int
	}
	seen := make(map[uint64]struct{}, min(maxStates, 4096))
	seen[dynKey(pool, goalPos)] = struct{}{}
	queue := make([]node, 1, min(maxStates, 4096))
	queue[0] = node{pos: goalPos, depth: 0}

	var candidates [][][2]int
	var ends [][2]int
	for head := 0; head < len(queue) && len(seen) < maxStates; head++ {
		cur := queue[head]
		if cur.depth >= minDepth && cur.pos[0][1] <= 1 {
			if len(candidates) < 64 {
				candidates = append(candidates, cur.pos)
			} else if j := rng.IntN(len(candidates) + 1); j < len(candidates) {
				candidates[j] = cur.pos
			}
		}
		g := dynOccupancy(pool, cur.pos)
		for p, sh := range pool {
			dynReach(&g, sh, p, cur.pos[p], &ends)
			for _, pt := range ends {
				next := make([][2]int, len(cur.pos))
				copy(next, cur.pos)
				next[p] = pt
				nk := dynKey(pool, next)
				if _, ok := seen[nk]; ok {
					continue
				}
				seen[nk] = struct{}{}
				d := cur.depth + 1
				if next[0] == goal {
					d = 0 // another goal state has distance 0
				}
				queue = append(queue, node{pos: next, depth: d})
				if len(seen) >= maxStates {
					break
				}
			}
			if len(seen) >= maxStates {
				break
			}
		}
	}
	return candidates
}

// solveMinMoves runs exact forward BFS to find the fewest moves to get the idol to goal [1,3].
func solveMinMoves(pool []pieceShape, startPos [][2]int) (int, bool) {
	if startPos[0] == goal {
		return 0, true
	}
	type node struct {
		pos   [][2]int
		depth int
	}
	seen := make(map[uint64]struct{}, 1024)
	seen[dynKey(pool, startPos)] = struct{}{}
	queue := []node{{pos: startPos, depth: 0}}
	var ends [][2]int
	for head := 0; head < len(queue); head++ {
		cur := queue[head]
		g := dynOccupancy(pool, cur.pos)
		for p, sh := range pool {
			dynReach(&g, sh, p, cur.pos[p], &ends)
			for _, pt := range ends {
				next := make([][2]int, len(cur.pos))
				copy(next, cur.pos)
				next[p] = pt
				if next[0] == goal {
					return cur.depth + 1, true
				}
				nk := dynKey(pool, next)
				if _, ok := seen[nk]; ok {
					continue
				}
				seen[nk] = struct{}{}
				queue = append(queue, node{pos: next, depth: cur.depth + 1})
			}
		}
	}
	return 0, false
}
