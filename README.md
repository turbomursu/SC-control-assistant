# Star Citizen Control Assistant

A standalone, loopback-only graphical binding workbench for **Star Citizen LIVE**.

## Install

Windows 10 or 11 (64-bit) with Microsoft Edge. Node.js is included and no administrator rights are needed.
Download from [Releases](https://github.com/turbomursu/SC-control-assistant/releases/latest):

**Installer (recommended):** `SC-Control-Assistant-Setup-<version>.exe`

1. Run it. It is not signed, so Windows may warn you: click **More info**, then **Run anyway**.
2. Choose the folder, or keep the suggested one (`%LOCALAPPDATA%\Programs\SC Control Assistant`), and click **Install**.
3. Open **MFD Charts**, **Start Editor** or **Hauling Planner** from the Start menu.

**Zip (nothing is installed):** unzip `SC-Control-Assistant-<version>.zip` somewhere you can write to, such as Documents
(not Program Files), and double-click one of the `.cmd` files in it. `START HERE.txt` has the short version of this page.

### Linux

For 64-bit Intel and AMD computers. Node.js is included and root is not needed.

1. Download **SC-Control-Assistant-<version>-linux-x64.tar.gz** from the releases page and unpack it.
2. In the unpacked folder run `sh install.sh`. It asks where to install and looks for Star Citizen in the usual Wine
   prefixes (LUG Helper, Lutris, Bottles, Heroic, Steam, `~/.wine`). If it is not found, type the folder that holds `LIVE`.
3. Start **SC Bindings Editor**, **SC MFD Charts** or **SC Hauling Planner** from the menu, or run
   `~/.local/bin/sc-control-assistant editor` (or `mfd`, `hauling`).

- **MFD screens:** in MFD Charts choose **Open MFD-L window**, drag it onto that screen and press F11. It opens there from
  now on. Closing all its windows ends MFD Charts. Its window has the MFD buttons and the ship page options; the cargo ship
  and contract fixes are in the Hauling Planner window.
- **Needed besides:** Chromium, Google Chrome, Brave or Edge for MFD Charts and the planner window; Python 3 to read the
  MFD buttons; Tesseract and a screenshot tool (grim, spectacle, gnome-screenshot or maim) for the mobiGlas scan. The
  installer says what is missing.
- **MFD buttons do nothing:** run `sudo usermod -aG input $USER`, then log out and in.
- **Not on Linux:** FoxVox (spoken alerts and voice commands), which is a Windows program.
- **Update:** run the new `install.sh`; the `data` folder is kept. **Uninstall:** run `uninstall.sh` in the install folder
  (`--purge` also deletes your settings).

### First use

1. **Game folder:** Star Citizen is found by itself in `C:\Program Files\Roberts Space Industries\StarCitizen`. If yours is
   elsewhere, open **Start Editor**, click **Game folders…** and add it. See [Game folders](#game-folders).
2. **MFD screens:** in the MFD charts window, choose the monitor for each MFD, or leave them on **Auto**. **Identify
   screens** shows which is which. See [MFD screen charts](#mfd-screen-charts).
3. **Live ship pages:** turn on **Game Telemetry** in Star Citizen's options. Then give the pages their MFD buttons on the
   **Ship pages** tab; **Use suggested buttons** fills them in. Without MFD screens, open http://127.0.0.1:4190 in a browser
   while MFD Charts or the editor is open.
4. **Spoken alerts and voice commands (optional):** install FoxVox, a separate Windows program, then start MFD Charts
   again. It starts FoxVox with the Star Citizen library. Set a push-to-talk button and the alert levels on the
   **FoxVox** tab. See [FoxVox](#foxvox-spoken-status-and-alerts).

### Update

- **With the installer:** run the new one and choose the folder of the old version, also one you unzipped by hand. It closes
  the app if it is open. The `data` folder with your settings and projects is kept.
- **With the zip:** unzip the new version into a new folder and copy the `data` folder from the old one into it.
- **If you use FoxVox:** close it, then start MFD Charts again. FoxVox keeps its plugins in use while it is open, so new
  ones wait until it is closed.

### Uninstall

Windows **Settings > Apps > SC Control Assistant**. It asks before deleting `data`. For the zip version, delete the folder.

## Start

- **MFD Charts** (`MFD Charts.cmd`): button charts, live ship pages and the hauling planner on the MFD screens. It runs in
  the tray.
- **Start Editor** (`Start Editor.cmd`): the controller viewer and bindings editor at **http://127.0.0.1:4173**. Keep its
  console window open; close it or press Ctrl+C to stop. Running it again opens the app that is already running.
- **Hauling Planner** (`Hauling Planner.cmd`): only hauling, in one window (see
  [Hauling planner without MFDs](#hauling-planner-without-mfds)).

**From source:** needs Node.js 22+ and a modern browser; there is no build step and no `npm install`. Use the same `.cmd`
files, or `npm start` for the editor. Set `SC_EDITOR_PORT` to change its port. `node tools/release/build-app.mjs` builds the
zip and the installer (with Inno Setup 6) from the committed files into `dist\control-assistant` (version from
`package.json`); `node tools/release/build-linux.mjs`, run on Linux, builds the Linux package. From source on Linux:
`node server.mjs --open`, `node tools/linux/mfd-window.mjs` and `node tools/hauling/app.mjs`.

## Controller viewer (main page)

The main page shows only the controller photo. **Press any button, hat direction
or move any axis**: the page switches to that controller's photo and lists every
action bound to it beside the image, grouped by situation (SCM, NAV, ship combat,
mining, salvage, FPS, general). Activation modes (hold, double tap…) and
modifier combos are tagged. Recent presses are chips in the footer.

- **Bindings from** lists the profile of each game folder (*LIVE profile*,
  *HOTFIX profile*…; see [Game folders](#game-folders)) and the editor project.
  Game profiles are read-only. Picking another game folder makes it the active one
  for the whole app, including the bindings editor and the MFD charts.
- Only explicit, non-blank rebinds in the XML are listed. Blank per-device
  overrides are unbinds; game defaults absent from the XML are not invented.
- **Slot (`jsN`) dropdown**: the `jsN` in front of the input (e.g. `js8` in
  `js8_button3`) is a dropdown listing js1–js16 plus any other slot in the profile,
  each with its device and how many actions that input has there. Picking one,
  e.g. js8 → js6, re-slots **every** control of that controller interface and is
  remembered; **Auto** returns to detection. Identical interfaces (in SimAppPro's
  multi-interface mode a WINWING device exposes several that share one product
  GUID) cannot be told apart from
  the XML, so Auto shows the *likely* slot (the only matching slot with bindings on
  that input). Controllers without a slot identity (e.g. MFD1-L) show nothing until
  you choose; unidentified referenced slots such as js13/js14 are marked.
- **Input number**: with direct reading, button numbers are the device's HID
  button usages (SC `button<n>`); with the browser fallback, browser button *n* is
  shown as SC `button<n+1>`. Axes follow
  HID order (`x, y, z, rotx, roty, rotz, slider1, slider2`) and the POV hat as
  `hat1_up/right/down/left`. These are probable, not verified in game.
- **The pressed control on the photo**: a control that is already placed lights up
  on the photo while you hold it (axes while they move) and is tagged with its spot
  name and action count. The first time you press a control that isn't placed yet,
  the photo shows dashed dots for that controller's buttons/hat directions (or axes)
  and a banner below it. Click the matching dot, or anywhere on the photo, once.
  Dots already used by another control are hidden. **Move marker on photo** /
  **Remove marker** fix a wrong pick. Anchors you calibrated in the old editor are
  highlighted automatically.
- **All controllers are read directly.** Browsers expose at most four controllers
  (and only after a press), so the viewer reads every HID game-controller
  interface through a small read-only Windows helper (`tools\hid-reader.ps1` +
  `tools\HidReader.cs`, built-in Windows PowerShell; it only opens devices for
  shared reading and never writes to them). The server starts it when the page
  opens (about 1–2 s) and stops it 15 s after the last page closes. The footer
  says "Reading directly (all interfaces): …". The WINWING devices currently
  report one interface each (the throttle 128 buttons, the Orion joystick 42); a
  device that reports several is shown as "interface N of M". Switches already on when the page
  opens are not treated as presses. If the helper can't run, the page falls back
  to the browser (max. four controllers; Edge or Chrome). Set
  `SC_EDITOR_HID=off` to disable it. Slot choices made with the browser fallback
  are keyed differently and may need to be chosen again.

Viewer choices are stored in `data\viewer-preferences.json`; it never edits XML.

### Finding an action

Type in **Find action or input** in the header (or press **/**). Every word must
appear in the action name, its action map or a bound input, so `landing`,
`quantum spool`, `spaceship targeting` and `js2_button12` all work; a combo is
also found by each of its inputs. Bound actions are listed first.

- Each result lists the action's explicit bindings with the controller they are on,
  traced through the slot's product GUID in the XML (e.g. *Orion 2 Throttle /
  StrikeAce EX II · js2_slider1*). Keyboard, mouse and gamepad inputs are named as
  such; slots without a device identity say so.
- Every found binding that has a place on a photo (a control you marked, or an
  old-editor calibration) lights up green, and the controller tabs show how many.
  Click a binding (or press **Enter** for the first one) to jump to its controller
  and view; it pulses and is labelled with the action.
- A binding that isn't on a photo yet is dashed: press that control once and mark it.
- Pressing any control, **Esc** or clearing the box returns to the normal view.
  Search is read-only, like the rest of the main window.

### Comparing layouts

**Compare with A / B** (header) puts up to two other layouts beside the bindings
source. Press a control and the panel becomes a table: one row per action bound to
that control in any of the layouts, one column per layout (✓ with activation tags,
or —). Rows that differ are highlighted, and the heading counts them.

- The pickers list every XML in the game's export folder
  (`LIVE\user\client\0\controls\mappings`, read-only, newest first), layouts
  imported into this tool, and layouts this tool saved.
- **Import XML…** copies chosen exported layout files into the tool's reference
  library (`data\references.json`) and fills an empty A/B slot. Game files are not
  touched.
- jsN numbering can differ between exports. If the control's jsN in another layout
  isn't that controller's product but exactly one slot is, that slot is used (shown
  under the column heading); otherwise the same jsN is assumed and a warning
  says why.
- Only explicit, nonblank rebinds are compared; game defaults absent from an XML
  are not shown.
- The choices are remembered; choose "none" to go back to the plain list.

### Editing

The main window only shows bindings; it never changes them. Bindings are normally
edited in the game. For edits outside the game (resorting jsN slots, drawing
bindings onto the photos, exporting a layout XML), **Bindings editor ↗** in the
header opens the bindings editor in its own window; clicking it again brings that
window back. When **Bindings from** is the editor project, the main window shows
the project's latest saved state whenever it is focused again.

The control inspector is kept under **Reference pages** (`/legacy/controls.html`).

## MFD screen charts

Double-click **MFD Charts.cmd** to show button charts on the MFD1-L and MFD1-R
screens. It starts minimised: click **MFD charts** on the taskbar or double-click the tray icon to open its window. The
first start on a computer shows the window. Untick **Start minimised** at the bottom of it to open it every time.
The window shows live
status, including every jsN controller the game reports. Each one shows its device
name, which chart it feeds and its number of bindings in the active profile. Slots
the profile binds but the game did not report are marked as such. The window has Refresh images, Open folder, **Restart** and **Exit** buttons.
The **MFD-L screen** and **MFD-R screen** lists choose the monitor for each chart:
**Auto** (the portrait screens, left to right), **None** (don't show it) or any
connected screen. Use them when the monitor setup changes. Choosing the screen the
other chart is on swaps the two charts. **Identify screens** shows each screen's name
on it for a few seconds. The choice is saved in `data\mfd-charts\settings.json`. A
chosen screen is found again by its name and position, so it still works if Windows
renumbers it or it moves. While it is disconnected, its chart is not shown.
Its **Closer / Wider / Default** buttons adjust the spacing of the bezel button
labels while you watch the MFDs. The middle button on each edge stays put. The
value is saved in `data\mfd-charts\settings.json`: 0.15 of the screen width by
default, from 0.08 up to 0.18.
The window also shows the ICP keybinds from the active profile. The **Chart** tab
shows the labelled ICP drawing (`tools\mfd-charts\icp-panel.png`, a user-supplied
WINWING ICP drawing), with every bound control's actions joined to the control by
a line. Inputs without a verified spot on the drawing are listed below it.
Double-click the chart to open it full size (`data\mfd-charts\icp.png`). The
**List** tab shows the same bindings as a table: buttons, then hat directions,
then axes. Both update when the profile or the ICP's jsN slot changes.
Physical names come from the numbered ICP picture (button N = game input bN, e.g.
COM1 = b1, T-ILS 1 = b7, RCL = b10, WX = b29, FLIR up/down = b30/b31). The
wheels are SYM = axis y, BRT = axis roty, RET DEPR = axis x and CONT = axis rotx.
Inputs not identified on the picture (such as hat1, slider1, b26 and b28) stay
unnamed. The window can be resized and maximized.
The **Joystick** (Orion, `joystick.png`) and **Throttle** (Orion 2 throttle with
the StrikeAce EX II grip, `throttle.png`) tabs work the same way. Their charts use the app's device photographs, cropped to
the area of the press-to-show markers you saved in the viewer
(`data\viewer-preferences.json`), so a control is only placed where you marked it.
Names come from the marker's spot; position-only markers are shown unnamed.
Bound inputs without a marker (for example Orion b3, b19, rotx and roty) are
listed below the pictures. Orion buttons from the second SimAppPro interface
(#1) are numbered b33 onwards; this is inferred, but it matches the profile.
If a control has several markers (for example from before a device's USB ID
changed), the last one saved is used, so marking it again replaces the old one.
Closing the window only minimizes it. The tray icon has the same commands;
double-click the icon to bring the window back. Press Esc on a chart to quit.

### Ship pages (live ship data)

Besides the button chart and the hauling planner, each MFD can show live pages from Star Citizen's own Game Telemetry
(turn it on in the game options): **Ship**, **Navigation**, **Combat**, **Systems**, **Pilot**, **Mission** and **Game and
server**. The data is only read; the app never sends anything to the game.

- The **Ship pages** tab of the MFD charts window assigns an MFD button to each page: click a box, then press the button.
  **Use suggested buttons** fills the top row and leaves out buttons that are taken. There are also *Next page* and
  *Previous page*. A page button changes its own MFD; *Button chart* and *Show / hide hauling* change both.
- When the ship changes to NAV mode the MFD shows Navigation, and in SCM mode Combat. Choose MFD-L (default), MFD-R, both
  or neither. An MFD that shows hauling keeps it.
- Out of the ship, an MFD on Ship, Navigation, Combat or Systems shows Pilot, and goes back to its page in the next ship.
- Combat draws the shield faces as a square around the hull, in the middle of the page. The game sends them as numbers without names, so which
  number is front, rear, left or right is a setting on the same tab (1 front, 2 rear, 3 left, 4 right until you change it).
- A dash means that the game did not send a value. In a turret it sends 0 for fuel and countermeasures, and with the
  engines off 0 for fuel; those show a dash.
- The Pilot page shows the aUEC balance.

The full ship page is a web page: **Ship page** on the main page, or **http://127.0.0.1:4190** while the editor or the MFD
charts are open. `http://127.0.0.1:4190/test` shows it with made-up data, and
`http://127.0.0.1:4190/mfd?page=combat&test=3` one MFD page. `/values` is a plain list for voice programs such as FoxVox; it
leaves out the balance. `SC_SHIP_PORT` changes the port (`off` turns the ship data off). The code is in `tools\ship`; the
telemetry's layout is read from the game's `StarCitizen.exe` and kept in `data\ship\schema.json` until the game is updated.

The tray program does four things:

- Finds the portrait screens. It treats the left one as MFD-L and the right one
  as MFD-R, then remembers their positions in `data\mfd-charts\displays.json`.
  If a screen disappears or comes back, it shows a notification.
- Runs `tools\mfd-charts\mfd-charts.mjs --watch` hidden in the background. That
  watcher reads the active game folder's `actionmaps.xml`, its `Game.log` and
  your saved button markers. Which device is which jsN comes from the profile's
  device list (`<options type="joystick" instance="N" Product="…">`), which the
  game keeps current when you reorder devices. The jsN list in `Game.log`
  (including the latest `pp_resortdevices` dump) only adds devices the profile
  does not list yet, because the game's later dumps can leave devices out.
  Switching the active game folder moves the charts with it;
  `--sc-root <folder>` (and `--sc-profile <name>`) pins a folder instead.
- Renders `mfd-l.png` and `mfd-r.png` (one square image the width of the screen)
  with Edge, but only when something changed, and the hauling planner pages
  (see below).
- Reloads each chart when its image changes, aligned to the bottom of the screen.

It only reads the game folder. When the game is not running, the charts use the
last session's log.

Options are passed to the launcher, for example `"MFD Charts.cmd" -Swap`:

- `-Swap` exchanges the left/right roles when both are on Auto.
- `-Left`/`-Right \\.\DISPLAYn` names the screens explicitly; this overrides the
  screens chosen in the window.
- `-Align Top|Center|Bottom` sets the image alignment.
- `-NotTopMost` stops the charts staying above other windows.
- `-NoWatcher` shows the images without updating them.

Run `node tools\mfd-charts\mfd-charts.mjs --once` to render the images once.

Limitations:

- Button positions come from the press-to-show markers. A button without a
  marker sits between its neighbours, or is listed in the centre.
- Bezel positions are approximate; adjust the spacing in the MFD charts window.
- SimAppPro 4X32 marker numbers are converted as interface #k button b →
  button 32k+b+1. This conversion is inferred.

### FoxVox: spoken status and alerts

With FoxVox installed, MFD charts starts it with its own Star Citizen library: spoken warnings about
hits, low shields, hull, fuel and boost, low health and oxygen, hunger, thirst and a missing helmet, "Collision! Collision!" when the ship would hit the ground within 10 seconds, "Shields full" once they have recovered, voice commands such as "fuel status", and Left Alt + H
to put on a helmet that hangs on your suit where the air can't be breathed. The **FoxVox** tab turns the automatic start off
and opens the push-to-talk and alert level settings. A FoxVox that is already open is left alone, with the library it has.
The collision warning works above 50 m/s, repeats every 3 seconds and stays quiet while you brake hard enough to stop in time.
`collision = 10` in `alert-levels.txt` sets the seconds. The game gives the height above ground but no distance to ships,
stations or asteroids, and it senses high ground only from nearby, so over mountains the warning can come later than that.
The library, plugins and settings FoxVox uses are in `data\foxvox`; the sources are in `tools\foxvox` (`build.cmd` builds
the plugins with the .NET 8 SDK).

### Hauling planner

The **Hauling** tab of the MFD charts window plans your accepted cargo contracts:
the order of stops and how to load the hold. Either MFD can show it instead of
its button chart.

- **Contracts** are read from the active game folder's `Game.log`: the contract
  title, each `Deliver 0/N SCU of <cargo> to <place>` objective, the objective
  markers (positions) and what is picked up, delivered, finished or abandoned.
  Contracts carried over from an earlier game session are looked up in
  `logbackups` (remembered in `data\hauling\contracts.json`).
- **Places** come from the Star Citizen wiki API
  ([api.star-citizen.wiki](https://api.star-citizen.wiki), cached in `data\hauling`
  for a week, so the first start needs internet). Pickups have no name in the
  log; their marker position is matched to the nearest known station, city or
  outpost in the planet's, moon's or Lagrange point's frame.
- **Missing cargo and amounts:** when `Game.log` does not say what a contract carries, it is looked up by the contract
  type's id in the same API (kept in `data\hauling\contract-types.json`), with the biggest box size of each cargo. Where
  the game picks the amount at random it stays **? SCU** until you scan or enter it. The game marks only the first lot of
  each place, so lots without a marker belong to the marked one before them.
- **Ships and cargo grids** come from the same API (`cargo_grids`: cells of
  1.25 m, the largest box each grid takes, and whether the grid is external).
  Choose your ship in the tab. The API has no door data and no grid positions,
  so **Cargo access** sets the open sides of each grid: Front (towards the
  nose), Rear, Left, Right and Top. Tick Front and Rear for doors at both ends,
  Left and Right for side doors, and every side for an external grid such as the
  Raft's or a Hull's. Grids the API marks external start open on every side,
  the others at the rear; the API also marks some enclosed holds (Caterpillar,
  Ironclad) external, so check them.
- **Overloading:** the same dialog sets the ship's **off-grid** spots: how many
  boxes of each size (1, 2, 4, 8, 16, 24 or 32 SCU) fit outside the grids, in the
  cabin or on the ramp. A spot also takes smaller boxes that add up to it, so a
  32 SCU spot holds 2×16 or 4×8. The route may then carry the ship's SCU plus the
  spots. Boxes go on the grids first; once the grids are full, they go to the
  fullest spot that takes them. Stops
  show `hold 216/192 (24 off grid)`, and the CARGO page lists the off-grid boxes
  under the grids. Off-grid boxes are assumed reachable at any stop. A ship with
  an external grid (any grid open on every side, like the Raft or Hull series)
  cannot be overloaded; the spots stay saved but are not used.
- **Ship settings** (open sides and off-grid spots) are kept per ship in
  `data\hauling\ship-settings.json`, separate from contract fixes, so they last
  across sessions and **Clear all fixes**: add spots as you find more room.
- **The route** visits each place once where possible. Stops of different
  contracts mix freely; the only rule is that a contract's pickup comes before
  its drop-off. Each stop unloads before it loads, and the hold never holds
  more than the ship's SCU. Contracts with several stops (one pickup to several
  drop-offs, or several pickups to one drop-off) are routed stop by stop, mixed
  with every other contract. Up to about a dozen stops the order is the
  shortest; above that it is the best order found, improved by moving single
  stops (shown as approximate). Distances are straight lines between places
  (`jump` for another system), not flight paths.
- **Each lot names its other end** on the STOPS page: a pickup shows where the
  cargo goes (`▲ 40 SCU Scrap → Port Tressler`), a delivery where it came from
  (`▼ 40 SCU Scrap ← Everus Harbor`), also once it is on board.
- **Contracts are lettered** A, B, C… on the STOPS page and in the window, and
  the footer lists each contract's stops in order (`A 1→3 · B 2→4→5`). The game
  does not say how much each pickup of a several-pickups contract hands out, so
  the total is shared evenly and shown with `~` (`~4 SCU`) until you set a lot's
  SCU in the window.
- **The loading plan** uses the boxes the freight elevator hands out: each
  delivery on its own (contracts and deliveries are never combined), biggest
  boxes first up to the contract's container limit, so 8 SCU at max 4 is 2×4 and
  7 SCU is 4 + 2 + 1. The limit comes from the mobiGlas scan; without one, the
  biggest box the ship takes is assumed. Each box goes only into a grid that
  takes its size. A box with no room is never split; it is listed in red as
  `no room` and counted in `N SCU DOES NOT FIT`. Cargo for later stops is placed furthest from
  every open side (the middle, with doors at both ends; underneath, in an
  external grid), on full support, filling one grid before the next and keeping
  the spots right at the openings for last. If that does not fit, it packs by
  box size instead ("packed by size"). The CARGO page shows each layer from
  above (front at the top, open sides in yellow), coloured and numbered by
  drop-off stop, and the boxes to request at the freight elevator. At a stop
  that unloads, it first lists what comes off there, with its boxes and grid,
  and draws those boxes dashed where they were.
- **Contracts page:** every contract with its lots, the stops they go between,
  and whether each is to pick up, on board or done. Previous / Next stop
  scroll it; Stops / cargo page or the Contracts page button again goes back.
- **Unknown amounts:** many contracts write only their markers to `Game.log`,
  not the cargo or SCU. Open the contract in the mobiGlas and press the MFD
  button assigned to **Scan mobiGlas contract**: the screen is read with
  Windows' built-in text recognition (`tools\hauling\ocr.ps1`, English must be
  an installed Windows language) and matched to the accepted contract by its
  title and drop-off places (`data\hauling\scans.json`). Without an MFD
  button, use **Scan now** on the window's MFD buttons tab: it waits 3 seconds
  so you can switch to the game, then reads the screen and shows the result
  below the buttons. Or fix it by hand.

In the tab:

- **Ship** and **Cargo access / off grid...** (see above). With **Use the cargo ship I fly** ticked, the ship changes by
  itself when you pilot another cargo ship (needs Game Telemetry). Fighters, ground vehicles and ships where you are only
  crew do not change it, and a ship you choose yourself stays until you fly another cargo ship.
- **MFD-L shows / MFD-R shows:** Button chart or Hauling planner.
- **Contracts:** one row per delivery. Click a column header to sort by it
  (again to reverse; ▲/▼ marks it). **Boxes** lists the planned box sizes for
  each delivery (such as `2×16, 1×8`), and in red those with no room in the hold.
  **Edit / fix** sets the cargo, SCU,
  pickup or drop-off place (the place names autocomplete from the wiki list);
  **Mark done / not done**, **Hide contract**, **Show hidden**, **Add contract**
  (by hand), **Delete manual** and **Clear all fixes**. Fixes are saved in
  `data\hauling\overrides.json`; the plan is in `data\hauling\plan.json`.
- **MFD buttons:** click a box, then press the MFD button to use for that
  action: Show / hide hauling, Next stop, Previous stop, Stops / cargo page,
  Contracts page, Cargo layer up / down, Mark stop done and Scan mobiGlas contract. Each MFD has
  its own buttons, stop and page. Show / hide hauling switches both MFDs at
  once: each returns to its own last page (stops or cargo), or both go back to
  the button charts. A button that is also bound in the active game
  profile is marked, because the game reacts to it too. The buttons are read with
  the app's read-only HID reader while the window runs; navigation buttons only
  act while the MFD shows the planner. The planner pages label them on the bezel;
  the button chart labels Show / hide hauling and Scan (the two that work there)
  in orange with an APP tag, next to any game binding on the same button.
- **Preview:** both MFD pages as rendered.

The watcher renders `hauling-l.png` and `hauling-r.png` next to the charts and
keeps them current; `view.json` holds what each MFD shows. `--no-hauling`
turns the planner off. Not included: rewards, time limits, fuel, and
quantum-travel routes.

#### Hauling planner without MFDs

Double-click **Hauling Planner.cmd** for the planner on its own, in one window
(a Microsoft Edge app window, no MFDs or MFD charts needed). It keeps the plan
current from `Game.log` the same way and shows:

- **Route and cargo:** the stops on the left and the loading plan on the right.
  Click a stop (or use the arrow keys) to see what to load there; Page Up /
  Page Down change the cargo layer. **Mark stop done** does what the MFD's DONE
  button does.
- **Contracts:** the same list and fixes as the MFD charts window's Contracts
  tab (edit, done, hide, add by hand, delete, clear).
- **Ship**, **Cargo access / off grid…** and **Scan mobiGlas in 5 s** (switch to
  the game before the countdown ends; the scan reads the screen the game is on).

It uses the same files in `data\hauling` as the MFD charts window, so both can
run at once and see each other's changes. The window runs on `127.0.0.1` only,
behind a token made at each start; its Edge profile is `data\hauling\window`
and its log `data\hauling\desktop\app.log`. Closing the window ends it;
starting it again while it runs opens another window on the same planner.

**Installer:** `node tools/release/build-hauling.mjs` builds the planner on its own
for other computers into `dist\hauling-planner`: a per-user installer
(`SC-Hauling-Planner-Setup-<version>.exe`, no administrator rights needed), a
portable zip, the install instructions (`tools\release\INSTALL.md`) and SHA-256
sums. It bundles this computer's `node.exe`, compiles the launcher and installer
(`tools\release\launcher.cs`, `setup.cs`) with the C# compiler that comes with
Windows, and runs the packaged planner once before zipping it. The version is in
`tools\release\hauling-version.json`. Installed copies keep their data in
`%LOCALAPPDATA%\SC Hauling Planner` and choose the game folder with the window's
**Game** button.

## Bindings editor

Opens in its own window from **Bindings editor ↗** in the main window's header, or
at `http://127.0.0.1:4173/editor.html` (the old `/legacy/editor.html` address
forwards there). It edits a local project, never the game's files.

1. On first launch, the app reads the active game folder's `actionmaps.xml`
   **without modifying it**. Later launches restore your local project.
   **Read LIVE profile** (named after the active game folder) reads the game again; **Import XML** accepts a fresh in-game layout export.
2. Select one of the five device photographs. The Orion has two views and the
   Orion 2 throttle three (base panel and two grip views).
   Click an anchor, then **Calibrate mapping**. Enter its exact Star Citizen input
   (`js2_x`, `js1_button20`, etc.) and how you verified it.
3. Obtain that mapping by binding a known physical control to a test action in
   LIVE, exporting a test layout, and inspecting the resulting input. Browser
   controller observation is only a reference: it never assigns SC slots or
   converts browser button indices. Record each logical interface separately.
4. Drag the circle at the right of an action card onto a picture anchor. The line
   adds a real XML rebind. Dropping onto an uncalibrated anchor opens calibration
   before making any XML change. Alternatively select an action and an anchor,
   then click **Connect selected action**.
5. Enable **Place / move anchors** to drag anchors into place or click the photo
   to add a control. Disable it to draw connections. Add separate anchors for
   additional hat/switch directions, axes, accessories or hidden controls.
   **Show bound actions** (on by default, remembered per browser) labels every
   calibrated anchor with its explicit bound actions, in side columns with
   leader lines. Labels follow the situation tab and **Include shared
   controls**, show at most three actions (hover the anchor for the full
   list), and highlight the selected action in gold. Blank per-device unbinds
   are not shown. Uncalibrated anchors have no label because their SC input is
   unknown; use the Control inspector for those inputs. The labels are view-only.
6. Use the inspector to edit individual inputs or add keyboard combinations.
   **Capture keyboard** previews common key tokens; review them before adding.
   Browser-reserved shortcuts, non-US punctuation and less common keys may need
   a manually entered token from a LIVE export. Keyboard `kb1_z` stays a key.
7. **Axis settings** edits only existing inversion, exponent and deadzone
   attributes. It does not guess the correspondence between action IDs and
   option-node names. Other settings survive unchanged.
8. **Export layout XML** writes a NEW uniquely named layout to `data\exports`.
   A download link is also provided. Copy that file yourself into
   `LIVE\user\client\0\controls\mappings`, then use LIVE's Advanced Controls
   Customization / Control Profiles import. Back up the game settings first,
   review in-game device assignments, and test the controls.

### Resorting devices (pp_resortdevices)

Open **Controller slots**. Under a jsN slot, pick the other slot in **Resort jsN
with** and click **Swap**. This changes the project the same way the game console
command `pp_resortdevices joystick A B` changes the game's profile (the command is
shown and can be copied):

- every `jsA_` input becomes `jsB_` and back, including blank overrides;
- the axis settings inside the two joystick `<options>` (invert, exponent…) trade
  places;
- each `<options>` keeps its `instance` and `Product`, so each device stays on its
  slot and then does what the other slot did.

**Undo** reverses a swap, and swapping the same pair again also undoes it. The
dialog lists the swaps in order; **Export layout XML** writes the result as a new
layout file. To resort the game's current bindings, click **Read LIVE profile**
first (the LIVE profile itself is never written). The command's effect on the file
is based on observations of SC 4.10 by the
[bindsight](https://github.com/w00zla/bindsight) project, which also saw the game
leave two blank overrides unmoved; this tool moves every token. Not verified in
game by this tool.

## Preservation and device identity

- **Situation filters** separate SCM flight handling, NAV travel, salvage, mining,
  ship combat and FPS/on-foot actions. ("SCP" is interpreted as SCM.) Suggestions
  come from imported actionmap/action identifiers, not verified runtime mode
  restrictions. Common flight/system controls appear in multiple ship situations;
  turn off **Include shared controls** to focus on dedicated actions.
  **Situation groups** in the action inspector allows multiple custom memberships.
  These are saved in project backups, not XML, and reset on a new XML import.
  **All situations** retains access to every action, including unsorted ones.
  Filtering never drops hidden actions from export or changes their bindings.
  The **Action group** dropdown lists only groups belonging to the selected
  situation and the current **Include shared controls** setting; an incompatible
  previously selected group is cleared automatically.
- **FPS is keyboard and mouse only.** Its diagram shows common keyboard keys,
  mouse buttons and wheel inputs instead of controllers. Drag an action to an
  input, or select an action and click the input; capture/manual entry covers
  other keys, combinations and mouse axes. Input search, binding summaries,
  suggestions, edits and per-device unbinds in FPS are limited to `kbN_` / `moN_`.
  Controller bindings are hidden, not deleted. **All imported actions** still
  exposes FPS actions without an explicit keyboard/mouse binding so one can be
  assigned without inventing defaults. Switch to **All situations** to edit
  preserved controller bindings.
- Imported XML is retained as a DOM, not rebuilt from a binding-only model.
  Unknown elements, comments, attributes, settings, alternate bindings and
  per-device blank overrides are retained. XML formatting may change.
- Saved profiles use an `ActionMaps > ActionProfiles` wrapper. Layout export
  converts this to a single `ActionMaps` root. A CustomisationUIHeader is reused
  from the existing export where available, or generated with required devices.
- `input="js4_ "` suppresses defaults for **js4 only**. Connecting a js4 input
  replaces that blank, preserving any extra rebind attributes. Other-device
  blanks are unchanged. **Remove override** removes an entry and can restore a
  game default; **Unbind device** explicitly writes the per-device blank.
- The five physical devices report one logical interface each (seventeen in
  SimAppPro's earlier multi-interface mode). This is **not** SC slot ordering. Product GUIDs may be shared across interfaces. The app never
  collapses slots by product ID, rewrites Product identities, or guesses slot
  assignments. `js13` / `js14` in the initial active profile have no Product
  identity and remain unresolved. The controller-slot screen supports local
  association notes; anchor mappings are independent per interface.
- There is no bundled possibly stale default-action catalog. Action labels are
  readable versions of imported IDs. Missing defaults are not called unbound.
  Add a missing action only with its exact current LIVE actionmap/action ID.
- Situation suggestions and input reuse are not treated as conflicts or game
  mode gating. Mining and salvage are work contexts, not extra master modes.
  Lines show connections for the selected action and current photograph only.
- New XML imports clear picture calibration and slot notes to avoid silently
  applying a previous runtime's slot ordering. Undo or restoring a project backup
  recovers the old calibration.

## Control inspector and reference suggestions

Open **Control inspector** from the editor, or visit
`http://127.0.0.1:4173/legacy/controls.html`. The editor saves pending edits before this
navigation. The new page is read-only: select a logical input to see **every**
action explicitly bound to that button, hat direction, axis or key, across all
situations. Each joystick input prominently shows its `jsN`, XML product identity,
calibrated picture anchors and any user association notes. Missing identities
(including js13/js14 in the initial profile) and shared product GUIDs remain
explicitly unresolved/ambiguous.

The list contains observed XML inputs and calibrated anchors, not invented
hardware button ranges. **Inspect another exact SC input** lets you examine an
unbound control; manually entered targets are marked unverified. Blank per-device
overrides are never mistaken for physical buttons. **Suggestion situation** filters
recommendations, not the list of actions already bound to a control; FPS also
restricts the controls/references to keyboard and mouse. FPS-only actions are
never suggested for controllers, even with All situations selected.

Suggestions cite actual nonblank assignments from the previous LIVE export and
three read-only profiles in the installed SC Profile Editor's `example-profiles`
directory (TWCS/T.16000M, HOTAS, and DualVPCAlphas). No third-party program files
are changed or bundled into this app. Missing/broken references are reported.
Add your own exported XMLs with **Add reference XML**. Uploaded copies persist
separately in `data\references.json` (up to 20 files, 1 MB each, 5 MB total).
They are not merged into your workspace or included in project backups.

Ranking prefers the same product and logical input token, but **even that does
not establish physical equivalence**. Repeated product GUIDs lower confidence.
Other suggestions are explicitly labeled same-token or same-input-kind ideas.
Axes are never compared to buttons, already-bound actions are excluded, duplicate
reference content does not inflate evidence, and action IDs absent/ambiguous in
the imported project are not suggested. Historical examples are not verified
LIVE defaults; review their suitability and in-game behavior.

**Prepare in editor** opens the existing action and prefills the target input.
It does not apply anything until you click **Add binding** in the editor.
This preserves the XML settings and per-device-blank handling of the regular
editor. Reference files can be excluded with checkboxes, or uploaded copies
removed without touching their original files. **Refresh saved project** picks
up edits made in another tab; only saved work is inspected.

Each card in the Controls list shows its explicitly bound actions (up to four,
then "+N more") and the **most likely alternative** from the enabled reference
files. That is the top suggestion with at least a same-input-token match.
Same-product matches rank above token-only matches, and ties go to the action
found in more reference files. Weaker "some other button" ideas appear only in
the detail list. Hover over a card's alternative to see its evidence. The
alternative is a hint, not a binding.

### Observing real controller input

On the inspector page, click **Start observing**, keep the page focused, and press
a button or move an axis. All observed inputs are retained in a selectable list:
simultaneous buttons, coupled axes, held switches and additional interfaces never
replace the user's selection. Axis readings are compared with the position at
the start of observation; use **Clear / reset axis baseline** at rest and adjust
the movement threshold if there is noise. Released inputs remain selectable.
**Stop observing** freezes the list; backgrounding the page also stops capture.

Choose the relevant observation, enter its **verified SC input** (such as
`js1_button20` or `js2_x`), confirm it, and click **Inspect verified input**.
Browser indices are zero-based browser identifiers, **not SC button numbers or
jsN slots**, and no conversion is guessed. Confirmed associations are reused only
when you explicitly select that observation again during the same connection
session. They are cleared on restart/reset, project refresh or disconnect; they
are not durable calibration or XML edits. Axes exposed as POV hats may be matched
to an explicitly verified hat direction, but that direction is not remembered
for later axis positions.

This uses Edge/Chrome's Gamepad API locally. A controller may need a button press
before the browser exposes it, and the browser may not expose every Windows HID
interface. Missing interfaces are not assigned fake slots; use manual inspection
when they are unavailable. Controller observation is disabled in FPS.

### Hiding buttons and axes

Use **Hide this control** in a control's details to remove it from the Controls
list, and **Hide** on a detected input to stop showing it during observation
(for example, a noisy axis). Hidden detected inputs never take your selection.
Tick **Show hidden …** to see hidden items (marked dashed), then unhide them
one by one or with **Unhide all**. Exact-input inspection still opens a hidden
control.

Hiding only changes this view. It never changes XML, bindings, calibration,
suggestions or exports. Choices are saved in `data\inspector-preferences.json`.
Detected inputs are remembered by browser device name, browser index, and input
kind and number. If Windows or the browser renumbers devices after a reconnect,
a hidden detected input may reappear or a different input may be hidden.

## Local files and recovery

`data\workspace.json` stores XML, image anchors, calibration and source metadata.
Changes autosave; **Save project** flushes immediately. The previous successful
save is `data\workspace.previous.json`. **Guide & backups** can download/restore
a portable project JSON. XML exports do not contain visual calibration.
`data\viewer-preferences.json` holds the controller viewer's slot choices, input
corrections and photo markers; delete it to reset them.
`data\game-settings.json` holds the game folders; delete it to go back to the
detected channels.

## Game folders

**Game folders…** (next to *Bindings from*, and in the bindings editor) opens a
page listing the Star Citizen folders the app reads. Each entry is a channel
folder (the one holding `Game.log` and `user\client\0`, e.g. `LIVE`, `PTU`,
`HOTFIX`, `4.0_PREVIEW`, or a copy on another drive) plus the SC profile inside it
(`user\client\0\Profiles\<profile>`, normally `default`).

- Until you save, the list is detected from the RSI launcher folder
  (`C:\Program Files\Roberts Space Industries\StarCitizen`; set
  `SC_EDITOR_LIBRARY` for another one), LIVE first.
- Each entry shows what was found: the profile's `actionmaps.xml`, `Game.log`, the
  number of exported layouts and the game build. Channels found but not listed
  are offered as **+ PTU**-style buttons.
- The **active** folder is read by the viewer, the bindings editor (**Read …
  profile**, **Read previous … export**), the layout comparison (its
  `controls\mappings` folder) and the MFD charts. Switch it here or from
  *Bindings from*.
- Photo markers and slot choices are shared by all folders, since they describe
  the physical controllers.
- Game folders are only read. The app never writes inside them.

The server uses atomic workspace replacement and rejects stale multi-tab writes.
Use one editing tab. If autosave fails, download a project backup before reloading
or closing. If the on-disk workspace is corrupt, the server stops rather than
overwriting it: preserve the corrupt file, and copy a valid previous save to
`workspace.json`. To restore a downloaded project via the UI, first move the
corrupt workspace aside and restart.

The only writable files are in the app's data directory; the game profiles and
third-party editor installation are never written. Runtime requests stay on
127.0.0.1. No profile data or telemetry is sent externally.

## Device profiles

Each physical device is described by a JSON profile in `public\devices\`, listed in
`public\devices\index.json`. Changing or adding hardware means editing these files,
not the code. A profile holds:

- `id`, `name`, `maker`, `usb` (lowercase `vendor:product`, as Windows reports it)
  and `interfaces` (how many game-controller interfaces it reports);
- `gameName`: text in the device name the game reports (`Game.log`, the profile's
  `Product`), e.g. `Orion Throttle`; the MFD charts find the device's jsN with it;
- `images`: its pictures in `public\assets\` (one per view) and a `note`;
- `anchors`: the named photo spots (`id`, `view`, `name`, `x`/`y` in percent, `kind`
  button or axis). `since` marks spots added after projects already existed, so the
  old editor adds them to those projects;
- `chart` (optional): how the MFD charts tool draws the device: `mfd` (bezel labels
  on an MFD screen), `picture` (a joystick/throttle chart from the photos and your
  markers) or `icp` (the labelled ICP drawing, with `controls` names and measured
  `points`).

Spot IDs are saved in projects and photo markers, so never renumber or reuse one.
Retire a device by listing its id under `retired.devices` in `index.json`, or a single
spot under `retired.anchors`; raise `templateVersion` and add an `upgrades` note when
older projects need upgrading. The profiles are checked when the app loads, and a
mistake (repeated spot id, missing view, bad USB ID…) is reported with the file name.

## Images and limitations

Real device photographs are extracted from GPL-2.0
[Joystick Diagrams](https://github.com/Rexeh/joystick-diagrams) templates.
Original SVGs and the complete license are in `public\assets\source`; full
attribution and the pinned source revision are in the app's **Device images &
GPL license** page. `tools\extract-images.mjs` reproduces the extraction.
This application's source is GPL-2.0-only.

The Orion photographs show the F-16EX grip with the shaker kit, including the
left thumb hat. The unavailable Z-axis adapter is omitted from the diagram.
Existing projects and older backups receive the new uncalibrated thumb/shaker
anchors and lose only the retired adapter anchor; existing XML bindings, other
calibration, custom anchor positions and non-Orion anchor IDs are preserved.
The Thrustmaster TWCS throttle was replaced by the WINWING Orion Throttle Base II
with the StrikeAce EX II metal grip (USB 4098:BD64, reported as "F15EX HANDLE L +
F15EX HANDLE R"). Its three drawings (base panel, two grip views) come from the
matching Joystick Diagrams template, turned upright. Base panel spots are named
from the panel markings (LAUNCH BAR, HOOK, WING FOLD, …); each switch position and
knob turn has its own spot because they usually report as separate buttons. The
template's button numbers are not used. The grip views have no named spots: mark
a grip control by clicking where it is. Older projects lose their TWCS anchors
(the old editor says how many); all other anchor IDs stay the same. Saved TWCS
markers in `data\viewer-preferences.json` are simply no longer shown.
The MFD photograph is the generic Unit1 template shared visually by L/R, not a
claim of exact variant. All initial anchors are uncalibrated. Positions and
physical labels are editable; input numbers are never taken from diagram labels.
Some HID interfaces may not appear in the browser controller monitor. Manual
calibration from a LIVE export works without browser controller support.

XML and browser tests do **not** prove that Star Citizen accepts the exported
layout. In-game import, runtime slot order and physical actuation must be verified
in LIVE. The initially saved profile predates the installed LIVE version, so a
fresh in-game export is preferable when configuring recently added actions.

## Development checks

`npm install` then `npm test` runs model and actual browser interaction tests in
installed Microsoft Edge. Without Edge, run `npx playwright install chromium` once and
set `SC_TEST_BROWSER=chromium` (PowerShell: `$env:SC_TEST_BROWSER='chromium'; npm test`).
Tests start an isolated server on port 4174 and write
only to `test-results\workspace`. The real LIVE round-trip test is skipped if
the two local input XML files are absent. All other tests use synthetic fixtures;
controller-viewer tests use mocked browser gamepads, not real hardware.
`tests\fixtures` holds cut-down `Game.log` files with only the controller lines
(see its README).

`npm run typecheck` type-checks the shared model modules (`public\actionmaps.js`,
`model.js`, `devices.js`, `situations.js`, `viewer-model.js`, `controls-model.js`
`tools\mfd-charts\model.mjs`, `tools\game-paths.mjs` and the hauling planner's
`tools\hauling\*.mjs`) with TypeScript in JavaScript mode, using
`tsconfig.json`. Nothing is compiled; the app still runs the files as they are.

`.github\workflows\ci.yml` runs `npm ci`, the typecheck and the tests on a
Windows runner (which has Edge), and the tests on Linux, for every push and pull request, once the
repository is pushed to GitHub.
Runtime itself has no npm dependencies.

## License

GNU General Public License, version 2 only (GPL-2.0-only); the full text is in
[LICENSE](LICENSE). The SC Hauling Planner release bundles Node.js, which has its own
license (see `THIRD-PARTY-NOTICES.txt` in the release).
