package main

import (
	"fmt"
	"net/url"
	"strconv"
	"time"

	"github.com/spf13/cobra"
)

type fireGameRecord struct {
	ID       string    `json:"id"`
	Episode  int       `json:"episode_number"`
	OpensAt  time.Time `json:"opens_at"`
	CutoffAt time.Time `json:"cutoff_at"`
	Resolved bool      `json:"resolved"`
}

func fireGamePath(instance string, episode int) (string, error) {
	if instance == "" {
		return "", fmt.Errorf("--instance is required")
	}
	if episode <= 0 {
		return "", fmt.Errorf("--episode is required")
	}
	return "/instances/" + url.PathEscape(instance) + "/fire-games/" + strconv.Itoa(episode), nil
}

// newFireCommand is `probst fire cutoff|close`: extend/reopen or early-close a Fire Making game via the API.
func newFireCommand(call apiCall, instance *string, yes *bool) *cobra.Command {
	fire := &cobra.Command{Use: "fire", Short: "Fire Making admin", Args: cobra.NoArgs}

	var cutoffEpisode int
	var cutoffAt string
	cutoff := &cobra.Command{
		Use:   `cutoff --episode N --at "2006-01-02 15:04"`,
		Short: "Move a Fire Making game's cutoff (ET or RFC3339; future cutoff reopens a resolved game); dry run unless --yes",
		Args:  cobra.NoArgs,
		RunE: func(c *cobra.Command, _ []string) error {
			p, err := fireGamePath(*instance, cutoffEpisode)
			if err != nil {
				return err
			}
			if cutoffAt == "" {
				return fmt.Errorf("--at is required")
			}
			t, err := parseAnnouncementTime(cutoffAt)
			if err != nil {
				return err
			}
			if !*yes {
				_, err := fmt.Fprintf(c.OutOrStdout(), "Dry run — would set Fire Making episode %d cutoff to %s ET (%s).\nRe-run with --yes to apply.\n",
					cutoffEpisode, formatEastern(t), t.UTC().Format(time.RFC3339))
				return err
			}
			var game fireGameRecord
			if err := call(c.Context(), "PUT", p+"/cutoff", map[string]any{"cutoff_at": t.UTC().Format(time.RFC3339)}, &game); err != nil {
				return err
			}
			_, err = fmt.Fprintf(c.OutOrStdout(), "Fire Making episode %d (%s): cutoff set to %s ET (resolved=%t).\n",
				game.Episode, game.ID, formatEastern(game.CutoffAt), game.Resolved)
			return err
		},
	}
	cutoff.Flags().IntVar(&cutoffEpisode, "episode", 0, "Episode number")
	cutoff.Flags().StringVar(&cutoffAt, "at", "", `New cutoff in America/New_York ("2006-01-02 15:04") or RFC3339`)

	var closeEpisode int
	closeCmd := &cobra.Command{
		Use:   "close --episode N",
		Short: "Close an open Fire Making game now and score it immediately; dry run unless --yes",
		Args:  cobra.NoArgs,
		RunE: func(c *cobra.Command, _ []string) error {
			p, err := fireGamePath(*instance, closeEpisode)
			if err != nil {
				return err
			}
			now := time.Now().UTC()
			if !*yes {
				_, err := fmt.Fprintf(c.OutOrStdout(), "Dry run — would close and resolve Fire Making episode %d now (%s ET).\nRe-run with --yes to apply.\n",
					closeEpisode, formatEastern(now))
				return err
			}
			var game fireGameRecord
			if err := call(c.Context(), "PUT", p+"/cutoff", map[string]any{"cutoff_at": now.Format(time.RFC3339)}, &game); err != nil {
				return err
			}
			var resolved struct {
				Awards map[string]int `json:"awards"`
			}
			if err := call(c.Context(), "POST", "/fire-games/"+url.PathEscape(game.ID)+"/resolve", nil, &resolved); err != nil {
				return err
			}
			awarded := 0
			for _, pts := range resolved.Awards {
				if pts > 0 {
					awarded++
				}
			}
			_, err = fmt.Fprintf(c.OutOrStdout(), "Closed and resolved Fire Making episode %d (%s): awarded %d player(s).\n",
				game.Episode, game.ID, awarded)
			return err
		},
	}
	closeCmd.Flags().IntVar(&closeEpisode, "episode", 0, "Episode number")

	fire.AddCommand(cutoff, closeCmd)
	return fire
}

func formatEastern(t time.Time) string {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		return t.UTC().Format(time.RFC3339)
	}
	return t.In(loc).Format("Mon Jan 02 3:04pm")
}
