# Sky Courier

A parcel-delivery flight game for the make.fun **"Make the best flight game"** bounty
($100, best-flight-game-20261220-1200).

You fly a small propeller courier plane across a chain of 8 floating sky-islands.
Land gently on each island's lit runway to drop a parcel, then take off for the
next island. Wind gusts push you sideways and grow stronger down the route, fuel
drains while the throttle is up (grab the floating fuel cans), and a hard landing
or a brush with island rock damages the hull — 3 hits and the run is over.
Deliver all 8 parcels to reach the Final Depot.

## How to play

- **↑ / W** — throttle up (climb)
- **↓ / S** — throttle down (descend)
- **← → / A D** — steer (pitch, changes horizontal speed)
- **Space** — air brake (slows fast, small fuel cost)
- **R** — restart run · **P** — pause · **M** — mute
- Touch buttons appear on mobile for throttle / steer / brake.

Landing counts when you touch the pad with vertical speed under the limit and
airspeed under the limit — come in slow and level. A hard landing costs 1 hull
and bounces you back up.

Score: +100 per parcel, plus a time bonus per leg; finishing adds your remaining
fuel and a time bonus. Best score is kept in `localStorage`.

## Run it

```sh
node serve.ts        # serves game/ at http://localhost:8080
```

or hand the game in the way the kit expects:

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts   # writes out/dossier.json
```

No build step, no dependencies, no network requests: `game/` is plain static
files (Canvas 2D, WebAudio synth for the engine hum and chimes).

## Files

- `main.ts` — the kit's hand-in program: copies `game/` + `screenshots/` to
  `/output` and writes `dossier.json` with `vendor/makefun-game.ts`.
- `serve.ts` — tiny static server for local play-testing.
- `game/index.html`, `game/style.css`, `game/game.js` — the game.
- `screenshots/` — 4 real renders of the game's own code (start, mid-flight,
  landing, win). Re-take them with `shots.json`'s queries, e.g.
  `http://localhost:8080/?shot=play&seed=7`.
- `vendor/makefun-game.ts` — the kit's library, unchanged.

## License

MIT — see `LICENSE`.
