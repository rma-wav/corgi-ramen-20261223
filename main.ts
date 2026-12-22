// Corgi Astronaut Slurping Ramen in Zero Gravity
// One original picture, drawn entirely from code: a signed-distance-field
// rasterizer over a 1024x1024 framebuffer plus a hand-written PNG encoder
// (node:zlib only, zero dependencies, deterministic output).

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const W = 1024;
const H = 1024;
const px = new Float32Array(W * H * 3);

type RGB = [number, number, number];
const rgb = (hex: number): RGB => [
  ((hex >> 16) & 255) / 255,
  ((hex >> 8) & 255) / 255,
  (hex & 255) / 255,
];
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Deterministic PRNG so stars and droplets land in the same place every run.
let seed = 20261223;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

function blend(x: number, y: number, c: RGB, alpha: number) {
  if (x < 0 || y < 0 || x >= W || y >= H || alpha <= 0) return;
  const i = (y * W + x) * 3;
  px[i] += (c[0] - px[i]) * alpha;
  px[i + 1] += (c[1] - px[i + 1]) * alpha;
  px[i + 2] += (c[2] - px[i + 2]) * alpha;
}

// Paint every pixel whose SDF value passes, with 1px anti-aliased edge.
// sdf(x,y) < 0 means inside. color may vary per pixel.
function paint(
  box: [number, number, number, number],
  sdf: (x: number, y: number) => number,
  color: RGB | ((x: number, y: number) => RGB),
  alpha = 1,
) {
  const [x0, y0, x1, y1] = box;
  for (let y = Math.max(0, y0 | 0); y <= Math.min(H - 1, y1 | 0); y++) {
    for (let x = Math.max(0, x0 | 0); x <= Math.min(W - 1, x1 | 0); x++) {
      const d = sdf(x + 0.5, y + 0.5);
      const cov = clamp01(0.5 - d) * alpha;
      if (cov > 0) blend(x, y, typeof color === "function" ? color(x, y) : color, cov);
    }
  }
}

const circle =
  (cx: number, cy: number, r: number) =>
  (x: number, y: number) =>
    Math.hypot(x - cx, y - cy) - r;

// Rotated ellipse SDF (approximate, fine for soft cartoon shapes).
function ellipse(cx: number, cy: number, rx: number, ry: number, rot = 0) {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return (x: number, y: number) => {
    const dx = x - cx;
    const dy = y - cy;
    const lx = (dx * c + dy * s) / rx;
    const ly = (-dx * s + dy * c) / ry;
    return (Math.hypot(lx, ly) - 1) * Math.min(rx, ry);
  };
}

// Capsule / thick line segment.
function capsule(ax: number, ay: number, bx: number, by: number, r: number) {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  return (x: number, y: number) => {
    let t = len2 === 0 ? 0 : ((x - ax) * vx + (y - ay) * vy) / len2;
    t = clamp01(t);
    return Math.hypot(x - (ax + vx * t), y - (ay + vy * t)) - r;
  };
}

// Rounded box, optionally rotated.
function rbox(cx: number, cy: number, hw: number, hh: number, r: number, rot = 0) {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return (x: number, y: number) => {
    const dx = x - cx;
    const dy = y - cy;
    const lx = Math.abs(dx * c + dy * s) - (hw - r);
    const ly = Math.abs(-dx * s + dy * c) - (hh - r);
    const ox = Math.max(lx, 0);
    const oy = Math.max(ly, 0);
    return Math.hypot(ox, oy) + Math.min(Math.max(lx, ly), 0) - r;
  };
}

const union = (...fs: Array<(x: number, y: number) => number>) =>
  (x: number, y: number) => Math.min(...fs.map((f) => f(x, y)));
const inter = (a: (x: number, y: number) => number, b: (x: number, y: number) => number) =>
  (x: number, y: number) => Math.max(a(x, y), b(x, y));
const ring = (f: (x: number, y: number) => number, w: number) =>
  (x: number, y: number) => Math.abs(f(x, y)) - w / 2;

