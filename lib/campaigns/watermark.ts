// The "KAIZORA · PREVIEW" watermark brands see on work they haven't paid
// for yet.
//
// Drawn as stroked paths rather than text: sharp renders SVG with librsvg,
// which needs installed fonts to draw <text>, and a server container may
// have none. Paths render the same everywhere. The same overlay goes on
// photos (composited by sharp) and on video (a PNG ffmpeg overlays).
//
// Pure — the node:test suite loads this file directly.

// Glyphs on a 6 × 10 grid, y pointing down.
const GLYPHS: Record<string, string> = {
  K: "M0 0V10M6 0L0 6M2 4L6 10",
  A: "M0 10L3 0L6 10M1.2 6.2H4.8",
  I: "M3 0V10M1 0H5M1 10H5",
  Z: "M0 0H6L0 10H6",
  O: "M3 0C6.6 0 6.6 10 3 10C-0.6 10 -0.6 0 3 0Z",
  R: "M0 10V0H4C6.6 0 6.6 5 4 5H0M3.2 5L6 10",
  P: "M0 10V0H4C6.6 0 6.6 5 4 5H0",
  E: "M6 0H0V10H6M0 5H4.5",
  V: "M0 0L3 10L6 0",
  W: "M0 0L1.5 10L3 3.5L4.5 10L6 0",
  "·": "M2.4 5A0.6 0.6 0 1 0 3.6 5A0.6 0.6 0 1 0 2.4 5Z",
};

const GLYPH_WIDTH = 6;
const LETTER_GAP = 3;
const SPACE_WIDTH = 5;

export const WATERMARK_TEXT = "KAIZORA · PREVIEW";

/** The text as one path, in glyph units, and how wide it is. */
export function textPath(text: string): { d: string; width: number } {
  let x = 0;
  const parts: string[] = [];
  for (const char of text.toUpperCase()) {
    if (char === " ") {
      x += SPACE_WIDTH;
      continue;
    }
    const glyph = GLYPHS[char];
    if (!glyph) continue;
    parts.push(translatePath(glyph, x));
    x += GLYPH_WIDTH + LETTER_GAP;
  }
  return { d: parts.join(""), width: Math.max(0, x - LETTER_GAP) };
}

/** Shift every absolute x in a path made of M/L/H/V/C/A/Z commands. */
function translatePath(d: string, dx: number): string {
  const tokens = d.match(/[MLHVCAZ]|-?\d*\.?\d+/g) ?? [];
  const out: string[] = [];
  let command = "";
  let index = 0;
  for (const token of tokens) {
    if (/^[MLHVCAZ]$/.test(token)) {
      command = token;
      index = 0;
      out.push(token);
      continue;
    }
    const value = Number(token);
    let shifted = value;
    if (command === "H") shifted = value + dx;
    else if (command === "M" || command === "L" || command === "C") shifted = index % 2 === 0 ? value + dx : value;
    // Arcs: rx ry rotation large-arc sweep x y — only x moves.
    else if (command === "A") shifted = index % 7 === 5 ? value + dx : value;
    out.push(String(round(shifted)));
    index += 1;
  }
  return out.join(" ").replace(/ ([MLHVCAZ])/g, "$1").replace(/([MLHVCAZ]) /g, "$1");
}

/**
 * A full-frame SVG overlay: the watermark tiled diagonally across a canvas
 * of this size, light strokes with a dark edge so it reads on any picture.
 */
export function watermarkSvg(width: number, height: number, text = WATERMARK_TEXT): string {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const letterHeight = Math.max(14, Math.round(Math.min(w, h) * 0.035));
  const unit = letterHeight / 10;
  const { d, width: textUnits } = textPath(text);
  const textWidth = textUnits * unit;
  const columnStep = textWidth + letterHeight * 3;
  const rowStep = letterHeight * 4.5;

  // Cover the canvas even after rotating the grid by 30°.
  const diagonal = Math.ceil(Math.sqrt(w * w + h * h));
  const rows = Math.ceil(diagonal / rowStep) + 2;
  const columns = Math.ceil(diagonal / columnStep) + 2;
  const startX = (w - diagonal) / 2 - columnStep;
  const startY = (h - diagonal) / 2 - rowStep;

  const uses: string[] = [];
  for (let row = 0; row < rows; row += 1) {
    // Stagger alternate rows so the pattern doesn't line up into stripes.
    const offset = row % 2 === 0 ? 0 : columnStep / 2;
    for (let column = 0; column < columns; column += 1) {
      const x = round(startX + offset + column * columnStep);
      const y = round(startY + row * rowStep);
      // xlink:href rather than href: older librsvg builds only know the SVG 1.1 form.
      uses.push(`<use xlink:href="#wm" transform="translate(${x} ${y}) scale(${round(unit)})"/>`);
    }
  }

  // In glyph units: <use> scales the strokes with the letters.
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    "<defs>",
    `<g id="wm" fill="none" stroke-linecap="round" stroke-linejoin="round">`,
    `<path d="${d}" stroke="rgba(0,0,0,0.30)" stroke-width="2.4"/>`,
    `<path d="${d}" stroke="rgba(255,255,255,0.55)" stroke-width="1.2"/>`,
    "</g>",
    "</defs>",
    `<g transform="rotate(-30 ${round(w / 2)} ${round(h / 2)})">`,
    ...uses,
    "</g>",
    "</svg>",
  ].join("");
}

/** Preview size: the long edge capped, both sides even (video encoders need that). */
export function previewSize(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longEdge = Math.max(width, height);
  const scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
  return {
    width: Math.max(2, Math.round((width * scale) / 2) * 2),
    height: Math.max(2, Math.round((height * scale) / 2) * 2),
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
