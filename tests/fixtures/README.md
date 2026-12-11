# Test fixtures

`game-log-*.log` are cut-down `Game.log` files for `parseSlots` (tools/mfd-charts/model.mjs). They keep only the
line shapes the parser reads, copied from real LIVE logs: `Log started on`, `Connected joystickN:` and the controller
dump block (`Name  {GUID}<TAB>joystickN (M)<TAB>Enabled Connected`) that the game writes after `pp_resortdevices`.
Everything else is replaced by generic `[Notice] <Example>` lines, so no account, server or session data is included.

- `game-log-current.log`: the current set (Orion 2 stick, Orion 2 throttle, MFDs, ICP) as enumerated at startup, no dump.
- `game-log-resort.log`: the older TWCS set. The first dump is the real one (no slot changes); the second dump is
  edited to move devices and to cross a whole-second boundary, which the parser must still read as one dump.
- `game-log-hauling.log`: three real hauling contracts for `tools/hauling/missions.mjs`, keeping only the mission lines
  the parser reads (objective markers, notifications, `ObjectiveUpserted`, `MissionEnded`, `EndMission`). Two share
  their objective ids (same contract template); one is complete; the other two are cut so they are still active. The
  player name and id in `EndMission` are replaced with `Player` / `1`.
