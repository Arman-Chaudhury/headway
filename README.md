# Headway

A browser game about running New York City subway lines, where every mechanic is a real queueing model.

**Play it:** https://arman-chaudhury.github.io/headway/

Riders arrive at random, queue at the turnstiles, climb the stairs, and wait on a platform that only holds so many people. Trains are batch servers that cannot pass each other, so one late train spreads delay down the whole line. Before each wave you read a forecast and spend a budget on trains, cars, turnstiles, stairs, platforms, signals and shuttle buses. During the wave you can hold, short-turn or skip-stop individual trains. After each wave an analyst report compares what the simulation measured with what the textbook formulas predict.

## How to play

1. **Build phase.** Read the forecast at the bottom. Click a station or a line to see its numbers and buy upgrades. Upgrades marked "this wave" last for one wave; the rest are permanent for the level.
2. **Wave.** Press Start (Enter). Watch the gauges: platform fill, the queues at the gates and stairs, and the spacing of trains on each line. Click a train and press H to hold it, T to short-turn it, or K to skip its next stop.
3. **Report.** Riders served and lost, the queueing analysis, a takeaway, and the single purchase that would have helped most in hindsight.

A level is lost if more than 10% of riders give up in a wave, or after three station closures. Stars reward a lower loss share and fewer closures. Space pauses, keys 1 to 3 set the speed, and Esc opens Settings.

### Professor mode

The main menu has a **Professor mode** button (or press P). Type the instructor code and press Enter. With the code, every level is unlocked, each level card gets a **Solution** button, and the build phase shows the suggested purchases for the current wave. A solution lists, wave by wave, the purchases that clear the wave, why each one helps in queueing terms, how many riders it saved in a replay, and the result. The code is provided separately with the submission. Only its SHA-256 hash is in the source. Because this is a static site, the lock is a convenience, not real security.

## Levels

| # | Level | What it teaches |
|---|-------|-----------------|
| 1 | **42 St Shuttle** | Two stations and one tunnel. Headway and train size set capacity; an overflowing platform blocks the stairs. |
| 2 | **L Crosstown** | 24 stops from 8 Av to Canarsie. Bunching, and holding a train to even the gaps. A signal failure slows one stretch. |
| 3 | **7 Flushing** | Local and express patterns, a crowd leaving Citi Field, and a track closure that needs shuttle buses. |
| 4 | **Times Square Hub** | Five lines meeting at 42 St. Transfer passages are queues too, and a jam on one line spreads to the others. |
| 5 | **Queens Boulevard** | The E and F share the express tracks and the M and R the locals, so a train can only follow the one ahead of it, whatever its line. |
| 6 | **The Whole System** | The 1, 4, A, E, 7 and L at line level, then **The Blizzard**: every train slower, every dwell longer, capacity down on every line at once. |

Each level has four waves (Level 1 has three) with scripted events: rush hour, a crowd burst, a signal failure, a sick passenger holding a train, weekend track work, a track closure, and the blizzard.

## The math

### Getting into the station: a tandem queue

Riders arrive as a Poisson process whose rate follows the time of day and the wave's events. Each station is a chain of queues:

```
street -> [balk?] -> c turnstiles (M/M/c) -> s stair servers -> platform (capacity K) -> train
```

- **Turnstiles** are an M/M/c queue: c gates, each serving at rate mu (exponential service). With offered load a = lambda / mu and utilization rho = a / c, the mean wait comes from Erlang C:

  ```
  B(0) = 1,   B(k) = a B(k-1) / (k + a B(k-1))        (Erlang B recursion)
  C(c, a) = c B(c) / (c - a (1 - B(c)))               (probability of waiting)
  Wq = C(c, a) / (c mu - lambda)
  ```

  When rho >= 1 there is no steady state and the queue grows for as long as the overload lasts.
- **Stairs** are a second multi-server stage fed by the gates.
- **The platform** holds K riders. When it is full, riders finishing the stairs cannot step off, so they keep holding a stair server (blocking after service). The stairs stop, and the queue backs up to the gates and then the street. A station closes when its entry backlog passes a threshold. While it is closed, arriving riders are turned away, and it reopens after a cooldown.

### Trains: batch service

Each train is a server that takes up to b riders at once (b = cars x riders per car).

- **Headway** H = cycle / fleet, where the cycle is the round trip: run times plus dwells and turnbacks.
- **Line capacity** in riders per hour per direction = 3600 / H x b (H in seconds).
- **Dwell** at a stop = base + per-boarding x boardings + per-alighting x alightings, capped. A crowded stop holds the train longer, the gap behind it grows, and the next stop is even more crowded. That feedback loop is bunching.
- Trains keep a minimum separation and cannot pass each other on the same track. Lines that share tracks (Queens Boulevard, the 7 express) share that constraint.

### Waiting for a train

A rider who arrives at random waits, on average:

```
E[W] = E[H^2] / (2 E[H]) = E[H] / 2 + Var(H) / (2 E[H])
```

With perfectly even spacing that is H / 2. The second term is the extra wait caused only by uneven gaps. The report shows it as the share of waiting caused by bunching.

### Riders

