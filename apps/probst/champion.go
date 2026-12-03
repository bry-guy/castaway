package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/spf13/cobra"
)

type championHold struct {
	ParticipantID   string    `json:"participant_id"`
	ParticipantName string    `json:"participant_name"`
	ContestantID    string    `json:"contestant_id"`
	ContestantName  string    `json:"contestant_name"`
	PickedAt        time.Time `json:"picked_at"`
}

type championHolds struct {
	At    time.Time      `json:"at"`
	Picks []championHold `json:"picks"`
}

// newChampionCommand is `probst champion picks`: who held which Pick Your Champion at a moment, castaway → players.
func newChampionCommand(call apiCall, instance *string, asJSON *bool) *cobra.Command {
	champion := &cobra.Command{Use: "champion", Short: "Pick Your Champion admin", Args: cobra.NoArgs}

	var at, contestant string
	picks := &cobra.Command{
		Use:   "picks [--at \"2006-01-02 15:04\"] [--contestant NAME]",
		Short: "Show who held each Champion at a time (ET; default now)",
		Args:  cobra.NoArgs,
		RunE: func(c *cobra.Command, _ []string) error {
			if *instance == "" {
				return fmt.Errorf("--instance is required")
			}
			query := url.Values{}
			if at != "" {
				t, err := parseAnnouncementTime(at)
				if err != nil {
					return err
				}
				query.Set("at", t.UTC().Format(time.RFC3339))
			}
			if contestant != "" {
				query.Set("contestant", contestant)
			}
			path := "/instances/" + url.PathEscape(*instance) + "/champion-picks"
			if len(query) > 0 {
				path += "?" + query.Encode()
			}
			var res championHolds
			if err := call(c.Context(), "GET", path, nil, &res); err != nil {
				return err
			}
			if *asJSON {
				return json.NewEncoder(c.OutOrStdout()).Encode(res)
			}
			return printChampionHolds(c.OutOrStdout(), res)
		},
	}
	picks.Flags().StringVar(&at, "at", "", "Moment, \"2006-01-02 15:04\" in ET or RFC3339 (default now)")
	picks.Flags().StringVar(&contestant, "contestant", "", "Only this castaway (name or ID)")
	champion.AddCommand(picks)
	return champion
}

// printChampionHolds prints each castaway with the players who held them, in the API's order.
func printChampionHolds(out io.Writer, res championHolds) error {
	if _, err := fmt.Fprintf(out, "Champion picks at %s ET\n", res.At.In(eastern()).Format("Mon Jan 02 3:04pm")); err != nil {
		return err
	}
	if len(res.Picks) == 0 {
		_, err := fmt.Fprintln(out, "No Champion picks held then.")
		return err
	}
	var castaways []string
	players := map[string][]string{}
	for _, p := range res.Picks {
		if _, ok := players[p.ContestantName]; !ok {
			castaways = append(castaways, p.ContestantName)
		}
		players[p.ContestantName] = append(players[p.ContestantName], p.ParticipantName)
	}
	w := tabwriter.NewWriter(out, 0, 0, 2, ' ', 0)
	fmt.Fprintln(w, "CASTAWAY\tPLAYERS")
	for _, name := range castaways {
		fmt.Fprintf(w, "%s\t%s\n", name, strings.Join(players[name], ", "))
	}
	return w.Flush()
}
