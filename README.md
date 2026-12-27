# wo-laeuft-das

Zeigt, wo ein Film oder eine Serie läuft: https://wld.nartim.de

- `index.html`: die Seite, veröffentlicht über GitHub Pages.
- `worker/worker.js`: Kopie des Cloudflare Workers `wo-laeuft`, der die Daten liefert. Änderungen hier werden nicht automatisch veröffentlicht.

Der Worker braucht diese Einstellungen in Cloudflare. Die Werte gehören nicht ins Repository:

- Secrets: `ACCESS_TOKEN`, `TMDB_API_KEY`, `OMDB_API_KEY`, `SERIESGRAPH_API_KEY`
- Variable: `ALLOWED_ORIGIN` (erlaubte Adressen, durch Kommas getrennt)
