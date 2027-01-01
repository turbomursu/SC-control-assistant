#!/bin/sh
# Uninstalls SC Control Assistant:
#   sh uninstall.sh            removes the program and its menu entries; keeps the data folder (settings and projects)
#   sh uninstall.sh --purge    removes the data folder too
# Only files that install.sh put there are removed, so anything else in the folder stays.
set -eu
DIR=$(cd "$(dirname "$0")" && pwd)
ID=sc-control-assistant
STATE="${XDG_CONFIG_HOME:-$HOME/.config}/$ID"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
MODE=${1:-}
case "$MODE" in ''|--purge|--files-only) ;; *) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac
[ -f "$DIR/program-files.txt" ] || { echo "program-files.txt is missing from $DIR; nothing was removed." >&2; exit 1; }
# The running app: only the one started from this folder.
stopped=0
for exe in /proc/[0-9]*/exe; do
  case "$(readlink "$exe" 2>/dev/null || true)" in "$DIR/runtime/node"|"$DIR/runtime/node (deleted)") pid=${exe#/proc/}; kill "${pid%/exe}" 2>/dev/null || true; stopped=1 ;; esac
done
[ "$stopped" = 0 ] || sleep 1
cd "$DIR"
while IFS= read -r file; do rm -f -- "./$file"; done < program-files.txt
rm -f program-files.txt
find . -depth -type d ! -path . ! -path './data' ! -path './data/*' -exec rmdir {} \; 2>/dev/null || true
[ "$MODE" != --files-only ] || exit 0
[ "$MODE" != --purge ] || rm -rf ./data
cd /
rmdir "$DIR" 2>/dev/null || true
if [ "$(cat "$STATE/installed" 2>/dev/null || true)" = "$DIR" ]; then
  rm -f "$HOME/.local/bin/$ID" "$STATE/installed"
  for part in editor mfd hauling; do rm -f "$APPS/$ID-$part.desktop"; done
  rmdir "$STATE" 2>/dev/null || true
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" >/dev/null 2>&1 || true
fi
printf 'SC Control Assistant is removed.\n'
[ ! -d "$DIR" ] || printf 'Still in %s: your data folder (settings and projects) and any other files.\n' "$DIR"
