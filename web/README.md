# Laajavuori mockup

A clickable mockup: pick a line, read the slope, shape the jump, send riders. Serve this folder with any static web server.

- `app.js`: the page's logic. `flight.js`: the simulator from `../sim`.
- `hill.js`: the hill: name, landmarks, example line, 1000 × 1000 bare-ground heights 2 m apart (gzipped differences in 2 cm steps) and tree heights. Ground: National Land Survey of Finland, Elevation model 2 m, CC BY 4.0, fetched December 2026. Trees: Mapzen terrain tiles on AWS minus that ground and a constant 15.1 m height offset.

The rider ranges are assumptions, and the survey ground is without snow. Do not build a real jump from this.
