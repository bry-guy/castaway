package httpapi

import (
	"testing"

	"github.com/bry-guy/srvivor/apps/castaway-web/internal/castawordle"
)

func TestFreeCastawordleWordPoolValid(t *testing.T) {
	if len(filteredFreeCastawordleWords) < 150 {
		t.Fatalf("expected at least 150 valid 5-letter words, got %d", len(filteredFreeCastawordleWords))
	}
	seen := make(map[string]bool)
	for _, w := range filteredFreeCastawordleWords {
		if len(w) != 5 {
			t.Fatalf("word %q length != 5", w)
		}
		if !castawordle.ValidWord(w) {
			t.Fatalf("word %q not in SCOWL dictionary", w)
		}
		seen[w] = true
	}
	// Determinism and variety across seeds.
	picks := make(map[string]bool)
	for _, seed := range []string{"a1", "b2", "c3", "d4", "e5", "f6", "g7", "h8", "i9", "j0"} {
		w1 := freeCastawordleWord(seed)
		w2 := freeCastawordleWord(seed)
		if w1 != w2 {
			t.Fatalf("freeCastawordleWord not deterministic for %s: %s vs %s", seed, w1, w2)
		}
		picks[w1] = true
	}
	if len(picks) < 7 {
		t.Fatalf("expected varied words across seeds, got %d distinct", len(picks))
	}
}

func TestFreeScramblePhrasesValid(t *testing.T) {
	if len(freeScramblePhrases) < 30 {
		t.Fatalf("expected at least 30 phrases, got %d", len(freeScramblePhrases))
	}
	for _, raw := range freeScramblePhrases {
		norm, err := scramblePhrase(raw, 6)
		if err != nil {
			t.Fatalf("invalid phrase %q: %v", raw, err)
		}
		if norm != raw {
			t.Fatalf("phrase %q not normalized (got %q)", raw, norm)
		}
	}
	p1, t1 := freeScramblePuzzle("seed-42")
	p2, t2 := freeScramblePuzzle("seed-42")
	if p1 != p2 || t1 != t2 {
		t.Fatalf("freeScramblePuzzle not deterministic")
	}
	if !fromTray(t1, p1NoSpaces(p1)) {
		t.Fatalf("tray %q cannot spell phrase %q", t1, p1)
	}
}

func p1NoSpaces(s string) string {
	var out []byte
	for i := range s {
		if s[i] != ' ' {
			out = append(out, s[i])
		}
	}
	return string(out)
}

func TestFreePlayTokenSignAndVerify(t *testing.T) {
	s := New(nil, WithPublic(PublicConfig{DiscordClientSecret: "secret", InstanceID: "inst-1"}))
	in := freeCastawordleToken{User: "u1", Seed: "abc", Answer: "TORCH"}
	tok, err := s.signFreePlayToken(in)
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	var out freeCastawordleToken
	if err := s.verifyFreePlayToken(tok, &out); err != nil {
		t.Fatalf("verify: %v", err)
	}
	if out != in {
		t.Fatalf("mismatch: %+v vs %+v", out, in)
	}
	if err := s.verifyFreePlayToken(tok+"x", &out); err == nil {
		t.Fatal("expected tampered token to fail verification")
	}
}
