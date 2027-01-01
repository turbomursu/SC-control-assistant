// Hauling contracts from Star Citizen's Game.log: accepted/ended events, objective markers (with positions in their
// zone's frame) and, when the game printed them, the "Deliver d/t SCU of <cargo> to <place>" objective texts.
import fs from 'node:fs';
import path from 'node:path';
import { inGame } from '../game-paths.mjs';

const OBJ_ID = /^(pickup|dropoff)_([0-9a-f-]{36})_(\d+)(?:_(\d+))?$/;
// "Deliver 0/21 SCU of Construction Materials to Everus Harbor above Hurston" or "Deliver 0/4 Cargo Boxes to X".
const DELIVER = /^Deliver (\d+)\/(\d+) (?:SCU of (.+?)|(Cargo Boxes)) to (.+?)\s*:?\s*$/;
const ENDED = { COMPLETED: 'complete', FAILED: 'failed', EXPIRED: 'expired', ENDED: 'ended', ABANDONED: 'abandoned' };
const COMPLETION = { Complete: 'complete', Fail: 'failed', Abandon: 'abandoned', Deactivate: 'ended' };

export const objectiveInfo = id => {
  const m = OBJ_ID.exec(id);
  return m ? { kind: m[1], phase: m[2], group: `${m[2]}_${m[3]}` } : null;
};

export function parseDeliver(text) {
  const m = DELIVER.exec(String(text).trim());
  if (!m) return null;
  return { done: +m[1], total: +m[2], cargo: m[3] || null, unit: m[4] ? 'boxes' : 'SCU', place: m[5].trim() };
}

// The game splits a few notification texts over two lines ('…Spaceport\n<ts> : " [192] to queue…'); join them first.
const joinLines = log => log.replace(/\r?\n<[^>\r\n]+> (?=: ")/g, '');

// Returns { [missionId]: { id, title, contract, type, generator, state, acceptedAt, endedAt, objectives: { [objectiveId]: {...} } } }.
export function parseMissions(logText) {
  const missions = {};
  const mission = id => (missions[id] ||= { id, title: null, contract: null, type: null, generator: null, state: 'active', acceptedAt: null, endedAt: null, objectives: {} });
  const objective = (m, id) => {
    const info = objectiveInfo(id);
    if (!info) return null;
    return (m.objectives[id] ||= { id, ...info, pos: null, state: 'pending', done: null, total: null, cargo: null, unit: null, place: null });
  };
  for (const line of joinLines(logText).split(/\r?\n/)) {
    const ts = /^<([^>]+)>/.exec(line)?.[1] || null;
    let m;
    if ((m = /Creating objective marker: missionId \[([0-9a-f-]{36})\], generator name \[([^\]]*)\], contract \[([^\]]*)\](?:, contractDefinitionId\[([0-9a-f-]{36})\])?[^\n]*?objectiveId \[([^\]]+)\][^\n]*?position \[x: ([-\d.e+]+), y: ([-\d.e+]+), z: ([-\d.e+]+)\]/.exec(line))) {
      const mi = mission(m[1]);
      mi.generator = m[2]; mi.contract = m[3]; mi.type = m[4] || null;
      const o = objective(mi, m[5]);
      if (o) o.pos = [+m[6], +m[7], +m[8]];
    } else if ((m = /Added notification "([^"]*)" \[\d+\] to queue\.[^\n]*MissionId: \[([0-9a-f-]{36})\], ObjectiveId: \[([^\]]*)\]/.exec(line))) {
      const [, text, id, objId] = m;
      if (id === '00000000-0000-0000-0000-000000000000') continue;
      let t;
      if ((t = /^Contract Accepted:\s+(.+?)\s*:?\s*$/.exec(text))) {
        const mi = mission(id);
        mi.title = t[1]; mi.acceptedAt ||= ts; mi.state = 'active';
      } else if ((t = /^(New Objective|Objective Complete|Objective Updated):\s*(.+)$/.exec(text)) && objId) {
        const d = parseDeliver(t[2]);
        const o = d && objective(mission(id), objId);
        if (o) {
          Object.assign(o, d);
          if (t[1] === 'Objective Complete') { o.state = 'complete'; o.done = o.total; }
        }
      } else if ((t = /^Contract (Complete|Failed|Abandoned|Expired):\s+(.+?)\s*:?\s*$/.exec(text))) {
        const mi = mission(id);
        mi.title ||= t[2];
        mi.state = { Complete: 'complete', Failed: 'failed', Abandoned: 'abandoned', Expired: 'expired' }[t[1]];
        mi.endedAt ||= ts;
      }
    } else if ((m = /ObjectiveUpserted> Received ObjectiveUpserted push message for: mission_id ([0-9a-f-]{36}) - objective_id (\S+) - state MISSION_OBJECTIVE_STATE_(\w+)/.exec(line))) {
      const mi = missions[m[1]];
      const o = mi && objective(mi, m[2]);
      if (o) o.state = m[3] === 'COMPLETED' ? 'complete' : m[3] === 'INPROGRESS' ? 'active' : m[3].toLowerCase();
    } else if ((m = /MissionEnded> Received MissionEnded push message for: mission_id ([0-9a-f-]{36}) - mission_state MISSION_STATE_(\w+)/.exec(line))) {
      const mi = missions[m[1]];
      if (mi) { mi.state = ENDED[m[2]] || 'ended'; mi.endedAt ||= ts; }
    } else if ((m = /<EndMission> Ending mission for player\. MissionId\[([0-9a-f-]{36})\][^\n]*CompletionType\[(\w+)\]/.exec(line))) {
      const mi = missions[m[1]];
      if (mi && mi.state === 'active') { mi.state = COMPLETION[m[2]] || 'ended'; mi.endedAt ||= ts; }
    }
  }
  return missions;
}

