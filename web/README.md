# The planner page

Serve this folder with any static web server. There is no build step.

- `index.html`: the page, its styles and the About text. Update the About text when an equation, a numerical method or an assumption changes.
- `app.js`: the page's logic. `flight.js`: the simulator from `../sim`. `view3d.js`: a small WebGL viewer for the 3D model.
- `terrain.js`: reads an imported terrain file (XYZ/CSV, ASCII grid, GeoTIFF, LandXML TIN, DXF, LAS) and returns it as a correction to the survey ground. It tries ETRS-TM35FIN and ETRS-GK19 to GK31, with either axis order, and uses the one that lands on the hill. `delaunator.js` is Delaunator 5.0.1 by Mapbox (ISC licence), used to join points.
- `park.js`: the "Test a design" view. It reads a finished surface or side profile (DXF or LandXML), finds the takeoffs along a line, and sends riders through all of them with the simulator in `flight.js`. It also draws templates of competition kickers from published dimensions (`TEMPLATES`). DWG is not supported.
- Snow volume: `section()` in `app.js` gives the finished surface across the line on the real ground (level top, 45° banks). The volume and the 3D model both use it.
- Landing: straight, or with `landing: 'even'` a constant equivalent fall height `efh`. `flights()` in `app.js` takes the flight paths from the simulator and `evenLanding()` integrates the surface down from the knuckle. Its length is derived, so `compute()` and `settle()` set `length`.
- `hills/`: one file per hill, loaded when it is chosen: name, example plan, picture tiles, and 1000 × 1000 bare-ground heights 2 m apart (gzipped differences in 2 cm steps). `list.js` names them; the first is the default. To add a hill, add its file, its pictures and a line in `list.js`. Ground: National Land Survey of Finland, Elevation model 2 m, CC BY 4.0, fetched December 2026.
- `finland.js`: "Choose anywhere in Finland". Draws a country map, and fetches the heights (WCS) and map tiles (WMTS) of a chosen 2 × 2 km square from the National Land Survey through a Cloudflare relay that holds the API key (`SOURCE`). A chosen square has the place id `fi-<east>-<north>`; its heights are kept in IndexedDB. Hidden on claude.ai, where pages may not fetch; there the page links to the copy at `HOME`, on GitHub Pages.
- `map/<place>/` (Laajavuori: `map/`): topographic map and aerial photo of the same square, 0.5 m per pixel (Laajavuori's map also has 0.25 m for the middle 1 km). Source: National Land Survey of Finland, layers `maastokartta` and `ortokuva` in ETRS-TM35FIN, CC BY 4.0, fetched December 2026.
- A visitor can also open a hill from their own file: `readHill()` in `terrain.js`. It and imported ground are kept in IndexedDB (`jumpterrain`).

The rider ranges are assumptions, and the survey ground is without snow. Do not build a real jump from this.
