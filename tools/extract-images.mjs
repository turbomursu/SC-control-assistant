import { readFile, writeFile } from 'node:fs/promises';

// Source SVGs and their license are retained alongside these extracted photographs.
const selections = { orion: [0, 1], 'orion-shaker': [0, 1], twcs: [1, 2], mfd: [0], icp: [0] };
for (const [device, indices] of Object.entries(selections)) {
  const svg = await readFile(new URL(`../public/assets/source/${device}.svg`, import.meta.url), 'utf8');
  const images = [...svg.matchAll(/<image\b[^>]*?(?:xlink:)?href="data:image\/(png|jpeg|jpg);base64,([^"]+)"/g)];
  for (const [view, index] of indices.entries()) {
    const image = images[index];
    if (!image) throw new Error(`Missing image ${device}:${index}`);
    const extension = image[1] === 'png' ? 'png' : 'jpg';
    const path = new URL(`../public/assets/${device}-${view + 1}.${extension}`, import.meta.url);
    await writeFile(path, Buffer.from(image[2], 'base64'));
    console.log(path.pathname);
  }
}
