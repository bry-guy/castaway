package main

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/spf13/cobra"
)

// syncedSeason is the season config stored in the database (the scheduled job's source of truth).
type syncedSeason struct {
	SeasonYAML     string    `json:"season_yaml"`
	ScoresTemplate string    `json:"scores_template"`
	Revision       string    `json:"revision"`
	UpdatedAt      time.Time `json:"updated_at"`
	UpdatedBy      string    `json:"updated_by"`
}

// getSeasonConfig returns the synced config, or nil if none was synced yet.
func getSeasonConfig(ctx context.Context, call apiCall, instance string) (*syncedSeason, error) {
	var cfg syncedSeason
	err := call(ctx, "GET", "/instances/"+url.PathEscape(instance)+"/season-config", nil, &cfg)
	if err != nil && strings.Contains(err.Error(), "404") {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &cfg, nil
}

// `probst season sync FILE`: the file is only Probst's input. Sync refuses while the live instance disagrees
// with the file (run `season apply` first), then saves the file and its scores template to the database,
// replacing only the revision it read (a concurrent sync loses with 409).
func addSeasonSyncCommand(season *cobra.Command, call apiCall, yes *bool) {
	var fix bool
	cmd := &cobra.Command{
		Use:   "sync FILE",
		Short: "Save the season file + templates to the database for the scheduled job (dry run unless --yes)",
		Args:  cobra.ExactArgs(1),
		RunE: func(c *cobra.Command, a []string) error {
			if fix {
				if err := fixEpisodes(c, call, a[0], *yes); err != nil || !*yes {
					return err
				}
			}
			return syncSeason(c, call, a[0], *yes)
		},
	}
	cmd.Flags().BoolVar(&fix, "fix-episodes", false, "First make the live episode schedule match the file (creates and moves episodes)")
	season.AddCommand(cmd)
}

// syncSeason saves file (and its scores template) as the instance's synced season config; see sync.
func syncSeason(c *cobra.Command, call apiCall, file string, yes bool) error {
	a := []string{file}
	raw, err := os.ReadFile(a[0])
	if err != nil {
		return err
	}
	f, err := parseSeason(raw, a[0])
	if err != nil {
		return err
	}
	set, err := seasonTemplates(a[0], f)
	if err != nil {
		return err
	}
	tmpl := set.bundle()
	_, airs, err := expandSeason(f, time.Now())
	if err != nil {
		return err
	}
	diffs, err := seasonDiff(c.Context(), call, f, airs)
	if err != nil {
		return fmt.Errorf("compare with live instance: %w", err)
	}
	if conflicts := episodeConflicts(diffs); len(conflicts) > 0 {
		return fmt.Errorf("the live episodes differ from %s; fix the file or the live schedule first:\n  %s", a[0], strings.Join(conflicts, "\n  "))
	}
	cur, err := getSeasonConfig(c.Context(), call, f.Instance)
	if err != nil {
		return err
	}
	out := c.OutOrStdout()
	base := ""
	if cur != nil {
		if cur.SeasonYAML == string(raw) && cur.ScoresTemplate == string(tmpl) {
			fmt.Fprintf(out, "Already synced (revision %s).\n", cur.Revision)
			return nil
		}
		base = cur.Revision
		fmt.Fprintf(out, "Replaces revision %s (synced %s by %s):\n", cur.Revision, cur.UpdatedAt.In(eastern()).Format("Jan 2 3:04pm"), cur.UpdatedBy)
		for _, ch := range seasonChanges(cur.SeasonYAML, cur.ScoresTemplate, string(raw), tmpl) {
			fmt.Fprintln(out, "  "+ch)
		}
	} else {
		fmt.Fprintln(out, "First sync for this instance.")
	}
	if !yes {
		fmt.Fprintln(out, "Dry run — re-run with --yes to save.")
		return nil
	}
	var res struct {
		Revision string `json:"revision"`
	}
	err = call(c.Context(), "PUT", "/instances/"+url.PathEscape(f.Instance)+"/season-config",
		map[string]string{"season_yaml": string(raw), "scores_template": string(tmpl), "base_revision": base}, &res)
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "Synced revision %s; the scheduled job uses it from its next run.\n", res.Revision)
	return nil
}

