// Builds the SC Hauling Planner release (Windows): node tools/release/build-hauling.mjs
// Output in dist/hauling-planner/:
//   SC-Hauling-Planner-Setup-<version>.exe   per-user installer (tools/release/setup.cs) with the program files inside
//   SC-Hauling-Planner-<version>-portable.zip  the same files, to unzip and run without installing
//   INSTALL.md, SHA256SUMS.txt
// The package holds the planner's files (tools/hauling and what it imports), this computer's node.exe as its runtime,
// and Hauling Planner.exe (tools/release/launcher.cs). C# is compiled with the .NET Framework compiler that comes with
// Windows; the icon is drawn with Microsoft Edge. Nothing is downloaded.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HERE = path.join(ROOT, 'tools', 'release');
const { version: VERSION } = JSON.parse(fs.readFileSync(path.join(HERE, 'hauling-version.json'), 'utf8'));
const NAME = 'SC Hauling Planner';
const DIST = path.join(ROOT, 'dist', 'hauling-planner');
const WORK = path.join(DIST, 'build');
const STAGE = path.join(WORK, NAME);
const CSC = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const step = text => console.log('·', text);

// The planner and everything it imports (checked by the start-up test below).
const FILES = [
  ...['app.mjs', 'app.html', 'hauling.mjs', 'plan.mjs', 'route.mjs', 'packing.mjs', 'page.mjs', 'missions.mjs', 'wiki.mjs', 'scan.mjs', 'buttons.mjs', 'fixes.mjs', 'ocr.ps1']
    .map(f => `tools/hauling/${f}`),
  'tools/game-paths.mjs', 'tools/ship/views.mjs', 'tools/mfd-charts/model.mjs', 'public/actionmaps.js', 'public/devices.js',
  ...fs.readdirSync(path.join(ROOT, 'public', 'devices')).filter(f => f.endsWith('.json')).map(f => `public/devices/${f}`),
];

if (process.platform !== 'win32') throw new Error('The release is built on Windows.');
if (!fs.existsSync(CSC)) throw new Error('The .NET Framework 4 C# compiler was not found: ' + CSC);
if (!EDGE) throw new Error('Microsoft Edge is needed to draw the icon.');

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

step(`Program files (version ${VERSION})`);
for (const f of FILES) {
  const to = path.join(STAGE, 'app', f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), to);
}
fs.writeFileSync(path.join(STAGE, 'app', 'package.json'), JSON.stringify({ name: 'sc-hauling-planner', version: VERSION, private: true, type: 'module', license: 'GPL-2.0-only' }, null, 2));
fs.writeFileSync(path.join(STAGE, 'app', 'version.json'), JSON.stringify({ version: VERSION }));

step(`Node.js ${process.version} runtime`);
fs.mkdirSync(path.join(STAGE, 'runtime'));
fs.copyFileSync(process.execPath, path.join(STAGE, 'runtime', 'node.exe'));

const install = fs.readFileSync(path.join(HERE, 'INSTALL.md'), 'utf8').replaceAll('{{version}}', VERSION);
fs.writeFileSync(path.join(STAGE, 'README.txt'), install.replace(/\n/g, '\r\n'));
fs.writeFileSync(path.join(STAGE, 'LICENSE.txt'), fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8').replace(/\r?\n/g, '\r\n')); // GPL-2.0-only
fs.writeFileSync(path.join(STAGE, 'THIRD-PARTY-NOTICES.txt'), [
  `${NAME} ${VERSION}`, '',
  `runtime\\node.exe is Node.js ${process.version} (https://nodejs.org), Copyright Node.js contributors, released under the`,
  'MIT license with bundled components under their own licenses; the full text is at',
  `https://github.com/nodejs/node/blob/${process.version}/LICENSE`, '',
  'The planner reads Star Citizen place, ship and commodity data from the Star Citizen Wiki API',
  '(https://api.star-citizen.wiki) and keeps a copy in your data folder.', '',
  'Star Citizen is a trademark of Cloud Imperium Rights LLC. This tool is not made or endorsed by Cloud Imperium.', '',
].join('\r\n'));

// ---- icon: the window icon drawn at several sizes by Edge, stored as PNG images in an .ico ----
step('Icon');
const svg = decodeURIComponent(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, 'tools', 'hauling', 'app.html'), 'utf8'))[1]);
async function drawPng(size) {
  const html = path.join(WORK, `icon-${size}.html`), png = path.join(WORK, `icon-${size}.png`);
  fs.writeFileSync(html, `<!doctype html><html><body style="margin:0;background:transparent"><img src="data:image/svg+xml,${encodeURIComponent(svg)}" width="${size}" height="${size}" style="display:block"></body></html>`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hauling-icon-'));
  try {
    await new Promise((res, rej) => spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--default-background-color=00000000',
      `--user-data-dir=${profile}`, `--window-size=${size},${size}`, `--screenshot=${png}`, pathToFileURL(html).href], { stdio: 'ignore' }).on('exit', res).on('error', rej));
    for (let i = 0; i < 100 && !fs.existsSync(png); i++) await new Promise(r => setTimeout(r, 100));
  } finally { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* Edge may still hold its temp profile; it is in the temp folder */ } }
  return fs.readFileSync(png);
}
const sizes = [16, 24, 32, 48, 64, 256];
const pngs = [];
for (const s of sizes) pngs.push(await drawPng(s));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(s >= 256 ? 0 : s, e); header.writeUInt8(s >= 256 ? 0 : s, e + 1);
  header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(pngs[i].length, e + 8); header.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
