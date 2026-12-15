package discord

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/bry-guy/srvivor/apps/castaway-discord-bot/internal/castaway"
	"github.com/bwmarrin/discordgo"
)

// A reply to the merge post after the lock gets the API's reason, not the client's error wrapping.
func TestChampionReplyAfterLock(t *testing.T) {
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/discord/guilds/101/channels/301/champion-pick" {
			t.Errorf("unexpected API request %s", r.URL.Path)
		}
		w.WriteHeader(http.StatusConflict)
		if _, err := w.Write([]byte(`{"error":"Champion picks are closed"}`)); err != nil {
			t.Error(err)
		}
	}))
	defer api.Close()
	client, err := castaway.NewClient(api.URL, api.Client(), castaway.Options{BearerToken: "t"})
	if err != nil {
		t.Fatal(err)
	}
	session, err := discordgo.New("Bot test-token")
	if err != nil {
		t.Fatal(err)
	}
	session.State.User = &discordgo.User{ID: "999"}
	var replies []string
	session.Client.Transport = announcementRoundTrip(func(r *http.Request) (*http.Response, error) {
		switch {
		case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/channels/301/messages/400"):
			return discordResponse(r, 200, `{"id":"400","channel_id":"301","content":"🏆 Pick Your Champion: reply with a castaway","author":{"id":"999"}}`), nil
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/channels/301/messages"):
			var body struct {
				Content string `json:"content"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
			}
			replies = append(replies, body.Content)
			return discordResponse(r, 200, `{"id":"402"}`), nil
		}
		t.Fatalf("unexpected Discord request %s %s", r.Method, r.URL.Path)
		return nil, nil
	})
	b := &Bot{castaway: client, session: session, targetServerIDs: []string{"101"}, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	b.handleChampionReply(context.Background(), &discordgo.Message{ID: "401", GuildID: "101", ChannelID: "301", Content: "Ann",
		Author: &discordgo.User{ID: "555"}, MessageReference: &discordgo.MessageReference{MessageID: "400", ChannelID: "301", GuildID: "101"}})
	if len(replies) != 1 || replies[0] != "Not picked: Champion picks are closed" {
		t.Fatalf("replies = %q", replies)
	}
}
