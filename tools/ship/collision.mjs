// Seconds until the ship hits the ground if it keeps going as it is, from the telemetry's height and climb rate.
// The game gives no distance to ships, stations or asteroids, so those cannot be warned about.
const MIN_SPEED = 50, WINDOW = 1000, SUSTAINED = 300, KEEP_GROUND = 10000; // m/s, then ms

/** Returns feed(frame, at): seconds to the ground, or null when slower than 50 m/s, not closing in or braking hard enough to stop in time. */
export function createCollision() {
  let past = [], ground = null, since = 0;
  const calm = (all = false) => { since = 0; if (all) { past = []; ground = null; } return null; };
  return (frame, at) => {
    const v = frame?.vehicle?.state, i = v?.flight?.instruments;
    if (v?.type !== 'VEHICLE_TYPE_SPACESHIP' || !i || v.flight.state?.is_landed || v.quantum_travel?.state === 'QUANTUM_TRAVEL_STATE_TRAVELING') return calm(true);
    const { altitude, radar_altitude: radar, vertical_speed_indicator: climb, speed } = i;
    if (altitude == null || ![altitude, radar, climb, speed].every(Number.isFinite) || radar <= 0) return calm(true); // in space
    if (past.length && at - past.at(-1).at > WINDOW) past = [];
    // When the game does not sense the ground, the radar height is the height above sea level, and it can flicker between
    // the two. The last ground that was sensed is used for a while, so that a mountain does not vanish under the ship.
    const sensed = Math.abs(altitude - radar) > 10;
    if (sensed) ground = { at, height: altitude - radar };
    else if (ground && at - ground.at > KEEP_GROUND) ground = null;
    past.push({ at, climb, height: sensed ? ground.height : null });
    past = past.filter(p => at - p.at <= WINDOW);

    const clearance = Math.min(radar, altitude - (ground?.height ?? 0));
    const first = past[0], span = (at - first.at) / 1000;
    if (speed <= MIN_SPEED || span < 0.4) return calm();
    // How fast the ground rises under the ship: only when both halves of the last second agree, so a cliff edge or a building is no slope.
    const seen = past.filter(p => p.height != null), middle = seen[seen.length >> 1];
    const slope = (a, b) => (b.at > a.at ? (b.height - a.height) * 1000 / (b.at - a.at) : 0);
    const halves = seen.length > 3 ? [slope(seen[0], middle), slope(middle, seen.at(-1))] : [0, 0];
    const rise = halves[0] * halves[1] > 0 ? Math.sign(halves[0]) * Math.min(Math.abs(halves[0]), Math.abs(halves[1]), speed) : 0;
    const closing = rise - climb, braking = (climb - first.climb) / span;
    if (closing < 2 || (braking > 0 && closing * closing / (2 * braking) < clearance * 0.9)) return calm();
    since ||= at;
    return at - since >= SUSTAINED ? Math.max(0, clearance) / closing : null;
  };
}
