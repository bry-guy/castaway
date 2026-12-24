package main

import (
	"fmt"
	"io"
	"net/url"
	"strconv"
	"strings"
	"text/tabwriter"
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

type firePlay struct {
	Name          string `json:"name"`
	DiscordUserID string `json:"discord_user_id"`
	Started       bool   `json:"started"`
	Finished      bool   `json:"finished"`
	BestStage     int    `json:"best_stage"`
	Outs          int    `json:"outs"`
	TimeMS        int64  `json:"time_ms"`
}

type firePlays struct {
	GameID   string     `json:"game_id"`
	CutoffAt time.Time  `json:"cutoff_at"`
	Open     bool       `json:"open"`
	Resolved bool       `json:"resolved"`
	Plays    []firePlay `json:"plays"`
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

	var playsEpisode int
	plays := &cobra.Command{
		Use:   "plays --episode N",
		Short: "Show every player's Fire Making progress and who hasn't finished (works while the game is open)",
		Args:  cobra.NoArgs,
		RunE: func(c *cobra.Command, _ []string) error {
			p, err := fireGamePath(*instance, playsEpisode)
			if err != nil {
				return err
			}
			var res firePlays
			if err := call(c.Context(), "GET", p+"/plays", nil, &res); err != nil {
				return err
			}
			return printFirePlays(c.OutOrStdout(), playsEpisode, res)
		},
	}
	plays.Flags().IntVar(&playsEpisode, "episode", 0, "Episode number")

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

	fire.AddCommand(plays, cutoff, closeCmd)
	return fire
}

var fireStageNames = map[int]string{1: "Shavings", 2: "Flint", 3: "Blow", 4: "Build", 5: "Rope burned"}

func printFirePlays(out io.Writer, episode int, res firePlays) error {
	state := "closed, awaiting resolve"
	switch {
	case res.Resolved:
		state = "resolved"
	case res.Open:
		state = "open until " + formatEastern(res.CutoffAt) + " ET"
	}
	if _, err := fmt.Fprintf(out, "Episode %d Fire Making (%s)\n", episode, state); err != nil {
		return err
	}
	w := tabwriter.NewWriter(out, 0, 0, 2, ' ', 0)
	fmt.Fprintln(w, "NAME\tSTATUS\tSTAGE\tFIRE-OUTS\tDISCORD")
	var unfinished []string
	for _, p := range res.Plays {
		status, stage, outs := "not started", "-", "-"
		if p.Started {
			status, stage, outs = "started", fmt.Sprintf("%s (%d/4)", fireStageNames[max(p.BestStage, 1)], min(p.BestStage, 4)), strconv.Itoa(p.Outs)
		}
		if p.Finished {
			d := time.Duration(p.TimeMS) * time.Millisecond
			status, stage = fmt.Sprintf("finished %d:%04.1f", int(d.Minutes()), (d-d.Truncate(time.Minute)).Seconds()), fireStageNames[5]
		} else {
			unfinished = append(unfinished, p.Name)
		}
		fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%s\n", p.Name, status, stage, outs, p.DiscordUserID)
	}
	if err := w.Flush(); err != nil {
		return err
	}
	summary := "none"
	if len(unfinished) > 0 {
		summary = strings.Join(unfinished, ", ")
	}
	_, err := fmt.Fprintf(out, "Unfinished (%d): %s\n", len(unfinished), summary)
	return err
}

func formatEastern(t time.Time) string {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		return t.UTC().Format(time.RFC3339)
	}
	return t.In(loc).Format("Mon Jan 02 3:04pm")
}
