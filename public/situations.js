export const situations = [
  { id: 'scm', name: 'SCM', description: 'Flight handling, landing and ship systems' },
  { id: 'nav', name: 'NAV', description: 'Travel, navigation and quantum' },
  { id: 'salvage', name: 'Salvage', description: 'Salvage heads, structural salvage and tractor work' },
  { id: 'mining', name: 'Mining', description: 'Mining lasers, power, modifiers and consumables' },
  { id: 'combat', name: 'Ship combat', description: 'Weapons, missiles, targeting, defence and turrets' },
  { id: 'fps', name: 'FPS', description: 'On-foot movement, weapons, interaction and EVA' }
];
const ship = ['scm', 'nav', 'salvage', 'mining', 'combat'];
const all = situations.map(situation => situation.id);
const shipSystems = new Set(['spaceship_general', 'spaceship_movement', 'spaceship_view', 'spaceship_docking', 'spaceship_hud', 'spaceship_power', 'vehicle_mfd', 'seat_general']);
const combatMaps = new Set(['spaceship_weapons', 'spaceship_missiles', 'spaceship_defensive', 'spaceship_auto_weapons', 'spaceship_targeting', 'spaceship_targeting_advanced', 'turret_movement', 'turret_advanced']);
const fpsMaps = new Set(['player', 'prone', 'player_choice', 'player_emotes', 'zero_gravity_eva', 'zero_gravity_traversal']);

export const situationKey = action => JSON.stringify([action.map, action.name]);

// Viewing suggestions only. Neither action-map names nor rebind XML prove runtime mode gating.
export function inferSituations(action) {
  const map = action.map;
  const name = action.name.toLowerCase();
  const result = (specific, shared = []) => ({ specific, shared: shared.filter(id => !specific.includes(id)) });
  if (name === 'v_starmap') return result(['nav'], fpsMaps.has(map) || map === 'default' || map === 'mapui' ? all : ship);
  if (map === 'spaceship_quantum' || (map === 'spaceship_movement' && name === 'v_toggle_jump_request')) return result(['nav']);
  if (map === 'spaceship_mining') return result(['mining']);
  if (map === 'spaceship_salvage') return result(['salvage']);
  if (map === 'mining') return result(['mining'], ['fps']);
  if (map === 'tractor_beam') return result(['salvage'], ['fps', 'mining']);
  if (map === 'seat_general') {
    if (/^v_(set|toggle)_mining_mode$/.test(name)) return result(['mining']);
    if (/^v_(set|toggle)_salvage_mode$/.test(name)) return result(['salvage']);
    if (/^v_(set|toggle)_quantum_mode$/.test(name)) return result(['nav']);
    if (/^v_(set|toggle)_(guns|missile)_mode$/.test(name) || name.startsWith('v_enter_remote_turret_')) return result(['combat']);
  }
  if (map === 'spaceship_movement' && name.startsWith('v_master_mode_')) {
    if (name === 'v_master_mode_set_nav') return result(['nav'], ship);
    if (name === 'v_master_mode_set_scm') return result(['scm', 'combat'], ship);
    return result(['scm', 'nav'], ship);
  }
  if (combatMaps.has(map)) return result(['combat'], map.startsWith('spaceship_targeting') ? ['mining', 'salvage'] : []);
  if (map === 'spaceship_scanning' || map === 'spaceship_radar') return result(['nav', 'mining', 'salvage'], ['scm', 'combat']);
  if (map === 'mapui') return result(['nav'], all);
  if (map === 'spaceship_target_hailing') return result(['nav'], ship);
  if (shipSystems.has(map)) return result(['scm'], ship);
  if (fpsMaps.has(map)) return result(['fps']);
  if (['default', 'player_input_optical_tracking', 'view_director_mode', 'stopwatch'].includes(map)) return result([], all);
  if (map === 'lights_controller') return result([], ship);
  return result([]);
}

export function actionSituations(action, overrides = {}) {
  const key = situationKey(action);
  if (Object.hasOwn(overrides, key)) return { specific: overrides[key], shared: [], customized: true };
  return { ...inferSituations(action), customized: false };
}

export function matchesSituation(action, selected, includeShared, overrides = {}) {
  if (!selected) return true;
  const groups = actionSituations(action, overrides);
  return groups.specific.includes(selected) || (includeShared && groups.shared.includes(selected));
}

export function validateSituationOverrides(value) {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid situation groups in project backup.');
  for (const groups of Object.values(value)) {
    if (!Array.isArray(groups) || groups.some(id => !all.includes(id)) || new Set(groups).size !== groups.length) {
      throw new Error('Unknown or duplicate situation group in project backup.');
    }
  }
}