// A smooth noodle strand: quadratic bezier sampled into small capsules.
function strand(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  r: number,
  color: RGB,
  wobble = 0,
) {
  const pts: Array<[number, number]> = [];
  const N = 60;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const u = 1 - t;
    let x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0];
    let y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1];
    if (wobble > 0) {
      x += Math.sin(t * Math.PI * 5) * wobble;
      y += Math.cos(t * Math.PI * 4) * wobble * 0.6;
    }
    pts.push([x, y]);
  }
  for (let i = 0; i < N; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const m = r + 3;
    paint(
      [Math.min(ax, bx) - m, Math.min(ay, by) - m, Math.max(ax, bx) + m, Math.max(ay, by) + m],
      capsule(ax, ay, bx, by, r),
      color,
    );
  }
}

// Soft radial glow / shading blob.
function glow(cx: number, cy: number, r: number, color: RGB, strength: number) {
  paint([cx - r, cy - r, cx + r, cy + r], circle(cx, cy, r), color, 0); // bounds only
  for (let y = Math.max(0, (cy - r) | 0); y <= Math.min(H - 1, (cy + r) | 0); y++) {
    for (let x = Math.max(0, (cx - r) | 0); x <= Math.min(W - 1, (cx + r) | 0); x++) {
      const d = Math.hypot(x - cx, y - cy) / r;
      if (d < 1) blend(x, y, color, strength * (1 - d) * (1 - d));
    }
  }
}

// ---- palette ----
const INK = rgb(0x1d2438);
const WALL_A = rgb(0x27355e);
const WALL_B = rgb(0x141c38);
const SPACE = rgb(0x060b24);
const EARTH_A = rgb(0x3fa7e8);
const EARTH_B = rgb(0x1450b4);
const LAND = rgb(0x3fbf72);
const LAND_D = rgb(0x1f8f52);
const CLOUD = rgb(0xffffff);
const SUIT = rgb(0xf4f6fb);
const SUIT_SH = rgb(0xc9d2e6);
const SUIT_LINE = rgb(0x93a3c4);
const ORANGE = rgb(0xe8933c);
const ORANGE_D = rgb(0xc96f22);
const CREAM = rgb(0xfff3df);
const PINK = rgb(0xff9db1);
const RED = rgb(0xe8452c);
const NOODLE = rgb(0xffd968);
const NOODLE_D = rgb(0xf0ae3a);
const BROTH = rgb(0xf7b733);
const WOOD = rgb(0x9a5a2e);
const TEAL = rgb(0x2ec4b6);
const YELLOW = rgb(0xffc93c);

// Shape with a cartoon ink outline: paint an expanded dark copy, then fill.
function outlined(
  box: [number, number, number, number],
  sdf: (x: number, y: number) => number,
  color: RGB | ((x: number, y: number) => RGB),
  outlineW = 7,
) {
  paint(box, (x, y) => sdf(x, y) - outlineW, INK);
  paint(box, sdf, color);
}

// ---- cabin wall ----
paint([0, 0, W, H], () => -1, (_x, y) => mix(WALL_A, WALL_B, y / H));
glow(300, 240, 620, rgb(0x4a6bb5), 0.35);
// wall panel seams + rivets
for (const x of [128, 896]) paint([x - 3, 0, x + 3, H], capsule(x, 0, x, H, 2.5), rgb(0x10182f), 0.55);
for (const y of [896]) paint([0, y - 3, W, y + 3], capsule(0, y, W, y, 2.5), rgb(0x10182f), 0.55);
for (let i = 0; i < 9; i++) {
  for (const [x, y] of [[128, 70 + i * 110], [896, 70 + i * 110], [70 + i * 110, 896]] as const) {
    paint([x - 7, y - 7, x + 7, y + 7], circle(x, y, 5), rgb(0x5a6d9e));
    paint([x - 5, y - 5, x + 2, y + 2], circle(x - 1.5, y - 1.5, 2), rgb(0xaebadd));
  }
}
// soft floor shadow under the floating corgi
glow(430, 950, 340, rgb(0x05081a), 0.5);

