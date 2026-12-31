// What an MFD can show and how buttons and the ship's master mode change it. A view is { page, last, stop, layer, ... }:
// page is 'chart', one of the ship pages below, or a hauling page; last is the hauling page to return to.
export const SHIP_PAGES = { ship: 'SHIP', nav: 'NAV', combat: 'COMBAT', systems: 'SYS', pilot: 'PILOT', mission: 'MISSION', server: 'SERVER' };
export const HAULING_PAGES = ['stops', 'cargo', 'contracts'];
export const isShip = page => Object.hasOwn(SHIP_PAGES, page || '');
export const isHauling = page => HAULING_PAGES.includes(page);
// Button actions besides the hauling planner's: show:<page> shows a page, pageNext / pagePrev step through them.
const ORDER = ['chart', ...Object.keys(SHIP_PAGES)];
const PAGE_ACTIONS = { ...Object.fromEntries(ORDER.map(p => ['show:' + p, SHIP_PAGES[p] || 'CHART'])), pageNext: 'PAGE ▸', pagePrev: '◂ PAGE' };
export const isPageAction = action => Object.hasOwn(PAGE_ACTIONS, action || '');

const show = (v, page) => ({ ...v, page, aboard: null, last: isHauling(v.page) ? v.page : v.last });
const all = (views, f) => Object.fromEntries(Object.entries(views).map(([d, v]) => [d, f(v)]));

// Show / hide hauling: the pressed MFD decides, and both change. On shows each MFD's own last hauling page; off shows the charts.
export function toggleViews(views, dev) {
  const on = !isHauling(views[dev]?.page);
  return all(views, v => (on ? (isHauling(v.page) ? v : { ...v, page: v.last || 'stops' }) : isHauling(v.page) ? show(v, 'chart') : v));
}

// A page button: the chart button changes both MFDs, a ship page only the MFD it is on.
export function pageAction(views, dev, action) {
  if (action === 'show:chart') return all(views, v => (v.page === 'chart' ? v : show(v, 'chart')));
  const at = ORDER.indexOf(views[dev]?.page), step = action === 'pageNext' ? 1 : -1;
  const page = action.startsWith('show:') ? action.slice(5) : ORDER[at < 0 ? 0 : (at + step + ORDER.length) % ORDER.length];
  return { ...views, [dev]: show(views[dev] || {}, page) };
}

// The ship changed between NAV and SCM: show the matching page on the chosen MFDs. An MFD that shows hauling keeps it.
export const modePage = mode => ({ VEHICLE_MASTER_MODE_NAVIGATION: 'nav', VEHICLE_MASTER_MODE_SCM: 'combat' }[mode] || null);
export function modeViews(views, before, now, devs) {
  const page = modePage(now);
  if (!page || !modePage(before) || page === modePage(before)) return views;
  return Object.fromEntries(Object.entries(views).map(([d, v]) => [d, devs.includes(d) && !isHauling(v.page) && v.page !== page ? show(v, page) : v]));
}
// Out of the ship, an MFD on a page that needs one shows the Pilot page, and goes back to that page (aboard) in the next
// ship unless another page was chosen meanwhile. The chart, hauling, Mission and Server pages stay.
const NEEDS_SHIP = ['ship', 'nav', 'combat', 'systems'];
export const aboardViews = (views, aboard) => all(views, v => (
  !aboard && NEEDS_SHIP.includes(v.page) ? { ...show(v, 'pilot'), aboard: v.page } :
    aboard && v.page === 'pilot' && NEEDS_SHIP.includes(v.aboard) ? show(v, v.aboard) : v));
export const modeDevs = choice => ({ both: ['mfd-l', 'mfd-r'], 'mfd-r': ['mfd-r'], off: [] }[choice] || ['mfd-l']);

// Bezel labels { buttonN: text } of the page buttons.
export const pageLabels = (assigned = {}) => Object.fromEntries(Object.entries(assigned).filter(([a, t]) => t && isPageAction(a)).map(([a, t]) => [t, PAGE_ACTIONS[a]]));
// Which page button the MFD is on now.
export const currentButton = (assigned = {}, page) => assigned['show:' + page] || null;
