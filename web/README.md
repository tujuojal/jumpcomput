# Laajavuori mockup

A clickable mockup: pick a line, read the slope, shape the jump, send riders. Serve this folder with any static web server.

- `app.js`: the page's logic. `flight.js`: the simulator from `../sim`.
- `hill.js`: the hill: name, example line and 1000 × 1000 heights, 2.22 m apart, stored as gzipped differences in 5 cm steps. Source: Mapzen terrain tiles on AWS (terrarium, zoom 15). They appear to include treetops and buildings.

The rider ranges are assumptions, and the terrain has not been checked against a survey. Do not build a real jump from this.