// ---- round window with Earth ----
const WIN = { x: 700, y: 322, r: 302 };
const winSdf = circle(WIN.x, WIN.y, WIN.r);
// outer frame
outlined([WIN.x - 345, WIN.y - 345, WIN.x + 345, WIN.y + 345], circle(WIN.x, WIN.y, WIN.r + 34),
  (x, y) => mix(rgb(0xd7deee), rgb(0x7787ad), clamp01((y - WIN.y + WIN.r) / (2 * WIN.r))), 8);
paint([WIN.x - 345, WIN.y - 345, WIN.x + 345, WIN.y + 345],
  ring(circle(WIN.x, WIN.y, WIN.r + 17), 7), rgb(0x8fa0c4));
// frame bolts
for (let i = 0; i < 12; i++) {
  const a = (i / 12) * Math.PI * 2 + 0.13;
  const bx = WIN.x + Math.cos(a) * (WIN.r + 17);
  const by = WIN.y + Math.sin(a) * (WIN.r + 17);
  paint([bx - 10, by - 10, bx + 10, by + 10], circle(bx, by, 8), rgb(0x5a6d9e));
  paint([bx - 8, by - 8, bx + 2, by + 2], circle(bx - 2, by - 2, 3), rgb(0xdfe6f5));
}
// space inside
paint([WIN.x - WIN.r, WIN.y - WIN.r, WIN.x + WIN.r, WIN.y + WIN.r], winSdf,
  (x, y) => mix(rgb(0x0d1b4a), SPACE, clamp01((y - (WIN.y - WIN.r)) / (2 * WIN.r))));
// stars (clipped to window)
for (let i = 0; i < 130; i++) {
  const a = rand() * Math.PI * 2;
  const rr = Math.sqrt(rand()) * (WIN.r - 14);
  const sx = WIN.x + Math.cos(a) * rr;
  const sy = WIN.y + Math.sin(a) * rr;
  const sr = 1.2 + rand() * 2.6;
  paint([sx - 8, sy - 8, sx + 8, sy + 8], inter(circle(sx, sy, sr), winSdf),
    rand() > 0.25 ? CLOUD : rgb(0xffe9a8), 0.55 + rand() * 0.45);
  if (rand() > 0.86) {
    paint([sx - 14, sy - 3, sx + 14, sy + 3], inter(capsule(sx - 11, sy, sx + 11, sy, 1.4), winSdf), CLOUD, 0.8);
    paint([sx - 3, sy - 14, sx + 3, sy + 14], inter(capsule(sx, sy - 11, sx, sy + 11, 1.4), winSdf), CLOUD, 0.8);
  }
}
// Earth: big blue limb rising through the lower window
const EARTH = { x: 795, y: 645, r: 325 };
const earthSdf = inter(circle(EARTH.x, EARTH.y, EARTH.r), winSdf);
paint([WIN.x - WIN.r, WIN.y - WIN.r, WIN.x + WIN.r, WIN.y + WIN.r], earthSdf,
  (x, y) => mix(EARTH_A, EARTH_B, clamp01(Math.hypot(x - 640, y - 430) / 520)));
// continents (soft blobs clipped to Earth)
const blobs: Array<[number, number, number, number, number]> = [
  [620, 520, 95, 52, -0.4], [700, 565, 70, 44, 0.3], [835, 500, 88, 50, 0.5],
  [905, 575, 62, 40, -0.3], [560, 600, 58, 36, 0.2], [770, 640, 80, 42, -0.2],
];
for (const [bx, by, brx, bry, rot] of blobs) {
  paint([bx - brx - 10, by - bry - 10, bx + brx + 10, by + bry + 10],
    inter(ellipse(bx, by, brx, bry, rot), earthSdf), LAND);
  paint([bx - brx, by - bry, bx + brx, by + bry],
    inter(ellipse(bx - brx * 0.25, by - bry * 0.3, brx * 0.55, bry * 0.55, rot), earthSdf), LAND_D, 0.55);
}
// cloud swirls
for (const [bx, by, brx, bry, rot] of [
  [615, 475, 72, 15, -0.25], [845, 452, 78, 16, 0.18], [705, 615, 84, 17, -0.1],
  [915, 655, 60, 14, 0.3], [560, 560, 48, 12, 0.35], [770, 540, 56, 13, -0.2],
] as Array<[number, number, number, number, number]>) {
  paint([bx - brx - 8, by - bry - 8, bx + brx + 8, by + bry + 8],
    inter(ellipse(bx, by, brx, bry, rot), earthSdf), CLOUD, 0.88);
}
// atmosphere rim light along Earth's limb
paint([WIN.x - WIN.r, WIN.y - WIN.r, WIN.x + WIN.r, WIN.y + WIN.r],
  inter(ring(circle(EARTH.x, EARTH.y, EARTH.r - 4), 9), winSdf), rgb(0x9fdcff), 0.95);
