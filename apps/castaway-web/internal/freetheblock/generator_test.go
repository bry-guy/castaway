package freetheblock

import (
	"fmt"
	"testing"
	"time"
)

func TestGenerateDifficulties(t *testing.T) {
	tiers := []struct {
		diff   string
		minOpt int
		maxOpt int
		seeds  int
	}{
		{DifficultyEasy, 6, 13, 25},
		{DifficultyMedium, 16, 28, 25},
		{DifficultyHard, 32, 95, 15},
	}

	for _, tc := range tiers {
		t.Run(tc.diff, func(t *testing.T) {
			seen := make(map[string]bool)
			start := time.Now()
			for i := 1; i <= tc.seeds; i++ {
				seed := fmt.Sprintf("seed-%d", i)
				p, err := Generate(tc.diff, seed)
				if err != nil {
					t.Fatalf("Generate(%s, %s): %v", tc.diff, seed, err)
				}
				if p.Difficulty != tc.diff || p.Seed != seed {
					t.Fatalf("metadata mismatch: %+v", p)
				}
				if p.Optimum < tc.minOpt || p.Optimum > tc.maxOpt {
					t.Fatalf("%s seed %s optimum=%d outside [%d,%d]", tc.diff, seed, p.Optimum, tc.minOpt, tc.maxOpt)
				}
				opt, err := SolvePuzzle(p.Pieces)
				if err != nil {
					t.Fatalf("%s seed %s SolvePuzzle: %v", tc.diff, seed, err)
				}
				if opt != p.Optimum {
					t.Fatalf("%s seed %s reported optimum %d != actual %d", tc.diff, seed, p.Optimum, opt)
				}
				// Determinism check on first seed.
				if i == 1 {
					p2, err := Generate(tc.diff, seed)
					if err != nil || p2.Optimum != p.Optimum || len(p2.Pieces) != len(p.Pieces) {
						t.Fatalf("non-deterministic generate: %+v vs %+v (err=%v)", p, p2, err)
					}
				}
				seen[fmt.Sprint(p.Pieces)] = true
			}
			elapsed := time.Since(start)
			t.Logf("%s: %d seeds generated (%d distinct) in %v (avg %v)", tc.diff, tc.seeds, len(seen), elapsed, elapsed/time.Duration(tc.seeds))
			if len(seen) < tc.seeds/2 {
				t.Fatalf("expected diverse boards for %s, got only %d distinct out of %d", tc.diff, len(seen), tc.seeds)
			}
		})
	}
}
