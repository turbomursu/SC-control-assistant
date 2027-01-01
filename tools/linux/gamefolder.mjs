// Star Citizen's folder for the Linux installer:
//   --detect          prints the folders found in the usual places (or already chosen in the app)
//   --save <folder>   finds the game in that folder, makes it the active one and prints it; exit code 1 when it is not there
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectInstalls, inGame, loadGameSettings, looksLikeGame, samePath, settingsFile, slug, validGameSettings } from '../game-paths.mjs';

/** Game folders in a channel folder (LIVE), the folder that holds them, or a Wine prefix. */
export function installsIn(folder) {
  if (looksLikeGame(folder)) { const name = path.basename(folder); return [{ id: slug(name), name, root: folder, profile: 'default' }]; }
  const rsi = ['Roberts Space Industries', 'StarCitizen'];
  return [[], ['StarCitizen'], rsi, ['Program Files', ...rsi], ['drive_c', 'Program Files', ...rsi]].map(parts => detectInstalls(inGame(folder, ...parts))).find(found => found.length) || [];
}
/** The saved settings with these folders added and the first of them active. */
export function withInstalls(settings, found) {
  const installs = [...(settings?.installs || [])];
  let active = '';
  for (const item of found) {
    let hit = installs.find(i => samePath(i.root, item.root));
    if (!hit) {
      let n = 1; hit = { ...item };
      while (installs.some(i => i.id === hit.id || i.name.toLowerCase() === hit.name.toLowerCase())) hit = { ...item, id: `${item.id.slice(0, 36)}-${++n}`, name: `${item.name} (${n})` };
      installs.push(hit);
    }
    active ||= hit.id;
  }
  return validGameSettings({ version: 1, active, installs });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data'), [, , mode, folder] = process.argv;
  const { settings, saved } = loadGameSettings(data);
  if (mode === '--save') {
    const found = folder ? installsIn(path.resolve(folder)) : [];
    if (!found.length) process.exit(1);
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(settingsFile(data), JSON.stringify(withInstalls(saved ? settings : null, found), null, 2));
    console.log(found.map(i => i.root).join('\n'));
  } else console.log(settings.installs.filter(i => looksLikeGame(i.root)).map(i => i.root).join('\n'));
}
