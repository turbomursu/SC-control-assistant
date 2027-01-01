// Builds the SC Control Assistant release (Windows): node tools/release/build-app.mjs
// Output in dist/control-assistant/:
//   SC-Control-Assistant-<version>.zip   the app with Node.js included: unzip and double-click Start Editor.cmd
//   SC-Control-Assistant-Setup-<version>.exe   the same files as an installer (app-setup.iss; needs Inno Setup 6)
//   SHA256SUMS.txt
// The zip holds the files git tracks (no tests, CI or release scripts; never data\), this computer's node.exe in
// runtime\ (the .cmd launchers and the MFD charts window use it when it is there), and START HERE.txt.
// The version is package.json's. Nothing is downloaded. Commit first: uncommitted changes are left out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { version: VERSION } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NAME = 'SC Control Assistant';
const DIST = path.join(ROOT, 'dist', 'control-assistant');
const WORK = path.join(DIST, 'build');
const STAGE = path.join(WORK, NAME);
const step = text => console.log('·', text);
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });

if (process.platform !== 'win32') throw new Error('The release is built on Windows.');
if (git('status', '--porcelain', '--untracked-files=no').trim()) console.warn('! Uncommitted changes are not in the zip (it takes the committed files).');

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

step(`App files (version ${VERSION}, commit ${git('rev-parse', '--short', 'HEAD').trim()})`);
const skip = f => /^(tests|\.github|tools\/release)\//.test(f) || ['.gitignore', 'tsconfig.json', 'playwright.config.js', 'package-lock.json'].includes(f);
const files = git('ls-files', '-z').split('\0').filter(f => f && !skip(f));
// The committed version of each file (git show), so the zip matches the commit even with local edits.
for (const f of files) {
  const to = path.join(STAGE, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  let bytes = execFileSync('git', ['show', `HEAD:${f}`], { cwd: ROOT, maxBuffer: 1 << 28 });
  // Git stores LF; Windows scripts get CRLF (cmd.exe can misread labels and blocks in LF batch files).
  if (/\.(cmd|bat|ps1)$/i.test(f)) bytes = Buffer.from(bytes.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
  fs.writeFileSync(to, bytes);
}

step(`Node.js ${process.version} runtime`);
fs.mkdirSync(path.join(STAGE, 'runtime'));
fs.copyFileSync(process.execPath, path.join(STAGE, 'runtime', 'node.exe'));
fs.writeFileSync(path.join(STAGE, 'THIRD-PARTY-NOTICES.txt'), [
  `${NAME} ${VERSION}`, '',
  `runtime\\node.exe is Node.js ${process.version} (https://nodejs.org), Copyright Node.js contributors, released under the`,
  'MIT license with bundled components under their own licenses; the full text is at',
  `https://github.com/nodejs/node/blob/${process.version}/LICENSE`, '',
  'Star Citizen is a trademark of Cloud Imperium Rights LLC. This tool is not made or endorsed by Cloud Imperium.', '',
].join('\r\n'));
fs.writeFileSync(path.join(STAGE, 'START HERE.txt'), `${NAME} ${VERSION}

1. Unzip this folder somewhere you can write to, such as Documents or D:\\Games
   (not Program Files). Your projects and settings are saved in its data folder.
2. Double-click one of:
   - Start Editor.cmd     the controller viewer and bindings editor, in your browser
                          (http://127.0.0.1:4173). Keep its console window open; close it to stop.
   - MFD Charts.cmd       button charts, live ship pages and the hauling planner on the MFD screens (runs in the tray)
   - Hauling Planner.cmd  the hauling planner on its own, in one window
3. If Windows asks about running the .cmd files, choose More info, then Run anyway.

Node.js is included (runtime\\node.exe); nothing else needs installing.

Live ship pages: turn on Game Telemetry in Star Citizen's options, then choose the MFD buttons on the Ship pages tab
of the MFD charts window. Without MFD screens, open http://127.0.0.1:4190 while MFD Charts or the editor is open.

Spoken alerts and voice commands (optional): install FoxVox, a separate program, then start MFD Charts again.
Set a push-to-talk button and the alert levels on the FoxVox tab.

To update, unzip the new version and copy the data folder from the old one into it, or run the installer
(SC-Control-Assistant-Setup) and choose this folder: it keeps the data folder. If you use FoxVox, close it and
start MFD Charts again, so that it gets the new plugins.
README.md has the full instructions. License: GPL-2.0-only (LICENSE).
`.replace(/\n/g, '\r\n'));

// ---- start-up test: the packed app starts with its own Node.js and answers ----
step('Start-up test of the packed app');
{
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-ca-smoke-'));
  const port = 4300 + Math.floor(Math.random() * 500);
  const proc = spawn(path.join(STAGE, 'runtime', 'node.exe'), ['server.mjs'], { cwd: STAGE, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, SC_EDITOR_PORT: String(port), SC_EDITOR_DATA: data, SC_EDITOR_HID: 'off', SC_EDITOR_MAPPINGS: path.join(data, 'mappings') } });
  let err = '';
  proc.stderr.on('data', d => { err += d; });
  try {
    let ok = false;
    for (let i = 0; i < 100 && !ok && proc.exitCode == null; i++) {
      await new Promise(r => setTimeout(r, 200));
      ok = await fetch(`http://127.0.0.1:${port}/api/health`).then(r => r.ok, () => false);
    }
    if (!ok) throw new Error('The packed app did not start:\n' + err);
    const page = await fetch(`http://127.0.0.1:${port}/`);
    if (!page.ok || !/<html/i.test(await page.text())) throw new Error(`The packed app did not serve its page (${page.status}).`);
  } finally { proc.kill(); }
  await new Promise(r => setTimeout(r, 500));
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

// Nothing that names this PC's user folder goes into the zip.
const home = os.homedir().toLowerCase();
for (const f of files) if (/\.(m?js|html|css|json|ps1|cs|cmd|md|txt)$/.test(f) && fs.readFileSync(path.join(STAGE, f), 'utf8').toLowerCase().includes(home))
  throw new Error(`${f} contains this PC's user folder (${os.homedir()}).`);

step('Zip');
const zip = path.join(DIST, `SC-Control-Assistant-${VERSION}.zip`);
// Windows' own tar (bsdtar) writes a standard zip, with forward slashes in the paths.
execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', WORK, NAME], { stdio: ['ignore', 'pipe', 'inherit'] });

step('Installer');
if (fs.existsSync(path.join(STAGE, 'data'))) throw new Error('The packed app has a data folder; it must not.');
const iscc = [process.env.ISCC, ...[process.env.LOCALAPPDATA + '\\Programs', process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map(d => d + '\\Inno Setup 6\\ISCC.exe')].find(f => f && fs.existsSync(f));
if (!iscc) throw new Error('Inno Setup 6 was not found: https://jrsoftware.org/isdl.php');
const compile = (out, ...more) => execFileSync(iscc, ['/Qp', `/DVersion=${VERSION}`, `/DStage=${STAGE}`, `/DOut=${out}`, ...more, path.join(ROOT, 'tools', 'release', 'app-setup.iss')], { stdio: ['ignore', 'ignore', 'inherit'] });
compile(DIST);
// --test-setup <folder>: also one with another name and id, to try installing without touching an installed app.
if (process.argv.includes('--test-setup')) compile(path.resolve(process.argv[process.argv.indexOf('--test-setup') + 1]), '/DName=SC Control Assistant Test', '/DId=SCControlAssistantTest');

fs.writeFileSync(path.join(DIST, 'SHA256SUMS.txt'), fs.readdirSync(DIST).filter(f => /\.(zip|exe)$/.test(f))
  .map(f => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(DIST, f))).digest('hex')}  ${f}\n`).join(''));
fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
for (const f of fs.readdirSync(DIST)) console.log(`  ${f}  ${(fs.statSync(path.join(DIST, f)).size / 1e6).toFixed(1)} MB`);
