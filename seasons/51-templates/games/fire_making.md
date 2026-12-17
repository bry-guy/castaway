🔥 **Fire Making**: +1 for burning the rope · fastest +3, second +2
{{range .Players}}{{if .Points}}{{with .TribeEmoji}}{{.}} {{end}}{{.Name}} (+{{.Points}}) · {{if .Finished}}{{.Time}}{{else}}stage {{.Stage}}/4{{end}}{{if eq .PlacePoints 3}} 🥇 +3{{else if eq .PlacePoints 2}} 🥈 +2{{end}}
{{end}}{{end -}}
