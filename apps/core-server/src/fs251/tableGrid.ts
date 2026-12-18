/**
 * The ruled lines of a scanned form, found in its greyscale pixels: one byte a pixel, row by row, 0 black. Pure, so it
 * can be tested on drawn pixels without OCR.
 */

/** A greyscale page: `data[y * width + x]`. */
export interface GrayImage {
  data: Uint8Array;
  width: number;
  height: number;
}

/** A ruled line: a horizontal one lies `at` a y from x `from` to `to`; a vertical one at an x from y `from` to `to`. */
export interface RuledLine {
  at: number;
  from: number;
  to: number;
}

/** A pixel darker than this is ink. */
const INK = 140;
/** A line may break for this many pixels, as scanned lines do, and still be one line. */
const GAP = 4;

const isInk = (image: GrayImage, x: number, y: number) => image.data[y * image.width + x]! < INK;

/**
 * The angle a scan is turned by, in degrees, from -2 to 2, positive when its lines fall to the right. Each candidate
 * angle shears the ink into rows; the angle that stacks the ink into the fewest, fullest rows (ruled lines and lines of
 * text) wins. Measured on every fourth pixel.
 */
export function estimateSkew(image: GrayImage): number {
  const step = 4;
  const ink: [number, number][] = [];
  for (let y = 0; y < image.height; y += step) {
    for (let x = 0; x < image.width; x += step) if (isInk(image, x, y)) ink.push([x, y]);
  }
  let best = { angle: 0, score: -1 };
  for (let tenth = -20; tenth <= 20; tenth++) {
    const slope = Math.tan(((tenth / 10) * Math.PI) / 180);
    const rows = new Map<number, number>();
    for (const [x, y] of ink) {
      const row = Math.round((y - x * slope) / step);
      rows.set(row, (rows.get(row) ?? 0) + 1);
    }
    let score = 0;
    for (const count of rows.values()) score += count * count;
    // On a tie, as on a blank page, the smaller turn wins.
    const angle = tenth / 10;
    if (score > best.score || (score === best.score && Math.abs(angle) < Math.abs(best.angle))) best = { angle, score };
  }
  return best.angle;
}

/** Runs of ink along one row or column that reach `minLength`, allowing breaks of up to `GAP` pixels. */
function runs(length: number, inkAt: (i: number) => boolean, minLength: number): [number, number][] {
  const found: [number, number][] = [];
  let start = -1;
  let last = -1;
  for (let i = 0; i < length; i++) {
    if (!inkAt(i)) continue;
    if (start >= 0 && i - last > GAP + 1) {
      if (last - start + 1 >= minLength) found.push([start, last]);
      start = i;
    }
    if (start < 0) start = i;
    last = i;
  }
  if (start >= 0 && last - start + 1 >= minLength) found.push([start, last]);
  return found;
}

/**
 * Join runs on neighbouring rows (or columns) into one line, at their middle row: runs that overlap, or that continue
 * one another across a break of up to `join` pixels, as a scanned line breaks where its ink is faint.
 */
function merge(found: { at: number; from: number; to: number }[], near: number, join = 0): RuledLine[] {
  const lines: { first: number; last: number; from: number; to: number }[] = [];
  for (const run of found.sort((a, b) => a.at - b.at || a.from - b.from)) {
    const line = lines.find((l) => run.at - l.last <= near && run.from <= l.to + join && run.to >= l.from - join);
    if (line) {
      line.last = run.at;
      line.from = Math.min(line.from, run.from);
      line.to = Math.max(line.to, run.to);
    } else lines.push({ first: run.at, last: run.at, from: run.from, to: run.to });
  }
  return lines.map((l) => ({ at: Math.round((l.first + l.last) / 2), from: l.from, to: l.to }));
}

/** The area searched: x from `x0` to `x1`, y from `y0` to `y1`, ends excluded. */
export interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const whole = (image: GrayImage): Area => ({ x0: 0, y0: 0, x1: image.width, y1: image.height });

/** A piece of a ruled line at least this long counts; shorter runs of ink are letters and serifs. */
const MIN_PIECE = 80;
/** Pieces of one ruled line may be this far apart. */
const PIECE_GAP = 20;

/** Horizontal lines in the area at least `minLength` pixels long, top to bottom. */
export function horizontalLines(image: GrayImage, minLength: number, area: Area = whole(image)): RuledLine[] {
  const found: { at: number; from: number; to: number }[] = [];
  const piece = Math.min(minLength, MIN_PIECE);
  for (let y = area.y0; y < area.y1; y++) {
    for (const [from, to] of runs(area.x1 - area.x0, (i) => isInk(image, area.x0 + i, y), piece)) {
      found.push({ at: y, from: area.x0 + from, to: area.x0 + to });
    }
  }
  return merge(found, 3, PIECE_GAP)
    .filter((line) => line.to - line.from + 1 >= minLength)
    .sort((a, b) => a.at - b.at);
}

/** Vertical lines in the area at least `minLength` pixels long, left to right. */
export function verticalLines(image: GrayImage, minLength: number, area: Area = whole(image)): RuledLine[] {
  const found: { at: number; from: number; to: number }[] = [];
  for (let x = area.x0; x < area.x1; x++) {
    for (const [from, to] of runs(area.y1 - area.y0, (i) => isInk(image, x, area.y0 + i), minLength)) {
      found.push({ at: x, from: area.y0 + from, to: area.y0 + to });
    }
  }
  return merge(found, 3).sort((a, b) => a.at - b.at);
}

/** The share of the area's pixels that are ink. */
export function inkRatio(image: GrayImage, area: Area): number {
  let ink = 0;
  let all = 0;
  for (let y = Math.max(0, area.y0); y < Math.min(image.height, area.y1); y++) {
    for (let x = Math.max(0, area.x0); x < Math.min(image.width, area.x1); x++) {
      all++;
      if (isInk(image, x, y)) ink++;
    }
  }
  return all ? ink / all : 0;
}

/** Near a cell's edge, a row or column this much ink is a ruled line, not writing. */
const BORDER_INK = 0.6;
/** How far in from a cell's edge a ruled line is looked for. */
const BORDER_DEPTH = 8;

/**
 * Whiten what is left of the ruled lines along the edges of a cut-out cell (`width` by `height`, greyscale), so OCR
 * does not read them as "|" or "1". Returns the same buffer.
 */
export function clearBorders(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const cell: GrayImage = { data: pixels, width, height };
  const edgeRows = [...Array(Math.min(BORDER_DEPTH, height)).keys()].flatMap((i) => [i, height - 1 - i]);
  const edgeColumns = [...Array(Math.min(BORDER_DEPTH, width)).keys()].flatMap((i) => [i, width - 1 - i]);
  const lineRows = edgeRows.filter((y) => {
    let ink = 0;
    for (let x = 0; x < width; x++) if (isInk(cell, x, y)) ink++;
    return ink >= width * BORDER_INK;
  });
  const lineColumns = edgeColumns.filter((x) => {
    let ink = 0;
    for (let y = 0; y < height; y++) if (isInk(cell, x, y)) ink++;
    return ink >= height * BORDER_INK;
  });
  for (const y of lineRows) pixels.fill(255, y * width, (y + 1) * width);
  for (const x of lineColumns) for (let y = 0; y < height; y++) pixels[y * width + x] = 255;
  return pixels;
}
