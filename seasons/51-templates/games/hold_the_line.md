🪢 **Hold the Line**: longest +3, second +2 · +1 for lasting over 15 s
{{range .Players}}{{if .Points}}{{with .TribeEmoji}}{{.}} {{end}}{{.Name}} (+{{.Points}}) · {{.Time}}{{if eq .PlacePoints 3}} 🥇 +3{{else if eq .PlacePoints 2}} 🥈 +2{{end}}{{if .LongPoints}} ⏱️ +1{{end}}
{{end}}{{end -}}
