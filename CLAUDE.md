# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

A static web page for designing snowboard jumps on Finnish ski hills or a visitor's own terrain file, with a simulator in Blood compiled to WebAssembly. There is no server, framework or bundler. See `README.md`, `web/README.md` and `sim/README.md`.

## Commands

```sh
cd web && python3 -m http.server     # run the page
cd sim && blood check && blood test  # test the simulator (Blood 0.0.23)
```

`sim/README.md` has the commands that build the simulator, compare it with a separate solver, and embed it in `web/flight.js`. Do this after every change to `sim/flight.blood`.

## Things to know

- Units are metres, seconds and radians inside the simulator. The page shows km/h, degrees and centimetres. Heights along the line are 0.25 m apart (`DX`).
- `launch()` in `web/app.js` repeats `takeoff` from `sim/flight.blood`, and `inputs()` sets the order of the simulator's parameters. Keep them in step.
- `forces()` in `web/app.js` repeats `ride` from `sim/flight.blood` for the force chart. `shaped()` builds the takeoffs where the force is chosen and the surface follows (`st.curve` is `soft` or `peak`); `arc` is the constant radius.
- `section()` in `web/app.js` defines the finished surface for both the snow volume and the 3D view.
- `shift()` in `web/app.js` moves the jump, landing or line for the handles in both the map (`grips()`) and the slope view (`tabs()`). The drop-in is found again after each move unless `st.hand` is set.
- `web/park.js` tests imported designs. It gets the simulator, `launch()` and the rider settings from `go()` in `web/app.js`, and keeps its state (line, edits, speed checks) in `jumppark1` and the opened file in IndexedDB under `park`.
- The page must work without fetching remote data: the terrain and map files of the listed hills are in `web/`. Only `web/finland.js` (any other place in Finland) fetches, through a relay that holds the API key, and it is hidden on claude.ai, where fetching is blocked.
- Plans are saved in the browser's `localStorage`: the latest in `jumpplan1`, and one per hill in `jumpplan1:<place>`. Named designs are a list in `jumpdesigns1`. When adding a field to `BLANK`, give older plans a default in `upgrade()`. Do not rename a hill's `place`.
- The About text in `web/index.html` states the equations, numerics and assumptions. Update it together with the code.
- Never commit API keys or tokens.
