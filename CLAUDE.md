# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

A static web page for designing snowboard jumps at Laajavuori, with a simulator in Blood compiled to WebAssembly. There is no server, framework or bundler. See `README.md`, `web/README.md` and `sim/README.md`.

## Commands

```sh
cd web && python3 -m http.server     # run the page
cd sim && blood check && blood test  # test the simulator (Blood 0.0.23)
```

`sim/README.md` has the commands that build the simulator, compare it with a separate solver, and embed it in `web/flight.js`. Do this after every change to `sim/flight.blood`.

## Things to know

- Units are metres, seconds and radians inside the simulator. The page shows km/h, degrees and centimetres. Heights along the line are 0.25 m apart (`DX`).
- `launch()` in `web/app.js` repeats `takeoff` from `sim/flight.blood`, and `inputs()` sets the order of the simulator's parameters. Keep them in step.
- `section()` in `web/app.js` defines the finished surface for both the snow volume and the 3D view.
- The page must work without fetching remote data: all terrain and map files are in `web/`.
- A plan is saved in the browser's `localStorage` (`jumpplan1`). When adding a field to `START`, give older plans a default in `start()`.
- The About text in `web/index.html` states the equations, numerics and assumptions. Update it together with the code.
- Never commit API keys or tokens.
