// Helpers that turn simple station lists into engine definitions.

import type { LineDef, PathNode, Shape } from './types';

export interface SimpleLineOpts {
  id: string;
  label?: string;
  color?: number;
  shape?: Shape;
  stations: string[];
  /** Stations the express pattern stops at (must include both ends). */
  expressStops?: string[];
  /** If true, express trains use their own track between express stops. */
  expressTrack?: boolean;
  fleet?: number;
  cars?: number;
  capPerCar?: number;
  turnback?: number;
  dwellBase?: number;
  dwellPerBoard?: number;
  dwellPerAlight?: number;
  dwellMax?: number;
  accel?: number;
  decel?: number;
  vmax?: number;
  headway?: number;
  dispatch?: 'even' | 'exp';
  /** Track names for direction 0 and 1 (defaults to `${id}-0`, `${id}-1`). */
  tracks?: [string, string];
  drawOffset?: number;
}

export function simpleLine(o: SimpleLineOpts): LineDef {
  const tracks = o.tracks ?? [`${o.id}-0`, `${o.id}-1`];
  const fwd = o.stations;
  const rev = [...fwd].reverse();
  const local = (seq: string[], track: string): PathNode[] => seq.map((node) => ({ node, track, stop: true }));
  const paths: [PathNode[], PathNode[]] = [local(fwd, tracks[0]), local(rev, tracks[1])];
  let expressPaths: [PathNode[], PathNode[]] | undefined;
  if (o.expressStops) {
    const xs = new Set(o.expressStops);
    const mk = (seq: string[], track: string, xtrack: string): PathNode[] => {
      if (!o.expressTrack) return seq.map((node) => ({ node, track, stop: xs.has(node) }));
      // on its own track the express only visits express stations
      return seq.filter((n) => xs.has(n)).map((node) => ({ node, track: xtrack, stop: true }));
    };
    expressPaths = [mk(fwd, tracks[0], `${o.id}X-0`), mk(rev, tracks[1], `${o.id}X-1`)];
  }
  return {
    id: o.id,
    label: o.label ?? o.id,
    color: o.color ?? 0x5ad1ff,
    shape: o.shape ?? 'circle',
    fleet: o.fleet ?? 6,
    cars: o.cars ?? 8,
    capPerCar: o.capPerCar ?? 145,
    paths,
    expressPaths,
    expressEvery: 0,
    turnback: o.turnback ?? 120,
    dwellBase: o.dwellBase ?? 25,
    dwellPerBoard: o.dwellPerBoard ?? 0.06,
    dwellPerAlight: o.dwellPerAlight ?? 0.04,
    dwellMax: o.dwellMax ?? 120,
    accel: o.accel ?? 1.1,
    decel: o.decel ?? 1.2,
    vmax: o.vmax ?? 18,
    headway: o.headway,
    dispatch: o.dispatch,
    drawOffset: o.drawOffset,
  };
}
