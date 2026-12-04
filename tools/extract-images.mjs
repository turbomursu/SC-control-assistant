import { readFile, writeFile } from 'node:fs/promises';

// Source SVGs and their license are retained alongside these extracted photographs.
// Each entry is an embedded image index, or { index, rotate } for an image the template draws rotated
// (rotate = degrees clockwise, as in the SVG's rotate(); the extracted file is turned upright the same way).
const selections = {
  orion: [0, 1], 'orion-shaker': [0, 1], mfd: [0], icp: [0],
  'orion-throttle': [{ index: 2, rotate: 270 }, { index: 0, rotate: 270 }, { index: 1, rotate: 270 }],
};

let browser = null;
// Rotating needs an image decoder; the installed Edge (also used by the tests) provides one.
async function rotate(dataUrl, degrees) {
  if (!browser) browser = await (await import('@playwright/test')).chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage();
  try {
    const png = await page.evaluate(async ([url, degrees]) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const turn = degrees % 180 !== 0;
      const canvas = document.createElement('canvas');
      canvas.width = turn ? img.naturalHeight : img.naturalWidth;
      canvas.height = turn ? img.naturalWidth : img.naturalHeight;
      const context = canvas.getContext('2d');
      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate(degrees * Math.PI / 180);
      context.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      return canvas.toDataURL('image/png').split(',')[1];
    }, [dataUrl, degrees]);
    return Buffer.from(png, 'base64');
  } finally { await page.close(); }
}

try {
  for (const [device, picks] of Object.entries(selections)) {
    const svg = await readFile(new URL(`../public/assets/source/${device}.svg`, import.meta.url), 'utf8');
    const images = [...svg.matchAll(/<image\b[^>]*?(?:xlink:)?href="data:image\/(png|jpeg|jpg);base64,([^"]+)"/g)];
    for (const [view, pick] of picks.entries()) {
      const { index, rotate: degrees = 0 } = typeof pick === 'number' ? { index: pick } : pick;
      const image = images[index];
      if (!image) throw new Error(`Missing image ${device}:${index}`);
      const extension = degrees || image[1] === 'png' ? 'png' : 'jpg';
      const path = new URL(`../public/assets/${device}-${view + 1}.${extension}`, import.meta.url);
      const bytes = degrees ? await rotate(`data:image/${image[1]};base64,${image[2]}`, degrees) : Buffer.from(image[2], 'base64');
      await writeFile(path, bytes);
      console.log(path.pathname);
    }
  }
} finally { await browser?.close(); }
