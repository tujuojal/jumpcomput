# Jump planner

Design a snowboard jump on real terrain and check the speed, the landing and the impact by simulating thousands of riders. It has Laajavuori, Himos, Levi, Pyhä, Ruka, Tahko, Vuokatti and Ylläs in Finland, and opens terrain files of other hills. Served from your own machine or site, it can also fetch any other place in Finland from a map.

**Try it:** https://claude.ai/artifact/6LTaSuH2Vmxs6cxdLYhXbJ

1. Choose a hill and pick a line on the map.
2. Read its slope.
3. Shape the takeoff, tabletop and landing, in side view or 3D, and see how much snow they need.
4. Send 5,000 riders with varying speed, friction, drag, pop, wind and direction.

The equations, numerical methods and assumptions are on the planner's About page (`#about`). The model has not been compared with measured jumps. Do not build a real jump from it.

## Run it

There is nothing to build or install. Serve the `web` folder and open http://localhost:8000:

```sh
cd web && python3 -m http.server
```

## What is where

- [`web/`](web/README.md): the planner, in plain HTML and JavaScript, with the terrain and map data.
- [`sim/`](sim/README.md): the in-run and flight simulator, in Blood, compiled to WebAssembly. A built copy is in `web/flight.js`.

This replaces an older Flask app, which is still in the git history (last version on `master`: commit `0a99b6a`).

## Data

Ground heights, map and aerial photo: National Land Survey of Finland, Elevation model 2 m, Topographic Map and orthophotos, December 2026, CC BY 4.0.
