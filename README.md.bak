# Headway

A browser game about running New York City subway lines, where every mechanic is a real queueing model.

**Play it:** https://arman-chaudhury.github.io/headway/

Riders arrive as a Poisson process, wait in an M/M/c queue at the turnstiles, climb the stairs, and wait on a platform that holds K people. Trains are batch servers that cannot pass each other, so a single delay spreads down the line. Each wave brings a forecast event (rush hour, a signal failure, a sick passenger, a crowd after a game, a track closure, weekend work). You spend a budget on trains, cars, turnstiles, stairs, platforms and signals, and you dispatch trains live with holds, short turns and skipped stops.

This build is a work in progress. Level 1 is finished. Levels 2 to 5 are playable and still being polished. The analyst report, Level 6 and the full write-up come next.

## Levels

1. **42 St Shuttle**: two stations, one tunnel. Headway and train size set capacity.
2. **L Crosstown**: 24 stops from 8 Av to Canarsie. Bunching and dispatcher holds.
3. **7 Flushing**: local and express patterns, a game crowd at Citi Field, a track closure with shuttle buses.
4. **Times Square Hub**: five lines and limited transfer passages.
5. **Queens Boulevard**: the E and F share the express tracks, the M and R the locals.

## The math

- **Turnstiles:** M/M/c. Mean wait from Erlang C. Tests check the simulation against it within 5% over 200,000 riders.
- **Line capacity:** riders per hour = 60 / H x b, with headway H in minutes and train capacity b.
- **Platform wait:** E[H^2] / (2 E[H]). With even spacing that is H / 2. Bunching adds Var(H) / (2 E[H]). Tests check both cases within 5%.
- Riders give up after a lognormal patience time, skip the line when it is too long, and a station closes when its entry backlog passes a threshold.

## Data

Station names, stop order and demand come from MTA open data:

- MTA Subway Stations, data.ny.gov dataset `39hk-dx4f`
- MTA GTFS static subway feed, weekday stop patterns
- MTA Subway Hourly Ridership, data.ny.gov dataset `wujg-7c2s`, weekdays October 7 to 11, 2024

`npm run data` rebuilds the level station files from the raw downloads in `data/raw`. The map is an original schematic. It does not copy the official subway map, its logo, or its artwork.

## Run it

```sh
npm install
npm run dev       # local server
npm test          # simulation tests
npm run balance   # scripted strategies play every level headless
npm run build     # production build into dist/
```

Built with TypeScript, Vite and Phaser 3. All graphics are drawn in code and all sound is synthesized. Fonts are Barlow Condensed and JetBrains Mono under the SIL Open Font License.