paint([WIN.x - WIN.r, WIN.y - WIN.r, WIN.x + WIN.r, WIN.y + WIN.r],
  inter(ring(circle(EARTH.x, EARTH.y, EARTH.r + 7), 12), winSdf), rgb(0x4db8ff), 0.35);
// glass reflection streak on the window
paint([WIN.x - WIN.r, WIN.y - WIN.r, WIN.x + WIN.r, WIN.y + WIN.r],
  inter(capsule(520, 150, 700, 60, 26), winSdf), CLOUD, 0.13);
paint([WIN.x - WIN.r, WIN.y - WIN.r, WIN.x + WIN.r, WIN.y + WIN.r],
  inter(capsule(545, 205, 665, 140, 12), winSdf), CLOUD, 0.1);

// ---- corgi astronaut (floating, tilted a few degrees) ----
// life-support backpack peeking out on the left
outlined([95, 480, 300, 820], rbox(205, 650, 82, 150, 42, 0.1),
  (x, y) => mix(rgb(0xe8edf8), SUIT_SH, clamp01((y - 500) / 320)), 8);
paint([120, 520, 290, 700], rbox(205, 600, 56, 66, 24, 0.1), rgb(0xb9c6e2));
paint([150, 545, 265, 640], rbox(205, 592, 38, 40, 16, 0.1), TEAL);
for (let i = 0; i < 3; i++)
  paint([168 + i * 34, 660, 200 + i * 34, 695], circle(182 + i * 34, 676, 11),
    [RED, YELLOW, TEAL][i]);
// fluffy tail poking out of the suit
outlined([120, 700, 280, 855], circle(198, 778, 58), CREAM, 7);
paint([150, 725, 230, 800], circle(185, 758, 30), rgb(0xffe3c2));

// stubby legs + boots, kicking in zero-G
outlined([180, 790, 400, 985], capsule(320, 845, 258, 918, 52), SUIT, 8);
outlined([430, 790, 660, 985], capsule(500, 845, 572, 905, 52), SUIT, 8);
paint([200, 835, 330, 930], capsule(300, 868, 262, 912, 16), SUIT_SH, 0.7);
paint([480, 835, 610, 925], capsule(528, 862, 568, 900, 16), SUIT_SH, 0.7);
// boots
outlined([180, 888, 345, 995], ellipse(262, 942, 72, 40, 0.18), RED, 8);
outlined([505, 865, 685, 975], ellipse(595, 920, 72, 40, -0.22), RED, 8);
paint([195, 908, 335, 958], capsule(212, 924, 316, 946, 11), CLOUD, 0.9);
paint([520, 882, 675, 940], capsule(536, 928, 656, 902, 11), CLOUD, 0.9);

// suit body: big round belly
const bodySdf = ellipse(402, 722, 212, 192, -0.07);
outlined([175, 515, 630, 930], bodySdf,
  (x, y) => mix(SUIT, SUIT_SH, clamp01((y - 560) / 380) * 0.85), 9);
