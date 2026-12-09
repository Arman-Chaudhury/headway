// Which real routes each level uses, cut between GTFS stop IDs, and how to lay them out.
// build-data.ts turns these into data/levels/<id>.stations.json.

export interface LineSpec {
  /** Line id used in the game (also the label). */
  id: string;
  /** GTFS route_id whose weekday stop pattern is used. */
  route: string;
  from: string;
  to: string;
  /** GTFS route whose pattern gives the express stops (for example 7X). */
  expressRoute?: string;
}

export interface LevelSpec {
  id: string;
  lines: LineSpec[];
  /** Map rectangle on the 1920x1080 board: x0, y0, x1, y1. */
  box: [number, number, number, number];
  /** Degrees to rotate the geography before fitting (29 squares up the Manhattan grid). */
  rotate?: number;
  /** 0..1, how far to pull stations toward even spacing along each line. */
  respace?: number;
  /** Snap every hop to a multiple of 45 degrees (single-line levels). */
  octilinear?: boolean;
  /** Lay a single line out as a model-board snake with this many rows inside box. */
  snake?: number;
  /** Hand-placed schematic coordinates by station complex id (c###). */
  coords?: Record<string, [number, number]>;
  overrides?: Record<string, Record<string, unknown>>;
  /** Line-level network: keep transfers, terminals and the top stations per line. */
  coarse?: { topPerLine: number };
}

export const LEVEL_SPECS: LevelSpec[] = [
  {
    // 24 stations, 8 Av to Canarsie, folded into two rows like a model board
    id: '02-l',
    lines: [{ id: 'L', route: 'L', from: 'L01', to: 'L29' }],
    box: [150, 330, 1250, 700],
    snake: 2,
  },
  {
    // 22 stations, Hudson Yards to Flushing, with the 7X express stop pattern
    id: '03-7',
    lines: [{ id: '7', route: '7', from: '726', to: '701', expressRoute: '7X' }],
    box: [150, 330, 1250, 700],
    snake: 2,
  },
  {
    // Times Sq-42 St complex and its neighbours, north up
    id: '04-tsq',
    lines: [
      { id: '1', route: '1', from: '125', to: '129' },
      { id: 'R', route: 'R', from: 'R14', to: 'R18' },
      { id: '7', route: '7', from: '726', to: '721' },
      { id: 'S', route: 'GS', from: '902', to: '901' },
      { id: 'C', route: 'C', from: 'A24', to: 'A30' },
    ],
    box: [200, 190, 1300, 840],
    coords: {
      c614: [600, 290], // 59 St-Columbus Circle (1, C)
      c316: [680, 410], // 50 St (1)
      c162: [520, 410], // 50 St (C)
      c611: [600, 530], // Times Sq-42 St
      c318: [680, 650], // 34 St-Penn Station (1)
      c319: [680, 780], // 28 St (1)
      c164: [520, 650], // 34 St-Penn Station (C)
      c165: [520, 780], // 23 St (C)
      c9: [860, 290], // 57 St-7 Av (R)
      c10: [780, 410], // 49 St (R)
      c607: [840, 650], // 34 St-Herald Sq (R)
      c13: [900, 780], // 28 St (R)
      c471: [300, 530], // 34 St-Hudson Yards (7)
      c609: [880, 530], // 5 Av (7)
      c610: [1080, 530], // Grand Central-42 St
      c464: [1300, 530], // Vernon Blvd-Jackson Av (7)
    },
  },
  {
    // Queens Boulevard: E and F share the express tracks, M and R the locals
    id: '05-qbl',
    lines: [
      { id: 'E', route: 'E', from: 'G08', to: 'F11' },
      { id: 'F', route: 'F', from: 'G08', to: 'F11' },
      { id: 'M', route: 'M', from: 'G08', to: 'B08' },
      { id: 'R', route: 'R', from: 'G08', to: 'R11' },
    ],
    box: [130, 220, 1370, 800],
    coords: {
      c261: [1271, 640], // Forest Hills-71 Av
      c262: [1186, 640],
      c263: [1101, 640],
      c264: [1017, 640],
      c265: [932, 640],
      c266: [848, 640],
      c616: [763, 640], // Jackson Hts-Roosevelt Av
      c268: [678, 640],
      c269: [594, 640],
      c270: [509, 640],
      c271: [425, 640],
      c272: [340, 640], // 36 St
      c273: [300, 450], // Queens Plaza
      c606: [300, 300], // Court Sq-23 St
      c612: [150, 300], // Lexington Av/53 St
      c613: [150, 450], // Lexington Av/59 St
      c221: [280, 780], // 21 St-Queensbridge
      c222: [215, 780], // Roosevelt Island
      c223: [150, 780], // Lexington Av/63 St
    },
  },
  {
    // the whole system at line level: six trunk routes, transfers and busiest stops only
    id: '06-system',
    lines: [
      { id: '1', route: '1', from: '101', to: '142' },
      { id: '4', route: '4', from: '401', to: '250' },
      { id: 'A', route: 'A', from: 'A02', to: 'A55' },
      { id: 'E', route: 'E', from: 'G05', to: 'E01' },
      { id: '7', route: '7', from: '726', to: '701' },
      { id: 'L', route: 'L', from: 'L01', to: 'L29' },
    ],
    box: [140, 150, 1360, 900],
    coarse: { topPerLine: 3 },
    coords: {
      c143: [290, 259],
      c293: [570, 259],
      c378: [860, 259],
      c605: [430, 319],
      c614: [430, 383],
      c471: [200, 448],
      c611: [430, 448],
      c610: [860, 448],
      c606: [1000, 379],
      c616: [1150, 379],
      c447: [1310, 379],
      c278: [1250, 517],
      c164: [360, 525],
      c318: [530, 525],
      c618: [360, 603],
      c601: [530, 603],
      c602: [860, 603],
      c167: [360, 667],
      c169: [360, 723],
      c624: [360, 779],
      c635: [530, 826],
      c628: [690, 779],
      c345: [900, 830],
      c621: [1070, 714],
      c188: [1290, 775],
      c138: [1150, 830],
    },
  },
];