// fixEpisodes sets the live episode schedule to the file's (shown first; --yes applies).
func fixEpisodes(c *cobra.Command, call apiCall, file string, yes bool) error {
	f, err := loadSeasonFile(file)
	if err != nil {
		return err
	}
	_, airs, err := expandSeason(f, time.Now())
	if err != nil {
		return err
	}
	diffs, err := seasonDiff(c.Context(), call, f, airs)
	if err != nil {
		return err
	}
	out := c.OutOrStdout()
	n := 0
	for _, d := range diffs {
		if strings.HasPrefix(d, "Episode ") {
			fmt.Fprintln(out, "  fix "+d)
			n++
		}
	}
	if n == 0 {
		fmt.Fprintln(out, "Live episodes already match the file.")
		return nil
	}
	if !yes {
		fmt.Fprintln(out, "Dry run — re-run with --yes to set the live episodes to the file's, then sync.")
		return nil
	}
	eps := []map[string]any{}
	for i, at := range airs {
		eps = append(eps, map[string]any{"episode_number": i + 1, "airs_at": at.UTC().Format(time.RFC3339)})
	}
	var res struct {
		Changed int `json:"changed"`
	}
	if err := call(c.Context(), "PUT", "/instances/"+url.PathEscape(f.Instance)+"/episodes", map[string]any{"episodes": eps}, &res); err != nil {
		return err
	}
	fmt.Fprintf(out, "Set %d live episodes to the file's schedule.\n", res.Changed)
	return nil
}

// episodeConflicts are the seasonDiff lines that block a sync: episodes must agree (the job dates everything
// from them); live-only posts, like held scores drafts, are the job's own work and don't block.
func episodeConflicts(diffs []string) []string {
	var conflicts []string
	for _, d := range diffs {
		if strings.HasPrefix(d, "Episode ") {
			conflicts = append(conflicts, d)
		}
	}
	return conflicts
}

// seasonChanges summarizes how a season file and its template bundle differ from the synced copy: changed
// YAML lines (- old, + new) and changed template names, capped so it fits an admin DM.
func seasonChanges(oldYAML, oldTmpl, newYAML, newTmpl string) []string {
	var out []string
	lines := func(a, b string, sign string) {
		in := map[string]bool{}
		for _, l := range strings.Split(b, "\n") {
			in[strings.TrimSpace(l)] = true
		}
		for _, l := range strings.Split(a, "\n") {
			if l = strings.TrimSpace(l); l != "" && !in[l] {
				out = append(out, sign+" "+l)
			}
		}
	}
	lines(oldYAML, newYAML, "-")
	lines(newYAML, oldYAML, "+")
	oldSet, _ := parseBundle(oldTmpl) // an unreadable old bundle counts as empty: every template shows as added
	newSet, _ := parseBundle(newTmpl)
	names := map[string]bool{}
	for n := range oldSet {
		names[n] = true
	}
	for n := range newSet {
		names[n] = true
	}
	sorted := make([]string, 0, len(names))
	for n := range names {
		sorted = append(sorted, n)
	}
	sort.Strings(sorted)
	for _, n := range sorted {
		o, inOld := oldSet[n]
		nw, inNew := newSet[n]
		switch {
		case !inOld:
			out = append(out, "template "+n+" added")
		case !inNew:
			out = append(out, "template "+n+" removed")
		case o != nw:
			out = append(out, "template "+n+" changed")
		}
	}
	return capLines(out, 12)
}

// capLines keeps the first n lines, each at most 100 characters, and says how many were left out.
func capLines(lines []string, n int) []string {
	var out []string
	for i, l := range lines {
		if i == n {
			return append(out, fmt.Sprintf("… and %d more", len(lines)-n))
		}
		if r := []rune(l); len(r) > 100 {
			l = string(r[:99]) + "…"
		}
		out = append(out, l)
	}
	return out
}
