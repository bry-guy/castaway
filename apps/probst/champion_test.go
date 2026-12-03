package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// runChampionPicks runs `champion picks` against a fake API, returning its output and the GET path it asked for.
func runChampionPicks(t *testing.T, picks string, asJSON bool, args ...string) (string, string, error) {
	t.Helper()
	var path string
	fake := func(_ context.Context, method, p string, _, out any) error {
		if method != "GET" {
			t.Fatalf("unexpected %s %s", method, p)
		}
		path = p
		return json.Unmarshal([]byte(picks), out)
	}
	inst := "inst"
	cmd := newChampionCommand(fake, &inst, &asJSON)
	var buf bytes.Buffer
	cmd.SetOut(&buf)
	cmd.SetErr(&buf)
	cmd.SetArgs(append([]string{"picks"}, args...))
	err := cmd.Execute()
	return buf.String(), path, err
}

func TestChampionPicksTable(t *testing.T) {
	const picks = `{"at":"2030-11-02T00:15:00Z","picks":[
		{"participant_id":"p1","participant_name":"Alice","contestant_id":"c1","contestant_name":"Xena Warrior","picked_at":"2030-11-01T12:00:00Z"},
		{"participant_id":"p2","participant_name":"Bob","contestant_id":"c2","contestant_name":"Yuri Gagarin","picked_at":"2030-11-01T12:00:00Z"},
		{"participant_id":"p3","participant_name":"Cat","contestant_id":"c2","contestant_name":"Yuri Gagarin","picked_at":"2030-11-01T13:00:00Z"}]}`
	out, path, err := runChampionPicks(t, picks, false, "--at", "2030-11-01 20:15", "--contestant", "Yuri Gagarin")
	if err != nil {
		t.Fatal(err)
	}
	if path != "/instances/inst/champion-picks?at=2030-11-02T00%3A15%3A00Z&contestant=Yuri+Gagarin" {
		t.Errorf("path = %s", path)
	}
	want := "Champion picks at Fri Nov 01 8:15pm ET\nCASTAWAY      PLAYERS\nXena Warrior  Alice\nYuri Gagarin  Bob, Cat\n"
	if out != want {
		t.Errorf("output:\n%s\nwant:\n%s", out, want)
	}
}

func TestChampionPicksDefaultsAndErrors(t *testing.T) {
	out, path, err := runChampionPicks(t, `{"at":"2030-11-01T16:00:00Z","picks":[]}`, false)
	if err != nil || path != "/instances/inst/champion-picks" || out != "Champion picks at Fri Nov 01 12:00pm ET\nNo Champion picks held then.\n" {
		t.Errorf("default now: err %v, path %s, out %q", err, path, out)
	}
	if _, _, err := runChampionPicks(t, `{}`, false, "--at", "noon"); err == nil || !strings.Contains(err.Error(), "--at") {
		t.Errorf("bad --at: %v", err)
	}
	out, _, err = runChampionPicks(t, `{"at":"2030-11-01T16:00:00Z","picks":[]}`, true)
	if err != nil || out != `{"at":"2030-11-01T16:00:00Z","picks":[]}`+"\n" {
		t.Errorf("--json: err %v, out %q", err, out)
	}
}
