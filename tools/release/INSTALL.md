# SC Hauling Planner {{version}}

Plans your Star Citizen hauling contracts: the order of stops for all your accepted contracts, and how to load your
ship's cargo grid at each pickup. It reads the game's `Game.log` while you play and never changes game files.

## Install

1. Download **SC-Hauling-Planner-Setup-{{version}}.exe**.
2. Double-click it. Windows may say *"Windows protected your PC"* because the installer is not signed:
   click **More info**, then **Run anyway**.
3. Click **Install**. No administrator rights are needed; it installs for your Windows account only.

Open **SC Hauling Planner** from the Start menu or the desktop shortcut.

Needs Windows 10 or 11 with Microsoft Edge (both come with Windows). Everything else is included.
The first start needs internet once, to download the Star Citizen place and ship lists (kept for a week).

## First use

1. **Game:** the planner finds the game in the usual place
   (`C:\Program Files\Roberts Space Industries\StarCitizen\LIVE`). If the button at the top says
   *Game.log not found*, click it and choose your game folder (the LIVE folder that holds `Game.log`).
2. **Ship:** type your ship's name and pick it from the list.
3. **Cargo access / off grid…:** tick which sides of each cargo grid have doors, and how many boxes fit outside
   the grids, if you overload.
4. Accept hauling contracts in the game. They appear in the planner on their own.

If a contract shows `? SCU`, open it in the mobiGlas, click **Scan mobiGlas in 5 s** and switch to the game before
the countdown ends. Fix anything else on the **Contracts** tab.

## Update

Run the new installer. Your settings and fixes are kept.

## Uninstall

Windows **Settings → Apps**, find **SC Hauling Planner**, **Uninstall**. It asks whether to delete your saved
settings too.

## Portable version (no install)

Unzip **SC-Hauling-Planner-{{version}}-portable.zip** anywhere and run **Hauling Planner.exe**.

## Where things are

- Program: `%LOCALAPPDATA%\Programs\SC Hauling Planner`
- Your settings, fixes and the downloaded lists: `%LOCALAPPDATA%\SC Hauling Planner`
- Log, if something goes wrong: `%LOCALAPPDATA%\SC Hauling Planner\hauling\desktop\app.log`
