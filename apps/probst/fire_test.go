package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestFireCutoffDryRunAndApply(t *testing.T) {
	var calls []string
	var sentBody map[string]any
	call := func(_ context.Context, method, path string, body, out any) error {
		calls = append(calls, method+" "+path)
		if b, ok := body.(map[string]any); ok {
			sentBody = b
		}
		if out != nil {
			raw := `{"id":"game-13","episode_number":13,"opens_at":"2026-12-17T01:00:00Z","cutoff_at":"2026-12-31T00:59:00Z","resolved":false}`
			return json.Unmarshal([]byte(raw), out)
		}
		return nil
	}

	instance, yes := "inst-51", false
	cmd := newFireCommand(call, &instance, &yes)
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetArgs([]string{"cutoff", "--episode", "13", "--at", "2026-12-30 19:59"})
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 0 {
		t.Fatalf("dry run called API: %v", calls)
	}
	if !strings.Contains(out.String(), "Dry run") || !strings.Contains(out.String(), "2026-12-31T00:59:00Z") {
		t.Fatalf("unexpected dry run output: %s", out.String())
	}

	out.Reset()
	yes = true
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 1 || calls[0] != "PUT /instances/inst-51/fire-games/13/cutoff" {
		t.Fatalf("unexpected calls: %v", calls)
	}
	if sentBody["cutoff_at"] != "2026-12-31T00:59:00Z" {
		t.Fatalf("unexpected cutoff_at: %v", sentBody["cutoff_at"])
	}
	if !strings.Contains(out.String(), "game-13") || !strings.Contains(out.String(), "resolved=false") {
		t.Fatalf("unexpected apply output: %s", out.String())
	}
}

func TestFireCloseAppliesCutoffAndResolves(t *testing.T) {
	var calls []string
	var cutoffAt string
	call := func(_ context.Context, method, path string, body, out any) error {
		calls = append(calls, method+" "+path)
		if b, ok := body.(map[string]any); ok {
			if s, ok := b["cutoff_at"].(string); ok {
				cutoffAt = s
			}
		}
		switch path {
		case "/instances/inst-51/fire-games/13/cutoff":
			return json.Unmarshal([]byte(`{"id":"game-13","episode_number":13,"opens_at":"2026-12-17T01:00:00Z","cutoff_at":"2026-12-24T15:00:00Z","resolved":false}`), out)
		case "/fire-games/game-13/resolve":
			return json.Unmarshal([]byte(`{"awards":{"p1":4,"p2":3,"p3":0}}`), out)
		}
		return nil
	}

	instance, yes := "inst-51", true
	cmd := newFireCommand(call, &instance, &yes)
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetArgs([]string{"close", "--episode", "13"})
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"PUT /instances/inst-51/fire-games/13/cutoff",
		"POST /fire-games/game-13/resolve",
	}
	if strings.Join(calls, "|") != strings.Join(want, "|") {
		t.Fatalf("calls = %v, want %v", calls, want)
	}
	if _, err := time.Parse(time.RFC3339, cutoffAt); err != nil {
		t.Fatalf("cutoff_at not RFC3339: %q (%v)", cutoffAt, err)
	}
	if !strings.Contains(out.String(), "awarded 2 player(s)") {
		t.Fatalf("unexpected close output: %s", out.String())
	}
}

func TestFirePlaysListsUnfinished(t *testing.T) {
	var calls []string
	call := func(_ context.Context, method, path string, _, out any) error {
		calls = append(calls, method+" "+path)
		raw := `{"game_id":"game-13","cutoff_at":"2026-12-31T00:59:00Z","open":true,"resolved":false,"plays":[
			{"name":"Riley","discord_user_id":"1","started":true,"finished":true,"best_stage":5,"outs":2,"time_ms":83400},
			{"name":"Grant","discord_user_id":"2","started":true,"finished":false,"best_stage":3,"outs":1,"time_ms":0},
			{"name":"Kenny","discord_user_id":"3","started":false,"finished":false,"best_stage":0,"outs":0,"time_ms":0}]}`
		return json.Unmarshal([]byte(raw), out)
	}
	instance, yes := "inst-51", false
	cmd := newFireCommand(call, &instance, &yes)
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetArgs([]string{"plays", "--episode", "13"})
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 1 || calls[0] != "GET /instances/inst-51/fire-games/13/plays" {
		t.Fatalf("unexpected calls: %v", calls)
	}
	for _, want := range []string{"open until Wed Dec 30 7:59pm ET", "finished 1:23.4", "Blow (3/4)", "not started", "Unfinished (2): Grant, Kenny"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("output missing %q:\n%s", want, out.String())
		}
	}
}

func TestFireSetTime(t *testing.T) {
	var calls []string
	var sent map[string]any
	call := func(_ context.Context, method, path string, body, out any) error {
		calls = append(calls, method+" "+path)
		if b, ok := body.(map[string]any); ok {
			sent = b
		}
		if method == "GET" {
			raw := `{"game_id":"game-13","open":true,"plays":[
				{"participant_id":"p-adam","name":"Adam","started":true,"finished":true,"best_stage":5,"outs":4,"time_ms":275060500},
				{"participant_id":"p-grant","name":"Grant","started":true,"finished":false,"best_stage":4,"outs":2}]}`
			return json.Unmarshal([]byte(raw), out)
		}
		return nil
	}
	instance, yes := "inst-51", false
	cmd := newFireCommand(call, &instance, &yes)
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetArgs([]string{"set-time", "adam", "--episode", "13", "--time", "3:56.7"})
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 1 || !strings.Contains(out.String(), "from 4584:20.5 to 3:56.7") {
		t.Fatalf("dry run: calls %v, output %s", calls, out.String())
	}
	yes, calls = true, nil
	if err := cmd.Execute(); err != nil {
		t.Fatal(err)
	}
	if strings.Join(calls, "|") != "GET /instances/inst-51/fire-games/13/plays|PUT /instances/inst-51/fire-games/13/plays/p-adam/time" {
		t.Fatalf("calls = %v", calls)
	}
	if sent["time_ms"] != int64(236700) {
		t.Fatalf("time_ms = %v (%T), want 236700", sent["time_ms"], sent["time_ms"])
	}
	cmd.SetArgs([]string{"set-time", "Grant", "--episode", "13", "--time", "200"})
	if err := cmd.Execute(); err == nil || !strings.Contains(err.Error(), "hasn't finished") {
		t.Fatalf("unfinished run: err = %v", err)
	}
}

func TestFireClockRoundsBeforeSplitting(t *testing.T) {
	for ms, want := range map[int64]string{239960: "4:00.0", 98700: "1:38.7", 693800: "11:33.8", 59999: "1:00.0"} {
		if got := fireClock(ms); got != want {
			t.Errorf("fireClock(%d) = %s, want %s", ms, got, want)
		}
	}
	for in, want := range map[string]int64{"3:56.7": 236700, "113.7": 113700, "1:00": 60000} {
		if got, err := parseFireTime(in); err != nil || got != want {
			t.Errorf("parseFireTime(%q) = %d, %v; want %d", in, got, err, want)
		}
	}
	if _, err := parseFireTime("3:75"); err == nil {
		t.Error("parseFireTime(3:75) should fail")
	}
}