// belly shading + suit seams
paint([220, 700, 590, 915], inter(ellipse(402, 800, 160, 105, -0.07), bodySdf), rgb(0xe2e9f6));
paint([185, 640, 620, 760], inter(ring(ellipse(402, 722, 212, 192, -0.07), 0), bodySdf), SUIT_LINE, 0);
paint([230, 585, 580, 640], capsule(262, 618, 545, 592, 5), SUIT_LINE, 0.8);
// chest control panel
outlined([300, 640, 520, 790], rbox(410, 712, 96, 66, 26, -0.05), rgb(0x2b3a63), 7);
paint([322, 662, 500, 715], rbox(410, 688, 76, 24, 12, -0.05), rgb(0x7fe7dc));
paint([335, 672, 480, 705], capsule(348, 690, 420, 686, 6), rgb(0x0f6f66));
paint([430, 672, 490, 705], capsule(438, 688, 478, 686, 6), rgb(0x0f6f66));
const btnCols = [RED, YELLOW, TEAL, PINK, rgb(0x6ea8ff)];
for (let i = 0; i < 5; i++) {
  const bx = 348 + i * 32;
  paint([bx - 14, 724, bx + 14, 752], circle(bx, 738, 12), btnCols[i]);
  paint([bx - 10, 726, bx + 2, 738], circle(bx - 4, 733, 4), CLOUD, 0.85);
}
// mission patch: tiny Earth + bone
outlined([228, 718, 318, 808], circle(272, 762, 36), rgb(0x1d4e9e), 6);
paint([240, 730, 306, 796], circle(272, 762, 29), EARTH_A);
paint([248, 740, 290, 774], ellipse(267, 756, 16, 10, -0.4), LAND);
paint([252, 746, 294, 782], capsule(260, 769, 286, 754, 5), CLOUD);
paint([246, 753, 270, 777], circle(257, 764, 7), CLOUD);
paint([279, 741, 303, 765], circle(290, 752, 7), CLOUD);
// belt
paint([225, 800, 585, 865], inter(capsule(248, 838, 562, 812, 17), bodySdf), rgb(0x44598c));
outlined([368, 800, 448, 868], rbox(408, 833, 34, 24, 9, -0.05), YELLOW, 6);

// left arm reaching out toward a floating droplet
outlined([60, 560, 330, 760], capsule(248, 665, 152, 612, 47), SUIT, 8);
paint([120, 590, 280, 700], capsule(232, 652, 168, 616, 14), SUIT_SH, 0.7);
outlined([78, 535, 205, 660], circle(140, 596, 50), ORANGE, 7); // paw
for (const [tx, ty] of [[108, 562], [140, 550], [170, 564]] as const)
  paint([tx - 16, ty - 16, tx + 16, ty + 16], circle(tx, ty, 13), ORANGE_D, 0.55);
paint([112, 585, 172, 640], ellipse(140, 612, 24, 17, 0), PINK, 0.9); // paw pad

// right arm raised, paw gripping the chopsticks
outlined([520, 400, 760, 660], capsule(565, 625, 668, 478, 47), SUIT, 8);
paint([560, 470, 700, 640], capsule(588, 612, 662, 500, 14), SUIT_SH, 0.7);
paint([600, 520, 700, 600], capsule(618, 575, 668, 512, 20), RED, 0.9); // sleeve stripe

// ---- head inside the helmet bubble ----
const HELMET = { x: 388, y: 382, r: 238 };
// collar ring behind the head
outlined([165, 505, 615, 640], ellipse(388, 570, 192, 46, -0.03), rgb(0xaebadd), 8);
paint([200, 522, 580, 595], ellipse(388, 556, 166, 34, -0.03), rgb(0xd7deee));
// ears: tall corgi triangles (rotated ellipses), one tip flopped by zero-G
outlined([185, 140, 380, 380], ellipse(278, 258, 56, 118, -0.32), ORANGE, 8);
outlined([405, 125, 610, 370], ellipse(502, 248, 56, 118, 0.38), ORANGE, 8);
paint([220, 185, 340, 345], ellipse(286, 268, 30, 82, -0.32), PINK);
paint([450, 170, 575, 335], ellipse(496, 258, 30, 82, 0.38), PINK);
paint([215, 150, 330, 260], ellipse(262, 196, 34, 52, -0.7), ORANGE_D, 0.5);
paint([470, 140, 590, 250], ellipse(528, 188, 34, 52, 0.75), ORANGE_D, 0.5);
// face
const faceSdf = ellipse(388, 408, 162, 144, -0.03);
outlined([215, 255, 565, 565], faceSdf,
  (x, y) => mix(rgb(0xf2a54a), ORANGE, clamp01((y - 280) / 260)), 8);
