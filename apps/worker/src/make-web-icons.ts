/**
 * Makes the website's apple-icon.png and favicon.ico from its icon.svg
 * (docs/decisions/0040). It lives here because the worker already has sharp.
 *
 *   pnpm.cmd --filter @sms/worker run make-web-icons
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const appDir = fileURLToPath(new URL('../../web/src/app/', import.meta.url));
const svg = readFileSync(appDir + 'icon.svg', 'utf8');

/** The SVG is drawn on a 64-unit grid; render it sharp at `size` pixels. */
function render(size: number, source = svg): Promise<Buffer> {
  return sharp(Buffer.from(source), { density: ((72 * size) / 64) * 4 })
    .resize(size, size)
    .png()
    .toBuffer();
}

/** An .ico file that holds PNG images, which every current browser reads. */
function ico(images: { size: number; png: Buffer }[]): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, png }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size, 0);
    e.writeUInt8(size, 1);
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    return e;
  });
  return Buffer.concat([head, ...entries, ...images.map((i) => i.png)]);
}

// iPhones round the corners themselves, so the phone icon is a full square.
const square = svg.replace('rx="14"', 'rx="0"');
writeFileSync(appDir + 'apple-icon.png', await render(180, square));
writeFileSync(
  appDir + 'favicon.ico',
  ico([
    { size: 16, png: await render(16) },
    { size: 32, png: await render(32) },
  ]),
);
console.log('apple-icon.png and favicon.ico written next to icon.svg');
