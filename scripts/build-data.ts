// Builds level station data from MTA open data. Run: npm run data
//
// Sources (downloaded into data/raw, see README):
//   - MTA Subway Stations, data.ny.gov dataset 39hk-dx4f (names, complexes, coordinates)
//   - MTA GTFS static subway feed (stop order per route and direction)
//   - MTA Subway Hourly Ridership, data.ny.gov dataset wujg-7c2s (relative demand)
//
// For every level spec it extracts each route's most common weekday stop pattern,
// cuts it between the requested endpoints, merges stops into station complexes,
// lays the stations out as a stylized schematic, and writes data/levels/<id>.stations.json.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { LEVEL_SPECS, type LevelSpec } from './level-specs';

const RAW = 'data/raw';

function csv(path: string): Record<string, string>[] {
  const text = readFileSync(path, 'utf8').replace(/\r/g, '');
  const lines = text.split('\n').filter(Boolean);
  const head = splitCsv(lines[0]);
  return lines.slice(1).map((l) => {
    const cells = splitCsv(l);
    const o: Record<string, string> = {};
    head.forEach((h, i) => (o[h] = cells[i] ?? ''));
    return o;
  });
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

// ---------- stations ----------

interface StopInfo {
  gtfs: string;
  complex: string;
  name: string;
  lat: number;
  lon: number;
  routes: string[];
}

const stops = new Map<string, StopInfo>();
for (const r of csv(`${RAW}/mta-subway-stations.csv`)) {
  stops.set(r['GTFS Stop ID'], {
    gtfs: r['GTFS Stop ID'],
    complex: r['Complex ID'],
    name: r['Stop Name'],
    lat: Number(r['GTFS Latitude']),
    lon: Number(r['GTFS Longitude']),
    routes: r['Daytime Routes'].split(' '),
  });
}

// ---------- GTFS stop patterns ----------

console.log('reading GTFS...');
const trips = csv(`${RAW}/gtfs/trips.txt`).filter((t) => t.service_id === 'Weekday');
const tripInfo = new Map(trips.map((t) => [t.trip_id, t]));
const seqs = new Map<string, { seq: number; stop: string }[]>();
{
  const text = readFileSync(`${RAW}/gtfs/stop_times.txt`, 'utf8').split('\n');
  for (let i = 1; i < text.length; i++) {
    const line = text[i];
    if (!line) continue;
    const c = line.split(',');
    if (!tripInfo.has(c[0])) continue;
    let a = seqs.get(c[0]);
    if (!a) seqs.set(c[0], (a = []));
    a.push({ seq: Number(c[4]), stop: c[1].replace(/[NS]$/, '') });
  }
}
// pattern counts per route and direction
const patterns = new Map<string, Map<string, number>>();
for (const [tid, list] of seqs) {
  const t = tripInfo.get(tid)!;
  list.sort((a, b) => a.seq - b.seq);
  const key = `${t.route_id}|${t.direction_id}`;
  let m = patterns.get(key);
  if (!m) patterns.set(key, (m = new Map()));
  const p = list.map((x) => x.stop).join(' ');
  m.set(p, (m.get(p) ?? 0) + 1);
}

/** All weekday patterns of a route, most common first, normalized to one direction. */
function routePatterns(route: string): string[][] {
  const out: { p: string[]; n: number }[] = [];
  for (const dir of ['0', '1']) {
    const m = patterns.get(`${route}|${dir}`);
    if (!m) continue;
    for (const [p, n] of m) out.push({ p: dir === '1' ? p.split(' ').reverse() : p.split(' '), n });
  }
  out.sort((a, b) => b.n - a.n);
  return out.map((x) => x.p);
}

/** The most common pattern that contains both endpoints, cut between them, in from -> to order. */
function cut(route: string, from: string, to: string): string[] {
  for (const p of routePatterns(route)) {
    let i = p.indexOf(from);
    let j = p.indexOf(to);
    if (i < 0 || j < 0) continue;
    if (i < j) return p.slice(i, j + 1);
    return p.slice(j, i + 1).reverse();
  }
  throw new Error(`route ${route}: no weekday pattern contains ${from} and ${to}. Stop and check the GTFS data.`);
}

// ---------- ridership ----------

const ridershipFile = `${RAW}/ridership-2024-10-week.json`;
if (!existsSync(ridershipFile)) throw new Error(`missing ${ridershipFile}: download it first (see README, Data sources)`);
const weekly = new Map<string, number>();
for (const r of JSON.parse(readFileSync(ridershipFile, 'utf8')) as { station_complex_id: string; r: string }[]) {
  weekly.set(r.station_complex_id, Number(r.r));
}

// ---------- layout ----------

function haversine(a: StopInfo, b: StopInfo): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const la = (a.lat * Math.PI) / 180;
  const lb = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la) * Math.cos(lb) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function build(spec: LevelSpec) {
  // nodes are station complexes; one GTFS stop per complex stands for it
  const nodes = new Map<string, { id: string; name: string; gtfs: string[]; lat: number; lon: number; routes: Set<string> }>();
  const lines = spec.lines.map((l) => {
    const seq = cut(l.route, l.from, l.to);
    const ids: string[] = [];
    const dist = new Map<string, number>();
    let run = 0;
    let prevStop: StopInfo | null = null;
    for (const g of seq) {
      const s = stops.get(g);
      if (!s) throw new Error(`stop ${g} missing from the stations dataset`);
      const id = `c${s.complex}`;
      let n = nodes.get(id);
      if (!n) nodes.set(id, (n = { id, name: s.name, gtfs: [], lat: s.lat, lon: s.lon, routes: new Set() }));
      if (!n.gtfs.includes(g)) n.gtfs.push(g);
      n.routes.add(l.id);
      if (prevStop) run += haversine(prevStop, s);
      prevStop = s;
      if (!dist.has(id)) dist.set(id, run);
      if (ids[ids.length - 1] !== id) ids.push(id);
    }
    let express: string[] | undefined;
    if (l.expressRoute) {
      express = cut(l.expressRoute, l.from, l.to).map((g) => `c${stops.get(g)!.complex}`);
    }
    return { spec: l, ids, express, dist };
  });
  // line-level network: keep transfers, terminals and each line's busiest stops
  if (spec.coarse) {
    const entries = (id: string) => (weekly.get(id.slice(1)) ?? 0) / 5;
    const keep = new Set<string>();
    for (const n of nodes.values()) if (n.routes.size >= 2) keep.add(n.id);
    for (const l of lines) {
      keep.add(l.ids[0]);
      keep.add(l.ids[l.ids.length - 1]);
      [...l.ids].sort((a, b) => entries(b) - entries(a)).slice(0, spec.coarse.topPerLine).forEach((id) => keep.add(id));
    }
    for (const l of lines) l.ids = l.ids.filter((id) => keep.has(id));
    for (const id of [...nodes.keys()]) if (!keep.has(id)) nodes.delete(id);
  }
  // a complex's position: the first stop's coordinates (complexes are compact)
  // project to meters, rotate, then fit to the board
  const lat0 = [...nodes.values()].reduce((a, n) => a + n.lat, 0) / nodes.size;
  const lon0 = [...nodes.values()].reduce((a, n) => a + n.lon, 0) / nodes.size;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110540;
  const th = ((spec.rotate ?? 0) * Math.PI) / 180;
  const pos = new Map<string, { x: number; y: number }>();
  for (const n of nodes.values()) {
    const x = (n.lon - lon0) * kx;
    const y = -(n.lat - lat0) * ky;
    pos.set(n.id, { x: x * Math.cos(th) - y * Math.sin(th), y: x * Math.sin(th) + y * Math.cos(th) });
  }
  // even out crowded stretches: move each station toward an even spacing along its line
  if (spec.respace) {
    for (const { ids } of lines) {
      const pts = ids.map((id) => pos.get(id)!);
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      const total = cum[cum.length - 1];
      const target = cum.map((c, i) => (1 - spec.respace!) * c + spec.respace! * (total * i) / (pts.length - 1));
      const orig = pts.map((p) => ({ ...p }));
      const at = (d: number) => {
        let k = 1;
        while (k < cum.length - 1 && cum[k] < d) k++;
        const f = (d - cum[k - 1]) / (cum[k] - cum[k - 1] || 1);
        return { x: orig[k - 1].x + (orig[k].x - orig[k - 1].x) * f, y: orig[k - 1].y + (orig[k].y - orig[k - 1].y) * f };
      };
      ids.forEach((id, i) => pos.set(id, at(target[i])));
    }
  }
  // octilinear snap for single-line levels: each hop keeps its length, angle rounds to 45 degrees
  if (spec.octilinear && lines.length === 1) {
    const ids = lines[0].ids;
    const src = ids.map((id) => ({ ...pos.get(id)! }));
    let cur = { ...src[0] };
    pos.set(ids[0], cur);
    for (let i = 1; i < ids.length; i++) {
      const dx = src[i].x - src[i - 1].x;
      const dy = src[i].y - src[i - 1].y;
      const L = Math.hypot(dx, dy);
      const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      cur = { x: cur.x + Math.cos(a) * L, y: cur.y + Math.sin(a) * L };
      pos.set(ids[i], cur);
    }
  }
  // schematic layouts replace geography: a model-board snake, or hand-placed coordinates
  if (spec.snake) {
    const ids = lines[0].ids;
    const rows = spec.snake;
    const per = Math.ceil(ids.length / rows);
    const [sx0, sy0, sx1, sy1] = spec.box;
    const dx = (sx1 - sx0) / (per - 1);
    const dy = rows > 1 ? (sy1 - sy0) / (rows - 1) : 0;
    ids.forEach((id, i) => {
      const r = Math.floor(i / per);
      const c = i % per;
      const x = r % 2 === 0 ? sx0 + c * dx : sx1 - c * dx;
      pos.set(id, { x: Math.round(x), y: Math.round(sy0 + r * dy) });
    });
  }
  if (spec.coords) {
    for (const [id, xy] of Object.entries(spec.coords)) {
      if (!nodes.has(id)) throw new Error(`${spec.id}: coords for unknown station ${id}`);
      pos.set(id, { x: xy[0], y: xy[1] });
    }
    const missing = [...nodes.keys()].filter((id) => !(id in spec.coords!));
    if (missing.length) throw new Error(`${spec.id}: no coords for ${missing.join(', ')}`);
  }
  const fixed = !!(spec.snake || spec.coords);
  const [bx0, by0, bx1, by1] = spec.box;
  const xs = [...pos.values()].map((p) => p.x);
  const ys = [...pos.values()].map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const sc = Math.min((bx1 - bx0) / (maxX - minX || 1), (by1 - by0) / (maxY - minY || 1));
  const offX = bx0 + ((bx1 - bx0) - (maxX - minX) * sc) / 2;
  const offY = by0 + ((by1 - by0) - (maxY - minY) * sc) / 2;
  if (!fixed) for (const [id, p] of pos) pos.set(id, { x: Math.round(offX + (p.x - minX) * sc), y: Math.round(offY + (p.y - minY) * sc) });

  // demand: weekday entries per complex -> riders per second at the peak hour, scaled for play
  const entries = (id: string) => (weekly.get(id.slice(1)) ?? 0) / 5;
  // two complexes with the same name (14 St, 34 St-Penn Station): add their lines
  const nameCount = new Map<string, number>();
  for (const n of nodes.values()) nameCount.set(n.name, (nameCount.get(n.name) ?? 0) + 1);
  for (const n of nodes.values()) if (nameCount.get(n.name)! > 1) n.name = `${n.name} (${[...n.routes].join(' ')})`;
  const stations = [...nodes.values()].map((n) => {
    const daily = entries(n.id);
    const over = spec.overrides?.[n.id] ?? {};
    return {
      id: n.id,
      name: n.name,
      gtfs: n.gtfs,
      routes: [...n.routes],
      weekdayEntries: Math.round(daily),
      x: pos.get(n.id)!.x,
      y: pos.get(n.id)!.y,
      ...over,
    };
  });
  const segments: { a: string; b: string; length: number }[] = [];
  const seen = new Set<string>();
  for (const { ids, express } of lines) {
    for (const seq of [ids, express ?? []]) {
      for (let i = 1; i < seq.length; i++) {
        const k = [seq[i - 1], seq[i]].sort().join('|');
        if (seen.has(k)) continue;
        seen.add(k);
        const a = nodes.get(seq[i - 1])!;
        const b = nodes.get(seq[i])!;
        const sa = stops.get(a.gtfs[0])!;
        const sb = stops.get(b.gtfs[0])!;
        // distance along the route when known, else straight line plus a curve allowance
        const owner = lines.find((l) => l.dist.has(a.id) && l.dist.has(b.id));
        const along = owner ? Math.abs(owner.dist.get(b.id)! - owner.dist.get(a.id)!) : 0;
        segments.push({ a: a.id, b: b.id, length: Math.max(300, Math.round(along > 0 ? along : haversine(sa, sb) * 1.12)) });
      }
    }
  }
  const out = {
    generated: 'scripts/build-data.ts from MTA open data. Do not edit by hand; edit scripts/level-specs.ts.',
    sources: ['data.ny.gov 39hk-dx4f MTA Subway Stations', 'MTA GTFS static subway feed', 'data.ny.gov wujg-7c2s MTA Subway Hourly Ridership, weekdays 2024-10-07 to 2024-10-11'],
    stations,
    lines: lines.map(({ spec: l, ids, express }) => ({ id: l.id, route: l.route, stations: ids, expressStops: express })),
    segments,
  };
  writeFileSync(`data/levels/${spec.id}.stations.json`, JSON.stringify(out, null, 1) + '\n');
  console.log(`${spec.id}: ${stations.length} stations, ${lines.length} lines, ${segments.length} segments`);
}

for (const spec of LEVEL_SPECS) build(spec);