// cream blaze down the middle + muzzle
paint([320, 270, 460, 520], inter(ellipse(390, 395, 52, 128, -0.02), faceSdf), CREAM);
paint([275, 420, 510, 565], inter(ellipse(392, 492, 112, 72, -0.02), faceSdf), CREAM);
paint([245, 430, 360, 540], inter(ellipse(300, 488, 52, 44, 0.3), faceSdf), CREAM, 0.9);
paint([425, 430, 545, 540], inter(ellipse(486, 488, 52, 44, -0.3), faceSdf), CREAM, 0.9);
// cheek fluff tufts
for (const [fx, fy, rot] of [[238, 452, 0.7], [540, 452, -0.7], [252, 505, 0.4], [526, 505, -0.4]] as const)
  paint([fx - 45, fy - 45, fx + 45, fy + 45], ellipse(fx, fy, 42, 24, rot), CREAM);
// blush
paint([248, 448, 345, 510], ellipse(296, 480, 42, 24, -0.15), PINK, 0.75);
paint([440, 448, 538, 510], ellipse(488, 480, 42, 24, 0.15), PINK, 0.75);
// happy raised eyebrows
strand([298, 330], [327, 308], [356, 326], 6, ORANGE_D, 0);
strand([424, 326], [453, 308], [484, 330], 6, ORANGE_D, 0);
// big shiny eyes, glancing right toward the noodles
for (const ex of [328, 456]) {
  paint([ex - 36, 350, ex + 36, 440], ellipse(ex, 396, 29, 38, 0), rgb(0x241a14));
  paint([ex - 20, 360, ex + 14, 398], circle(ex - 6, 378, 12), CLOUD);
  paint([ex + 2, 398, ex + 24, 424], circle(ex + 11, 410, 6), CLOUD, 0.9);
}
// nose
outlined([348, 428, 436, 492], ellipse(392, 458, 40, 27, 0), rgb(0x2b1d16), 5);
paint([362, 436, 402, 464], ellipse(380, 448, 15, 9, -0.4), rgb(0x8a6a58));
// open slurping mouth, tongue out
outlined([368, 488, 478, 575], ellipse(424, 528, 47, 36, 0.15), rgb(0x7c2d2d), 6);
paint([392, 518, 472, 578], ellipse(432, 548, 34, 22, 0.15), PINK);
paint([408, 528, 462, 566], capsule(420, 540, 452, 550, 5), rgb(0xe87a92));
paint([372, 492, 420, 528], ellipse(394, 508, 18, 11, 0.3), CLOUD); // tooth
// freckle dots on the muzzle
for (const [fx, fy] of [[330, 492], [352, 504], [462, 488], [446, 502]] as const)
  paint([fx - 6, fy - 6, fx + 6, fy + 6], circle(fx, fy, 3.5), ORANGE_D, 0.7);

// helmet glass over the head
paint([HELMET.x - HELMET.r - 16, HELMET.y - HELMET.r - 16, HELMET.x + HELMET.r + 16, HELMET.y + HELMET.r + 16],
  ring(circle(HELMET.x, HELMET.y, HELMET.r), 13), rgb(0xbfe3ff), 0.85);
paint([HELMET.x - HELMET.r - 16, HELMET.y - HELMET.r - 16, HELMET.x + HELMET.r + 16, HELMET.y + HELMET.r + 16],
  ring(circle(HELMET.x, HELMET.y, HELMET.r + 9), 5), rgb(0x7fb6e8), 0.8);
// glass shine arcs (upper left)
paint([180, 150, 430, 330], capsule(238, 300, 300, 196, 17), CLOUD, 0.5);
paint([215, 320, 360, 430], capsule(252, 398, 288, 338, 10), CLOUD, 0.35);
paint([300, 150, 470, 230], capsule(338, 188, 438, 172, 11), CLOUD, 0.4);
// helmet side lamp + comms bump
outlined([548, 528, 628, 592], rbox(588, 560, 34, 24, 12, 0.2), rgb(0xd7deee), 6);
paint([568, 542, 612, 580], circle(590, 560, 14), TEAL);
paint([576, 546, 596, 566], circle(584, 553, 5), CLOUD);