- **Patience** is lognormal (median 10 to 12 minutes). A rider who has waited longer than their patience leaves and counts as lost.
- **Balking:** a rider who sees a long turnstile queue may not join it. The chance rises linearly from 0 at 60 people waiting to 1 at 200.
- Riders route over the network with transfers. Transfer passages at hubs are queues of their own.

### The analyst report

After each wave the report shows three comparisons. Every number is labeled **THEORY** (closed-form) or **SIMULATION** (measured in the run):

1. **Turnstiles:** at the busiest gates, lambda, c and mu, then rho and Wq from Erlang C next to the measured rho (busy time / (c x wave length)) and the measured mean wait. When a rush packs arrivals into peaks, the measured wait runs well above the formula, because Erlang C assumes one steady rate. The report says so.
2. **Line capacity:** 3600 / H x b for every line, next to boardings per hour and the fullest train against b. The last two are simulation only.
3. **Waiting for a train:** at the stop where uneven spacing cost riders the most total time, E[H], the spread of the gaps, E[H] / 2, E[H^2] / (2 E[H]), the measured platform wait, and the bunching share.

Then a **takeaway** names the main constraint: an overloaded stage (rho >= 1), a full line, bunching, or short peaks. **Hindsight** replays the same wave on the same random seed with each affordable extra purchase and names the one that would have saved the most riders.

### Simplifications

- Service times at gates and stairs are exponential. Real gates are closer to constant, which would make queues shorter than M/M/c predicts.
- Station capacities are sized from ridership with one shared rule (below), not from surveys of real gate counts or stair widths.
- Demand is scaled down (scale 0.3) so a wave fits on screen and runs smoothly. Destinations are chosen in proportion to each station's ridership, not from a measured origin-destination table.
- Run times come from distance and a maximum speed with simple acceleration. There is no signal block model beyond a minimum separation in seconds.
- Level 6 keeps only transfer stations, terminals and each line's three busiest stops. Its riders get a slightly longer median patience (12 minutes) because their trips have more transfers.
- The map is an original schematic. Station positions are hand placed for readability, not geography.

## Data

Station names, stop order and demand come from MTA open data:

- **MTA Subway Stations** (data.ny.gov `39hk-dx4f`): station complexes, names, GTFS stop ids and coordinates.
- **MTA GTFS static subway feed:** weekday stop patterns give each line's stop order and the local and express patterns. Segment lengths are the distance along the route.
- **MTA Subway Hourly Ridership** (data.ny.gov `wujg-7c2s`): entries per station complex, summed over the weekdays October 7 to 11, 2024, and divided by five.

Each station is sized from its average weekday entries:

```
rate      = entries x peakShare x scale / 3600      (riders per second at the peak hour)
c         = max(2, ceil(rate / (mu_gate x 0.6)))   (gates at 60% utilization)
s         = max(1, ceil(rate / (mu_stairs x 0.6)))
K         = min(700, 120 + 500 x rate)              (platform room)
```

with peakShare = 0.09, scale = 0.3, mu_gate = 0.42 riders/s and mu_stairs = 0.95 riders/s. A few stations are overridden by hand where the rule misses something real: the Mets-Willets Point crowd, the Times Square passages.

`npm run data` rebuilds `data/levels/*.stations.json` from the raw downloads in `data/raw`:

- `data/raw/mta-subway-stations.csv`: the stations dataset exported as CSV.
- `data/raw/gtfs/`: the unzipped GTFS static subway feed.
- `data/raw/ridership-2024-10-week.json` (not committed): an array of `{ "station_complex_id", "r" }`, where `r` is the sum of `ridership` for that complex over the five weekdays. The Socrata API times out on the whole week at once, so query one day at a time with `$select=station_complex_id,sum(ridership) as r&$group=station_complex_id` and a `$where` on `transit_timestamp`, then add the days together.

## Balance and solutions

- `npm run balance` plays every level headless with four strategies: idle (buys nothing), greedy, a planner that sizes each stage against the forecast, and a search that tries every purchase in a trial run and keeps the one that saves the most riders per dollar. Every level is lost by the idle strategy and won by the search.
- `npm run solutions` runs the search on each wave, replays the plan on the exact seed the game uses, and writes `data/solutions.json`, which professor mode displays. Run it after changing any level or wave file.

## Tests

`npm test` runs 23 Vitest tests:

- M/M/c turnstiles against Erlang C within 5% over 200,000 riders.
- Platform wait against E[H^2] / (2 E[H]) with even and with uneven spacing.
- Rider conservation: arrived = served + lost + still in the system, across seeds.
- Every event: no train enters closed track, shuttle buses cut losses, weekend headways, blizzard speeds, express patterns.
- The analyst report's numbers, including the hindsight replay.
- That every level has a stored solution that wins.

## Run it

```sh
npm install
npm run dev         # local server
npm test            # simulation tests
npm run balance     # scripted strategies play every level headless
npm run solutions   # regenerate the professor-mode solutions
npm run build       # type check and production build into dist/
```

Pushing to `main` runs the tests, builds, and deploys to GitHub Pages.

## Credits

Built with TypeScript, Vite and Phaser 3. All graphics are drawn in code and all sound is synthesized in the browser. Fonts are Barlow Condensed and JetBrains Mono under the SIL Open Font License. Subway data is from the Metropolitan Transportation Authority's open data. This project is not affiliated with or endorsed by the MTA.
