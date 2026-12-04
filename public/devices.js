// Device profiles: one JSON file per physical device in public/devices/, listed in public/devices/index.json.
// A profile holds the device's identity (USB vendor:product, the text in the game's device name), its pictures,
// the named photo spots (anchors) and, optionally, how the MFD charts tool draws it. Adding or changing hardware is
// a data change: edit or add a profile and list it in index.json. Profiles are checked when they load, so a mistake
// is reported instead of half-working.
//
// Anchor IDs are stored in the profiles and must never be reused or renumbered: saved projects and photo markers
// refer to them. Retired devices and anchors are listed in index.json so older projects can be upgraded.

const load = name => import(new URL(`./devices/${name}.json`, import.meta.url).href, { with: { type: 'json' } }).then(module => module.default);
const index = await load('index');
const profiles = await Promise.all(index.devices.map(load));

const fail = (where, message) => { throw new Error(`Device profile ${where}: ${message}`); };
const idPattern = /^[a-z][a-z0-9-]{1,40}$/; // also the server's pattern for device and spot names in viewer markers
// Throws a readable error for the first problem in the profiles; exported for tests.
export function checkProfiles(index, profiles) {
  const anchorIds = new Set();
  for (const [i, profile] of profiles.entries()) {
    const where = `${index.devices[i]}.json`;
    if (profile.id !== index.devices[i]) fail(where, `id must be "${index.devices[i]}"`);
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(profile.id) || index.retired.devices.includes(profile.id)) fail(where, 'id must be lowercase letters, digits and -, and not a retired device');
    if (!/^[0-9a-f]{4}:[0-9a-f]{4}$/.test(profile.usb)) fail(where, 'usb must be lowercase vendor:product, e.g. 4098:bea8');
    if (typeof profile.name !== 'string' || typeof profile.gameName !== 'string' || !profile.gameName.trim()) fail(where, 'name and gameName are required');
    if (!Number.isInteger(profile.interfaces) || profile.interfaces < 1) fail(where, 'interfaces must be a whole number of at least 1');
    if (!Array.isArray(profile.images) || !profile.images.length) fail(where, 'at least one image is required');
    for (const anchor of profile.anchors || []) {
      if (!idPattern.test(anchor.id) || anchorIds.has(anchor.id) || index.retired.anchors.includes(anchor.id)) fail(where, `anchor id "${anchor.id}" is invalid, repeated or retired`);
      anchorIds.add(anchor.id);
      if (!Number.isInteger(anchor.view) || anchor.view < 0 || anchor.view >= profile.images.length) fail(where, `anchor ${anchor.id} has no such view`);
      if (!['button', 'axis'].includes(anchor.kind) || typeof anchor.name !== 'string') fail(where, `anchor ${anchor.id} needs a name and kind button or axis`);
      if (![anchor.x, anchor.y].every(v => Number.isFinite(v) && v >= 0 && v <= 100)) fail(where, `anchor ${anchor.id} x/y must be percentages`);
    }
  }
  if (new Set(profiles.map(profile => profile.usb)).size !== profiles.length) fail('index.json', 'two profiles share a USB ID');
}
checkProfiles(index, profiles);

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const devices = profiles.map(({ anchors, ...profile }) => ({
  ...profile,
  detail: `${profile.maker} · USB ${profile.usb.toUpperCase()} · ${plural(profile.interfaces, 'reported interface')}`
}));
export const retiredDevices = index.retired.devices;
export const orionTemplateVersion = index.templateVersion;

// Matches the device's name as the game reports it (Game.log, options Product), e.g. /\bOrion Throttle\b/i.
export const gameMatch = device => new RegExp(`\\b${device.gameName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');

const toAnchor = (profile, anchor) => ({
  id: anchor.id, device: profile.id, view: anchor.view, name: anchor.name, x: anchor.x, y: anchor.y, kind: anchor.kind, input: '', evidence: ''
});
// Fresh, uncalibrated copies of every profile's spots.
export function initialAnchors() {
  return profiles.flatMap(profile => (profile.anchors || []).map(anchor => toAnchor(profile, anchor)));
}

// Brings a saved project's spots up to the current templates. Returns false when nothing changed, otherwise a
// sentence describing the upgrade.
export function upgradeDeviceTemplates(workspace) {
  const from = Number(workspace.orionTemplateVersion) || 0;
  if (from >= orionTemplateVersion) return false;
  const removed = workspace.anchors.filter(anchor => retiredDevices.includes(anchor.device)).length;
  const notes = Object.entries(index.upgrades).filter(([version]) => Number(version) > from).map(([, note]) =>
    note.replace('{removed}', removed ? ` (${plural(removed, 'anchor')} removed)` : ''));
  workspace.anchors = workspace.anchors.filter(anchor => !index.retired.anchors.includes(anchor.id) && !retiredDevices.includes(anchor.device));
  for (const profile of profiles) for (const anchor of profile.anchors || []) {
    if (anchor.since > from && !workspace.anchors.some(existing => existing.id === anchor.id)) workspace.anchors.push(toAnchor(profile, anchor));
  }
  workspace.orionTemplateVersion = orionTemplateVersion;
  return notes.join(' ');
}