// ---- floating ramen cup ----
const CUP = { x: 708, y: 726 };
// cup body (slightly tilted, drifting)
outlined([565, 615, 855, 855], rbox(CUP.x, CUP.y, 128, 108, 34, -0.05),
  (x, y) => mix(CLOUD, rgb(0xf3d9c8), clamp01((y - 630) / 210)), 9);
// red label band + wave stripe
paint([580, 700, 840, 800], inter(rbox(CUP.x, 748, 128, 46, 20, -0.05),
  rbox(CUP.x, CUP.y, 128, 108, 34, -0.05)), RED);
paint([660, 712, 756, 792], ellipse(708, 756, 30, 22, 0), CREAM);
for (const [tx, ty] of [[672, 728], [696, 718], [722, 718], [744, 730]] as const)
  paint([tx - 14, ty - 14, tx + 14, ty + 14], ellipse(tx, ty, 11, 14, 0), CREAM);
paint([606, 736, 660, 762], capsule(614, 749, 652, 749, 6), CREAM, 0.9);
paint([756, 736, 812, 762], capsule(764, 749, 804, 749, 6), CREAM, 0.9);
paint([600, 792, 820, 830], capsule(632, 812, 788, 800, 9), YELLOW);
// broth surface
outlined([572, 580, 848, 685], ellipse(CUP.x, 632, 130, 42, -0.05), BROTH, 8);
paint([600, 600, 820, 665], ellipse(CUP.x - 18, 628, 96, 28, -0.05), rgb(0xffc95e));
// noodle mound + toppings in the cup
strand([622, 632], [668, 592], [716, 630], 9, NOODLE, 7);
strand([668, 640], [716, 600], [768, 636], 9, NOODLE, 7);
strand([640, 648], [706, 614], [782, 644], 8, NOODLE_D, 6);
for (const [gx, gy] of [[648, 622], [742, 618], [700, 646], [782, 632]] as const) {
  paint([gx - 14, gy - 14, gx + 14, gy + 14], circle(gx, gy, 10), LAND);
  paint([gx - 8, gy - 8, gx + 8, gy + 8], circle(gx, gy, 5), rgb(0xd8f7c8));
}
// broth droplets escaping upward in zero-G
for (const [dx, dy, dr] of [[640, 545, 13], [768, 528, 10], [712, 492, 8], [812, 585, 9]] as const) {
  outlined([dx - dr - 8, dy - dr - 8, dx + dr + 8, dy + dr + 8], circle(dx, dy, dr), BROTH, 4);
  paint([dx - dr, dy - dr, dx + 2, dy + 2], circle(dx - dr * 0.35, dy - dr * 0.35, dr * 0.32), CLOUD, 0.9);
}

// ---- noodle strands looping through zero-G into the mouth ----
// (drawn with a darker underlay so they read at thumbnail size)
const noodlePaths: Array<[[number, number], [number, number], [number, number], number]> = [
  [[616, 590], [500, 368], [434, 508], 6.5],
  [[626, 598], [528, 448], [442, 528], 6],
  [[606, 580], [472, 500], [426, 520], 5.5],
  [[634, 606], [566, 516], [452, 542], 5.5],
];
for (const [p0, p1, p2, r] of noodlePaths) strand(p0, p1, p2, r + 3, NOODLE_D, 3);
for (const [p0, p1, p2, r] of noodlePaths) strand(p0, p1, p2, r, NOODLE, 3);
// one rogue strand curling away toward the window
strand([760, 610], [860, 520], [838, 420], 12, NOODLE_D, 12);
strand([760, 610], [860, 520], [838, 420], 8, NOODLE, 12);
strand([838, 420], [812, 362], [862, 330], 11, NOODLE_D, 8);
strand([838, 420], [812, 362], [862, 330], 7, NOODLE, 8);