// Cargo hauls only: Covalex/Red Wind/… hauling generators, HaulCargo contracts, or any "Deliver … SCU" objective.
export const isHauling = m => /Haul/i.test(`${m.contract} ${m.generator}`) || Object.values(m.objectives).some(o => o.unit);

export const activeHauls = missions => Object.values(missions).filter(m => m.state === 'active' && isHauling(m) && Object.keys(m.objectives).length);

// Contracts carried over from an earlier session only re-create their markers in a new Game.log. Their titles and
// objective texts are looked up in the newest backups (logbackups/) and remembered in cacheFile, so each is searched once.
export function recoverFromBackups(missions, logDir, cacheFile, { maxFiles = 40 } = {}) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { }
  const lacking = activeHauls(missions).filter(m => !m.title || Object.values(m.objectives).some(o => o.kind === 'dropoff' && o.total == null));
  const todo = lacking.filter(m => !cache[m.id]);
  if (todo.length) {
    const dir = inGame(logDir, 'logbackups');
    let files = [];
    try { files = fs.readdirSync(dir).filter(f => /^Game.*\.log$/i.test(f)).map(f => path.join(dir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs).slice(0, maxFiles); } catch { }
    for (const m of todo) cache[m.id] = { title: null, objectives: {} };
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      const wanted = todo.filter(m => text.includes(m.id));
      if (!wanted.length) continue;
      const old = parseMissions(text);
      for (const m of wanted) {
        const o = old[m.id];
        if (!o) continue;
        cache[m.id].title ||= o.title;
        for (const [id, ob] of Object.entries(o.objectives)) if (ob.total != null && !cache[m.id].objectives[id]) {
          cache[m.id].objectives[id] = { cargo: ob.cargo, total: ob.total, unit: ob.unit, place: ob.place };
        }
      }
    }
    try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1)); } catch { }
  }
  for (const m of lacking) {
    const c = cache[m.id];
    if (!c) continue;
    m.title ||= c.title;
    for (const [id, ob] of Object.entries(c.objectives)) if (m.objectives[id] && m.objectives[id].total == null) Object.assign(m.objectives[id], ob, { done: m.objectives[id].done ?? 0 });
  }
  return missions;
}
