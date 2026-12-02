🗳️ **Episode {{.Episode}} results need your OK** ({{.Source}} {{.Revision}}):
{{if .Behind}}survivoR still hasn't finished this episode ({{.Behind}}), so these are from the Survivor wiki. If survivoR later disagrees, its results replace these and I'll DM you the score update.
{{end}}{{range .Review}}• {{.}}
{{end}}
This will record:
{{range .Boots}}• {{.Name}}: place {{.Position}} ({{.Result}})
{{end}}{{range .Challenges}}• {{.Tribes}} won {{.Kind}}: {{.Points}} each
{{end}}{{range .Champions}}• {{.Winners}} won {{.Kind}}: their Champion pickers score
{{end}}
The Week {{.Week}} scores post waits until then.
