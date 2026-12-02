📝 **{{.File}} on main differs from the season config the scheduled job runs** (synced revision {{.Revision}}):
{{range .Changes}}• {{.}}
{{end}}{{if .Refused}}`season sync` would refuse it until these match:
{{range .Refused}}• {{.}}
{{end}}{{end}}To apply it: `probst season sync {{.File}} --yes`.
