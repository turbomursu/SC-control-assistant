SC Control Assistant {{version}} for Linux (64-bit Intel and AMD)

INSTALL
  Unpack the file, then in the unpacked folder:
      sh install.sh
  It asks where to install (no root needed) and looks for Star Citizen in the usual Wine prefixes: LUG Helper, Lutris,
  Bottles, Heroic, Steam and ~/.wine. If it is not found, type the folder that holds LIVE.

START, from the menu or with the command sc-control-assistant (in ~/.local/bin)
  SC Bindings Editor    sc-control-assistant editor    the controller viewer and bindings editor, http://127.0.0.1:4173
  SC MFD Charts         sc-control-assistant mfd       button charts, live ship pages and hauling for MFD screens
  SC Hauling Planner    sc-control-assistant hauling   only the hauling planner, in one window

MFD SCREENS
  In MFD Charts choose "Open MFD-L window", drag it onto that screen and press F11. It opens there from now on.
  Closing all its windows ends MFD Charts.

ALSO NEEDED (the installer says what is missing)
  - Chromium, Google Chrome, Brave or Edge: for MFD Charts and the planner's own window
  - Python 3, and the right to read controllers: if MFD buttons do nothing, run
        sudo usermod -aG input $USER
    and log out and in
  - Tesseract and a screenshot tool (grim, spectacle, gnome-screenshot or maim): for the mobiGlas scan
  - Node.js is included.

LIVE SHIP PAGES
  Turn on Game Telemetry in Star Citizen's options. The pages are also at http://127.0.0.1:4190 while the app is open.

NOT ON LINUX
  FoxVox (spoken alerts and voice commands) is a Windows program.

UPDATE: run install.sh of the new version. The data folder with your settings is kept.
UNINSTALL: sh ~/.local/share/sc-control-assistant/uninstall.sh (add --purge to delete your settings too)

License: GPL-2.0-only (app/LICENSE). Source: https://github.com/turbomursu/SC-control-assistant
