# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Running the app

```bash
pip install -r requirements.txt
python app.py
# Visit http://localhost:5000
```

For production (PythonAnywhere), set the `SECRET_KEY` environment variable in the web tab. The WSGI entry point is `pythonanywhere_wsgi.py`.

## Architecture

This is a Flask web app ("Kicker Computatio") that simulates ski/snowboard kicker physics. The user submits parameters via a WTForms form; the app runs ODE simulations and returns a matplotlib PNG plot inline.

### Physics pipeline

The simulation runs in three stages, each handled by a dedicated module:

1. **`inrunODE.py` — `Inrun` class**: Simulates the rider sliding down the kicker. Uses `scipy.integrate.odeint` to solve the equations of motion with quadratic air drag (`D`) and Coulomb friction (`C`). The kicker geometry is piecewise: straight inrun → circular transition (`radius`) → flat section → circular transition (`radius2`) → takeoff ramp. `rinnekulma(x)` returns the slope angle at position `x`; `invradius(x)` returns curvature for the normal-force correction to friction. After calling `ratkaise()`, call `takeoff2()` to find the array index where the kicker angle and height match the takeoff conditions. `A` (drag/mass ratio) is a computed property of `D` and `m`.

2. **`lentoODE.py` — `Lento` class**: Simulates the flight phase using `scipy.integrate.odeint` (quadratic air drag, no friction). Construct with initial position/velocity, set `D` if needed, then call `ratkaise()` to solve. `A` is a computed property of `D` and `m`.

3. **`land.py` — `Land` class**: Models the landing zone geometry: flat table → circular knuckle arc → straight slope. `alasgeom(x)` returns the y-coordinate of the landing surface at a given x.

4. **`inter.py` — `osuma()`**: Finds where the flight path first dips below the landing surface by checking each flight step against a `CubicSpline` interpolation of the landing geometry. Returns the index into the flight arrays.

### Request flow in `app.py`

- `GET /` — renders the input form with default values; issues a new CSRF token.
- `POST /` — validates CSRF and WTForms, stores validated params in `session['form_data']`, renders the results page.
- `GET /plot.png` — runs the default simulation (hardcoded params) and returns a PNG.
- `GET /replot.png` — reads params from `session['form_data']`, reruns the simulation with user-supplied values, returns a PNG. The `_clamp()` helper sanitises session values against tampered data.

Both plot routes call the shared `_build_figure(...)` helper, which runs `make_inrun()` / `make_flight()` / `make_landing()` for both the nominal case and the ±10% uncertainty band (`_UNCERTAINTY_SCALES = [0.9, 1.1]` scales both friction and drag together).

### Key physics parameters

All angles are stored internally in radians; `app.py` converts from degrees at the boundary (parameter names ending in `_deg` inside `_build_figure`). The rider mass is hardcoded at 80 kg in both `Inrun` and `Lento`.

## Test files

The `test_*.py` files are **not** a pytest suite. They are old experimental scripts:
- `test_heat.py`, `test_stokes_nonl.py` — FEniCS (FEM library) experiments, unrelated to the kicker simulation.
- `test_inrunODY.py`, `test_solvers.py` — Python 2 scripts (bare `print` statements); they will not run under Python 3.

There is no automated test suite for the web app itself.

## Known gaps

- The `desitime` ("Desired hang time") field is defined in the WTForms `Data` class and rendered in the HTML, but its value is never read by the simulation. It is a placeholder for a future feature.
- `plotting.py`, `simple.py`, `toinen.py`, `testi.py`, `prova109.py`, `demo_poisson.py`, `virtualenv.py` are experimental/utility scripts not used by the web app.
