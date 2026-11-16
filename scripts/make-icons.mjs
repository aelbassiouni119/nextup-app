// Generates the app icons in public/icons from one inline SVG mark.
// Run with: node scripts/make-icons.mjs
import sharp from "sharp";

const ACCENT = "#173f35";
const CITRUS = "#e6eead";

/** `inset` is the fraction of the canvas the mark occupies (maskable icons need a safe zone). */
function svg(size, inset, rounded) {
  const radius = rounded ? size * 0.22 : 0;
  const scale = (size * inset) / 100;
  const offset = (size - 100 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect width="${size}" height="${size}" rx="${radius}" fill="${ACCENT}"/>
    <g transform="translate(${offset} ${offset}) scale(${scale})" fill="none" stroke="#fff"
       stroke-width="11" stroke-linecap="round" stroke-linejoin="round">
      <path d="M26 28 L48 50 L26 72"/>
      <path d="M54 28 L76 50 L54 72" stroke="${CITRUS}"/>
    </g>
  </svg>`;
}

const icons = [
  ["icon-192.png", 192, 0.62, true],
  ["icon-512.png", 512, 0.62, true],
  ["maskable-512.png", 512, 0.46, false],
  ["apple-touch-icon.png", 180, 0.62, false],
];

for (const [name, size, inset, rounded] of icons) {
  await sharp(Buffer.from(svg(size, inset, rounded))).png().toFile(`public/icons/${name}`);
}
await sharp(Buffer.from(svg(64, 0.62, true))).png().toFile("src/app/icon.png");
console.log("icons written");