const ICON = path.join(WORK, 'hauling.ico');
fs.writeFileSync(ICON, Buffer.concat([header, ...pngs]));

// ---- C# programs ----
const versionCs = path.join(WORK, 'Version.cs');
const [maj, min, pat] = VERSION.split('.').map(n => parseInt(n, 10) || 0);
fs.writeFileSync(versionCs, `using System.Reflection;
[assembly: AssemblyTitle("${NAME}")]
[assembly: AssemblyProduct("${NAME}")]
[assembly: AssemblyVersion("${maj}.${min}.${pat}.0")]
[assembly: AssemblyFileVersion("${maj}.${min}.${pat}.0")]
static class Version { public const string Text = "${VERSION}"; }
`);
const csc = (out, sources, refs, extra = []) => execFileSync(CSC, ['/nologo', '/target:winexe', '/optimize+', `/out:${out}`, `/win32icon:${ICON}`,
  ...refs.map(r => `/reference:${r}`), ...extra, ...sources], { stdio: ['ignore', 'pipe', 'inherit'] });
step('Hauling Planner.exe');
csc(path.join(STAGE, 'Hauling Planner.exe'), [path.join(HERE, 'launcher.cs'), versionCs], ['System.Windows.Forms.dll']);

// ---- start-up test: the staged planner starts on the test Game.log and serves its window ----
step('Start-up test of the packaged planner');
{
  const data = path.join(WORK, 'smoke-data');
  const proc = spawn(path.join(STAGE, 'runtime', 'node.exe'), [path.join(STAGE, 'app', 'tools', 'hauling', 'app.mjs'), '--no-window', '--home', data,
    '--game-log', path.join(ROOT, 'tests', 'fixtures', 'game-log-hauling.log')], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, SC_EDITOR_LIBRARY: path.join(data, 'no-games') } });
  let err = '';
  proc.stderr.on('data', d => { err += d; });
  try {
    const lock = path.join(data, 'hauling', 'desktop', 'app.json');
    for (let i = 0; i < 150 && !fs.existsSync(lock) && proc.exitCode == null; i++) await new Promise(r => setTimeout(r, 100));
    if (!fs.existsSync(lock)) throw new Error('The packaged planner did not start:\n' + err);
    const { port, token } = JSON.parse(fs.readFileSync(lock, 'utf8'));
    const page = await fetch(`http://127.0.0.1:${port}/?t=${token}`);
    const state = await (await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { 'x-token': token } })).json();
    const html = page.ok ? await page.text() : '';
    if (!html.includes('HAULING PLANNER') || state.version !== VERSION) throw new Error(`The packaged planner did not serve its window (page ${page.status}, version ${state.version}, error ${state.error || '-'}).`);
  } finally { proc.kill(); }
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

// ---- zip (one top folder) and the installer with the zip inside ----
step('Portable zip');
const zip = path.join(DIST, `SC-Hauling-Planner-${VERSION}-portable.zip`);
const ps = script => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'inherit'] });
ps(`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory('${STAGE.replace(/'/g, "''")}', '${zip.replace(/'/g, "''")}', [IO.Compression.CompressionLevel]::Optimal, $true)`);
step('Installer');
const setup = path.join(DIST, `SC-Hauling-Planner-Setup-${VERSION}.exe`);
csc(setup, [path.join(HERE, 'setup.cs'), versionCs], ['System.Windows.Forms.dll', 'System.Drawing.dll', 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll'], [`/resource:${zip},payload.zip`]);

fs.writeFileSync(path.join(DIST, 'INSTALL.md'), install);
const sums = [setup, zip].map(f => `${crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')}  ${path.basename(f)}`).join('\n') + '\n';
fs.writeFileSync(path.join(DIST, 'SHA256SUMS.txt'), sums);
fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
for (const f of fs.readdirSync(DIST)) console.log(`  ${f}  ${(fs.statSync(path.join(DIST, f)).size / 1e6).toFixed(1)} MB`);