// ---- chopsticks + gripping paw ----
for (const [ax, ay, bx, by] of [[716, 392, 612, 592], [754, 416, 644, 600]] as const) {
  paint([Math.min(ax, bx) - 16, Math.min(ay, by) - 16, Math.max(ax, bx) + 16, Math.max(ay, by) + 16],
    capsule(ax, ay, bx, by, 11), INK);
  paint([Math.min(ax, bx) - 14, Math.min(ay, by) - 14, Math.max(ax, bx) + 14, Math.max(ay, by) + 14],
    capsule(ax, ay, bx, by, 7.5), WOOD);
  paint([Math.min(ax, bx) - 10, Math.min(ay, by) - 10, Math.max(ax, bx) + 10, Math.max(ay, by) + 10],
    capsule(ax - 3, ay + 4, bx - 3, by - 6, 2.5), rgb(0xc98a52));
}
outlined([624, 414, 722, 514], circle(673, 464, 45), ORANGE, 7); // paw over sticks
for (const [tx, ty] of [[640, 432], [676, 424], [706, 440]] as const)
  paint([tx - 17, ty - 17, tx + 17, ty + 17], circle(tx, ty, 14), ORANGE_D, 0.5);
paint([646, 458, 706, 512], ellipse(676, 486, 26, 18, 0), PINK, 0.9);

// ---- floating extras: egg half, narutomaki, chili, droplets ----
// halved boiled egg drifting by the cup
outlined([812, 712, 948, 842], ellipse(880, 778, 62, 52, 0.5), CLOUD, 7);
paint([842, 738, 922, 822], ellipse(882, 780, 38, 32, 0.5), rgb(0xffb52e));
paint([858, 750, 896, 788], circle(874, 766, 13), rgb(0xffd968));
// narutomaki slice
outlined([818, 548, 928, 658], circle(873, 603, 50), CLOUD, 7);
paint([838, 568, 910, 640], ring(circle(873, 603, 30), 13), PINK);
paint([856, 586, 892, 622], ring(circle(873, 603, 13), 10), PINK);
paint([866, 596, 882, 612], circle(873, 603, 5), PINK);
// scattered broth + water droplets
for (const [dx, dy, dr, col] of [
  [108, 520, 14, BROTH], [902, 300, 11, rgb(0x9fdcff)], [952, 470, 9, BROTH],
  [88, 760, 10, rgb(0x9fdcff)], [950, 880, 13, rgb(0x9fdcff)],
  [120, 150, 10, rgb(0x9fdcff)], [560, 920, 9, BROTH],
] as Array<[number, number, number, RGB]>) {
  outlined([dx - dr - 8, dy - dr - 8, dx + dr + 8, dy + dr + 8], circle(dx, dy, dr), col, 4);
  paint([dx - dr, dy - dr, dx + 2, dy + 2], circle(dx - dr * 0.35, dy - dr * 0.35, dr * 0.32), CLOUD, 0.95);
}
// tiny drifting stars/sparkles in the cabin air
for (const [sx, sy] of [[150, 250], [905, 160], [80, 640], [960, 700], [470, 90]] as const) {
  paint([sx - 20, sy - 6, sx + 20, sy + 6], capsule(sx - 16, sy, sx + 16, sy, 3.5), rgb(0xffe9a8), 0.9);
  paint([sx - 6, sy - 20, sx + 6, sy + 20], capsule(sx, sy - 16, sx, sy + 16, 3.5), rgb(0xffe9a8), 0.9);
}
// vignette
for (let y = 0; y < H; y += 2) {
  for (let x = 0; x < W; x += 2) {
    const d = Math.hypot(x - 512, y - 512) / 760;
    if (d > 0.72) {
      const a = Math.min(0.42, (d - 0.72) * 0.9);
      blend(x, y, rgb(0x04061a), a);
      blend(x + 1, y, rgb(0x04061a), a);
      blend(x, y + 1, rgb(0x04061a), a);
      blend(x + 1, y + 1, rgb(0x04061a), a);
    }
  }
}

// ---- hand-written PNG encoder (CRC32 + zlib deflate, filter 0 rows) ----
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePng(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  let o = 0;
  for (let y = 0; y < H; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      raw[o++] = Math.round(clamp01(px[i]) * 255);
      raw[o++] = Math.round(clamp01(px[i + 1]) * 255);
      raw[o++] = Math.round(clamp01(px[i + 2]) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
const png = encodePng();
writeFileSync(join(outDir, "entry.png"), png);
writeFileSync(join(outDir, "output.png"), png);
console.log(`wrote ${join(outDir, "entry.png")} (${png.length} bytes, ${W}x${H})`);
