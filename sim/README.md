# Flight simulator

Written in [Blood](https://blood-lang.org) 0.0.23 (pre-alpha), compiled to WebAssembly for the browser.

```sh
blood check && blood test
blood build flight.root -o flight.wasm --cdylib --release --target wasm32-unknown-unknown
node check.mjs flight.wasm   # compare with an independent solver, and time it
```

The mockup page in `../web` embeds this build as base64 in `flight.js`. After changing the simulator, rebuild it and run:

```sh
echo "window.FLIGHT_WASM='$(base64 -w0 flight.wasm)'" > ../web/flight.js
```
