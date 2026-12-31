// The FoxVox features (spoken ship status, alerts, automatic helmet) in a folder FoxVox can use: data\foxvox.
//   node tools/foxvox/foxvox.mjs --prepare [--out <folder>]    prints { library, updated, waiting }
// FoxVox keeps plugins open while it runs, so they are used from the data folder: updating the app never meets a locked file.
// The library, ptt.txt and alert-levels.txt belong to the user: written once, then left alone. The plugins are kept current.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LIBRARY = 'Star Citizen.fvx';

/** A FoxVox library file: base64 of the JSON's length (4 bytes) and the gzipped JSON. */
export const packLibrary = library => {
  const json = Buffer.from(JSON.stringify(library)), size = Buffer.alloc(4);
  size.writeInt32LE(json.length);
  return Buffer.concat([size, zlib.gzipSync(json)]).toString('base64');
};
export const unpackLibrary = text => JSON.parse(zlib.gunzipSync(Buffer.from(text.trim(), 'base64').subarray(4)).toString('utf8'));

/** Is Microsoft's Speech Platform 11 with British English installed? It recognises better; without it Windows' own is used. */
export function hasSpeechPlatform() {
  try { return /SR_MS_en-GB/i.test(execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Speech Server\\v11.0\\Recognizers\\Tokens'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return false; }
}

export function prepare(out, speechPlatform = hasSpeechPlatform()) {
  fs.mkdirSync(out, { recursive: true });
  const updated = [], waiting = [];
  for (const name of fs.readdirSync(path.join(HERE, 'plugins'))) {
    const now = fs.readFileSync(path.join(HERE, 'plugins', name)), to = path.join(out, name);
    if (fs.existsSync(to) && fs.readFileSync(to).equals(now)) continue;
    try { fs.writeFileSync(to, now); updated.push(name); } catch (e) { if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e; waiting.push(name); } // FoxVox is using it
  }
  const once = (name, text) => { const to = path.join(out, name); if (!fs.existsSync(to)) { fs.writeFileSync(to, text()); updated.push(name); } };
  for (const name of ['ptt.txt', 'alert-levels.txt']) once(name, () => fs.readFileSync(path.join(HERE, name), 'utf8').replace(/\r?\n/g, '\r\n'));
  once(LIBRARY, () => packLibrary({ ...JSON.parse(fs.readFileSync(path.join(HERE, 'library.json'), 'utf8')), UseMSSpeech: speechPlatform }));
  return { library: path.join(out, LIBRARY), updated, waiting };
}

if (process.argv.includes('--prepare') && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--out');
  console.log(JSON.stringify(prepare(at > 0 ? path.resolve(process.argv[at + 1]) : path.join(HERE, '..', '..', 'data', 'foxvox'))));
}
