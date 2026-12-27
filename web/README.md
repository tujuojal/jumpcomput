# The planner page

Serve this folder with any static web server. There is no build step.

- `index.html`: the page, its styles and the About text. Update the About text when an equation, a numerical method or an assumption changes.
- `app.js`: the page's logic. `flight.js`: the simulator from `../sim`. `view3d.js`: a small WebGL viewer for the 3D model.
- Snow volume: `section()` in `app.js` gives the finished surface across the line on the real ground (level top, 45° banks). The volume and the 3D model both use it.
- `hill.js`: the hill: name, landmarks, example line, 1000 × 1000 bare-ground heights 2 m apart (gzipped differences in 2 cm steps) and tree heights. Ground: National Land Survey of Finland, Elevation model 2 m, CC BY 4.0, fetched December 2026. Trees: Mapzen terrain tiles on AWS minus that ground and a constant 15.1 m height offset.
- `map/`: topographic map (0.5 m per pixel, 0.25 m for the middle 1 km) and aerial photo (0.5 m) of the same square. Source: National Land Survey of Finland, layers `maastokartta` and `ortokuva` in ETRS-TM35FIN, CC BY 4.0, fetched December 2026.

The rider ranges are assumptions, and the survey ground is without snow. Do not build a real jump from this.
