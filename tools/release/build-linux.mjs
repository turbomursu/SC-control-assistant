// Builds the Linux release on Linux (or in WSL): node tools/release/build-linux.mjs
// Output: dist/control-assistant-linux/SC-Control-Assistant-<version>-linux-x64.tar.gz: one folder with app/ (the program
// and the Node.js that runs this script), install.sh and README.txt. Takes the committed files, like build-app.mjs, without
// the Windows-only parts. The version is package.json's. Nothing is downloaded.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('The Linux release is built on 64-bit Linux.');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 1 << 28 });
if (git('status', '--porcelain', '--untracked-files=no').toString().trim()) console.warn('! Uncommitted changes are left out.');
const { version: VERSION } = JSON.parse(git('show', 'HEAD:package.json').toString());
const TOP = `SC-Control-Assistant-${VERSION}-linux-x64`, DIST = path.join(ROOT, 'dist', 'control-assistant-linux');
const STAGE = path.join(DIST, TOP), APP = path.join(STAGE, 'app');
const license = [path.join(path.dirname(process.execPath), '..', 'LICENSE'), '/usr/share/doc/nodejs/LICENSE'].find(f => fs.existsSync(f));
if (!license) throw new Error("Node.js's LICENSE file was not found next to it; it goes into the package.");

fs.rmSync(DIST, { recursive: true, force: true });
const put = (to, bytes, mode = 0o644) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, bytes, { mode }); fs.chmodSync(to, mode); };
const skip = f => /^(tests|\.github|tools\/(release|foxvox))\/|\.(cmd|ps1|cs)$/.test(f) || ['.gitignore', 'tsconfig.json', 'playwright.config.js', 'package-lock.json', 'tools/extract-images.mjs'].includes(f);
for (const f of git('ls-files', '-z').toString().split('\0').filter(f => f && !skip(f))) put(path.join(APP, f), git('show', `HEAD:${f}`));
put(path.join(APP, 'uninstall.sh'), git('show', 'HEAD:tools/release/linux/uninstall.sh'), 0o755);
put(path.join(STAGE, 'install.sh'), git('show', 'HEAD:tools/release/linux/install.sh'), 0o755);
put(path.join(STAGE, 'README.txt'), git('show', 'HEAD:tools/release/linux/README.txt').toString().replaceAll('{{version}}', VERSION));
put(path.join(APP, 'runtime', 'node'), fs.readFileSync(process.execPath), 0o755);
put(path.join(APP, 'runtime', 'NODE-LICENSE.txt'), fs.readFileSync(license));
put(path.join(APP, 'THIRD-PARTY-NOTICES.txt'), `SC Control Assistant ${VERSION}

runtime/node is Node.js ${process.version} (https://nodejs.org), Copyright Node.js contributors, released under the MIT license with
bundled components under their own licenses: runtime/NODE-LICENSE.txt.

Star Citizen is a trademark of Cloud Imperium Rights LLC. This tool is not made or endorsed by Cloud Imperium.
`);
const files = fs.readdirSync(APP, { recursive: true, withFileTypes: true }).filter(d => d.isFile()).map(d => path.relative(APP, path.join(d.parentPath, d.name))).sort();
// Nothing that names this computer's user folder goes into the package.
for (const f of files) if (/\.(m?js|html|css|json|py|sh|md|txt|svg)$/.test(f) && fs.readFileSync(path.join(APP, f), 'utf8').includes(os.homedir())) throw new Error(`${f} contains this computer's user folder.`);
put(path.join(APP, 'program-files.txt'), files.join('\n') + '\n'); // what uninstall.sh removes

// ---- the packed app starts with its own Node.js and answers ----
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-ca-smoke-')), port = 4300 + Math.floor(Math.random() * 500);
const proc = spawn(path.join(APP, 'runtime', 'node'), ['server.mjs'], { cwd: APP, stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, SC_EDITOR_PORT: String(port), SC_EDITOR_DATA: data, SC_EDITOR_HID: 'off', SC_SHIP_PORT: String(port + 500) } });
let ok = false;
for (let i = 0; i < 100 && !ok && proc.exitCode === null; i++) { await new Promise(r => setTimeout(r, 200)); ok = await fetch(`http://127.0.0.1:${port}/api/health`).then(r => r.ok, () => false); }
proc.kill(); await new Promise(r => setTimeout(r, 500)); fs.rmSync(data, { recursive: true, force: true });
if (!ok) throw new Error('The packed app did not start.');
if (fs.existsSync(path.join(APP, 'data'))) throw new Error('The packed app has a data folder; it must not.');

const archive = path.join(DIST, TOP + '.tar.gz');
execFileSync('tar', ['--owner=0', '--group=0', '--numeric-owner', '-czf', archive, '-C', DIST, TOP]);
fs.rmSync(STAGE, { recursive: true, force: true });
console.log(`${archive}  ${(fs.statSync(archive).size / 1e6).toFixed(1)} MB, commit ${git('rev-parse', '--short', 'HEAD').toString().trim()}, Node.js ${process.version}`);
