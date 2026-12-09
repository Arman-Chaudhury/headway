// Custom vector icons, one stroke style: 2.5 px lines on a 24 unit grid, square corners,
// no fills except small solid markers. Drawn into a Graphics object at any size.

import Phaser from 'phaser';

export type IconName =
  | 'pause' | 'play' | 'ff2' | 'ff4' | 'train' | 'longer' | 'turnstile' | 'stairs' | 'platform'
  | 'controller' | 'signal' | 'express' | 'bus' | 'hold' | 'shortturn' | 'skip' | 'coin'
  | 'rider' | 'warn' | 'closed' | 'clock' | 'gear' | 'back' | 'check' | 'lock' | 'chart' | 'lost' | 'served';

type Pt = [number, number];

export function drawIcon(g: Phaser.GameObjects.Graphics, name: IconName, cx: number, cy: number, size: number, color: number, alpha = 1): void {
  const s = size / 24;
  const X = (v: number) => cx + (v - 12) * s;
  const Y = (v: number) => cy + (v - 12) * s;
  const lw = Math.max(1.5, 2.5 * s);
  g.lineStyle(lw, color, alpha);
  const line = (...pts: Pt[]) => {
    g.beginPath();
    g.moveTo(X(pts[0][0]), Y(pts[0][1]));
    for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Y(pts[i][1]));
    g.strokePath();
  };
  const closed = (...pts: Pt[]) => {
    g.beginPath();
    g.moveTo(X(pts[0][0]), Y(pts[0][1]));
    for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Y(pts[i][1]));
    g.closePath();
    g.strokePath();
  };
  const dot = (x: number, y: number, r = 1.6) => {
    g.fillStyle(color, alpha);
    g.fillCircle(X(x), Y(y), r * s);
  };
  const ring = (x: number, y: number, r: number) => g.strokeCircle(X(x), Y(y), r * s);
  const arc = (x: number, y: number, r: number, a0: number, a1: number) => {
    g.beginPath();
    g.arc(X(x), Y(y), r * s, Phaser.Math.DegToRad(a0), Phaser.Math.DegToRad(a1), false);
    g.strokePath();
  };
  const tri = (pts: Pt[]) => {
    g.fillStyle(color, alpha);
    g.fillTriangle(X(pts[0][0]), Y(pts[0][1]), X(pts[1][0]), Y(pts[1][1]), X(pts[2][0]), Y(pts[2][1]));
  };

  switch (name) {
    case 'pause':
      line([8, 5], [8, 19]);
      line([16, 5], [16, 19]);
      break;
    case 'play':
      closed([7, 5], [19, 12], [7, 19]);
      break;
    case 'ff2':
      closed([3, 6], [11, 12], [3, 18]);
      closed([12, 6], [20, 12], [12, 18]);
      break;
    case 'ff4':
      closed([1, 7], [6, 12], [1, 17]);
      closed([7, 7], [12, 12], [7, 17]);
      closed([13, 7], [18, 12], [13, 17]);
      line([20, 7], [20, 17]);
      break;
    case 'train':
      closed([5, 3], [19, 3], [19, 17], [5, 17]);
      line([5, 9], [19, 9]);
      dot(8.5, 13.5);
      dot(15.5, 13.5);
      line([7, 17], [4, 21]);
      line([17, 17], [20, 21]);
      break;
    case 'longer':
      closed([2, 8], [9, 8], [9, 16], [2, 16]);
      closed([10.5, 8], [17.5, 8], [17.5, 16], [10.5, 16]);
      line([19, 12], [23, 12]);
      line([21, 10], [21, 14]);
      break;
    case 'turnstile':
      line([4, 20], [4, 8], [10, 8], [10, 20]);
      line([10, 11], [20, 11]);
      line([10, 11], [17, 5]);
      line([10, 11], [17, 17]);
      break;
    case 'stairs':
      line([3, 20], [8, 20], [8, 15], [13, 15], [13, 10], [18, 10], [18, 5], [22, 5]);
      line([3, 20], [3, 23]);
      break;
    case 'platform':
      closed([2, 13], [22, 13], [22, 17], [2, 17]);
      line([2, 21], [22, 21]);
      dot(6, 9);
      dot(10, 9);
      dot(14, 9);
      line([18, 7], [22, 7]);
      line([20, 5], [22, 7], [20, 9]);
      break;
    case 'controller':
      ring(9, 6, 2.6);
      line([9, 9], [9, 16]);
      line([9, 16], [6, 22]);
      line([9, 16], [12, 22]);
      line([9, 11], [15, 9]);
      line([15, 9], [15, 3]);
      closed([15, 3], [21, 4.5], [15, 6]);
      break;
    case 'signal':
      closed([8, 2], [16, 2], [16, 18], [8, 18]);
      ring(12, 6.5, 2);
      ring(12, 13, 2);
      line([12, 18], [12, 23]);
      line([8, 23], [16, 23]);
      break;
    case 'express':
      closed([12, 2], [22, 12], [12, 22], [2, 12]);
      line([7, 12], [16, 12]);
      line([13, 9], [16, 12], [13, 15]);
      break;
    case 'bus':
      closed([3, 4], [21, 4], [21, 18], [3, 18]);
      line([3, 11], [21, 11]);
      line([12, 4], [12, 11]);
      dot(7, 21, 2);
      dot(17, 21, 2);
      break;
    case 'hold':
      ring(12, 13, 8.5);
      line([12, 8], [12, 13], [16, 15]);
      line([9, 2], [15, 2]);
      break;
    case 'shortturn':
      line([6, 21], [6, 9]);
      arc(12, 9, 6, 180, 360);
      line([18, 9], [18, 17]);
      line([14.5, 13.5], [18, 17], [21.5, 13.5]);
      break;
    case 'skip':
      line([2, 17], [22, 17]);
      ring(12, 17, 2.2);
      arc(12, 15, 8, 200, 340);
      line([17, 8.5], [19.6, 12.4], [15.4, 13.4]);
      break;
    case 'coin':
      ring(12, 12, 9);
      line([15, 8], [10, 8], [9, 9.5], [9, 11], [10, 12], [14, 12], [15, 13], [15, 14.5], [14, 16], [9, 16]);
      line([12, 5.5], [12, 18.5]);
      break;
    case 'rider':
      ring(12, 6, 3);
      line([6, 21], [6, 15], [9, 11], [15, 11], [18, 15], [18, 21]);
      break;
    case 'served':
      ring(12, 6, 3);
      line([6, 21], [6, 15], [9, 11], [15, 11], [18, 15], [18, 21]);
      line([14, 18], [17, 21], [23, 14]);
      break;
    case 'lost':
      ring(10, 6, 3);
      line([4, 21], [4, 15], [7, 11], [13, 11], [16, 15]);
      line([17, 16], [23, 22]);
      line([23, 16], [17, 22]);
      break;
    case 'warn':
      closed([12, 3], [22, 20], [2, 20]);
      line([12, 9], [12, 14]);
      dot(12, 17);
      break;
    case 'closed':
      closed([4, 4], [20, 4], [20, 20], [4, 20]);
      line([4, 4], [20, 20]);
      break;
    case 'clock':
      ring(12, 12, 9);
      line([12, 6], [12, 12], [16, 14]);
      break;
    case 'gear': {
      ring(12, 12, 4);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        line([12 + Math.cos(a) * 6.5, 12 + Math.sin(a) * 6.5], [12 + Math.cos(a) * 10, 12 + Math.sin(a) * 10]);
      }
      ring(12, 12, 6.5);
      break;
    }
    case 'back':
      line([20, 12], [5, 12]);
      line([11, 6], [5, 12], [11, 18]);
      break;
    case 'check':
      line([4, 13], [10, 19], [20, 5]);
      break;
    case 'lock':
      closed([5, 11], [19, 11], [19, 21], [5, 21]);
      arc(12, 11, 5, 180, 360);
      dot(12, 16);
      break;
    case 'chart':
      line([3, 3], [3, 21], [21, 21]);
      line([6, 16], [11, 10], [14, 13], [20, 6]);
      tri([[20, 6], [16.5, 6.5], [19.5, 9.5]]);
      break;
  }
}
