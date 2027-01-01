#!/bin/sh
# Installs SC Control Assistant for the current user; no root needed. Run it from the unpacked folder:
#   sh install.sh                                         asks for the folder to install to and for Star Citizen's folder
#   sh install.sh --yes [--dir FOLDER] [--game FOLDER]    asks nothing
# Installing again updates the program and keeps its data folder.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ID=sc-control-assistant
STATE="${XDG_CONFIG_HOME:-$HOME/.config}/$ID"
BIN="$HOME/.local/bin/$ID"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DIR='' GAME='' YES=0
say() { printf '%s\n' "$*"; }
fail() { printf '%s\n' "$*" >&2; exit 1; }
shq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
home() { case "$1" in '~') printf '%s' "$HOME" ;; '~/'*) printf '%s/%s' "$HOME" "${1#'~/'}" ;; *) printf '%s' "$1" ;; esac; }
while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) YES=1 ;;
    --dir) [ $# -gt 1 ] || fail "--dir needs a folder"; DIR=$2; shift ;;
    --game) [ $# -gt 1 ] || fail "--game needs a folder"; GAME=$2; shift ;;
    -h|--help) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "Unknown option: $1" ;;
  esac
  shift
done
[ "$(id -u)" != 0 ] || fail "Run this as your own user, not as root."
[ -f "$HERE/app/server.mjs" ] || fail "Run this from the unpacked folder (app/server.mjs was not found next to install.sh)."
case "$(uname -m)" in x86_64|amd64) ;; *) fail "This installer is for 64-bit Intel and AMD computers. The README tells how to run the app from source." ;; esac
"$HERE/app/runtime/node" --version >/dev/null 2>&1 || fail "The included Node.js does not run on this system. The README tells how to run the app with your own."
[ -t 0 ] || YES=1

# ---- where to install ----
OLD=$(cat "$STATE/installed" 2>/dev/null || true)
DEFAULT=${OLD:-$HOME/.local/share/$ID}
if [ -z "$DIR" ]; then
  DIR=$DEFAULT
  if [ "$YES" = 0 ]; then
    printf 'Install to [%s]: ' "$DEFAULT"; read -r answer || answer=''
    [ -z "$answer" ] || DIR=$answer
  fi
fi
DIR=$(home "$DIR")
case "$DIR" in /*) ;; *) DIR="$PWD/$DIR" ;; esac
[ "$DIR" = / ] || DIR=${DIR%/}
# A folder with other things in it: use a folder of our own inside it. One with only our data folder (kept by uninstall) is ours.
ours() { [ -f "$1/program-files.txt" ] || { [ -d "$1/data/mfd-charts" ] && [ "$(ls -A "$1")" = data ]; } || [ -f "$1/data/game-settings.json" ]; }
if [ -e "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ] && ! ours "$DIR"; then DIR="${DIR%/}/$ID"; fi
{ mkdir -p "$DIR" 2>/dev/null && [ -w "$DIR" ]; } || fail "Cannot write to $DIR. Choose another folder."
# Moving to another folder takes the settings along.
if [ -n "$OLD" ] && [ "$OLD" != "$DIR" ] && [ -d "$OLD/data" ] && [ ! -e "$DIR/data" ]; then cp -R "$OLD/data" "$DIR/data"; fi

# ---- the program ----
[ ! -f "$DIR/uninstall.sh" ] || sh "$DIR/uninstall.sh" --files-only
cp -R "$HERE/app/." "$DIR/"
finder() { "$DIR/runtime/node" "$DIR/tools/linux/gamefolder.mjs" "$@"; }

# ---- Star Citizen ----
FOUND=''
if [ -n "$GAME" ]; then
  FOUND=$(finder --save "$(home "$GAME")") || say "Star Citizen was not found in $GAME. Choose it in the app under Game folders."
else
  FOUND=$(finder --detect || true)
  answer=''
  if [ -n "$FOUND" ]; then
    say "Star Citizen was found:"; say "$FOUND"
    if [ "$YES" = 0 ]; then printf 'Press Enter if this is right, or type another folder: '; read -r answer || answer=''; fi
  else
    say "Star Citizen was not found automatically."
    if [ "$YES" = 0 ]; then printf 'Type its folder, the one that holds LIVE (Enter to skip): '; read -r answer || answer=''; fi
  fi
  while [ -n "$answer" ]; do
    if try=$(finder --save "$(home "$answer")"); then FOUND=$try; say "Using:"; say "$FOUND"; break; fi
    printf 'Star Citizen is not in that folder. Try again (Enter to skip): '
    read -r answer || answer=''
  done
fi

# ---- the command and the menu entries ----
mkdir -p "$STATE" "$(dirname "$BIN")" "$APPS"
printf '%s\n' "$DIR" > "$STATE/installed"
cat > "$BIN" <<EOF
#!/bin/sh
# SC Control Assistant (written by install.sh). Usage: $ID [editor|mfd|hauling]
cd $(shq "$DIR") || exit 1
part=\${1:-editor}
[ \$# -eq 0 ] || shift
case "\$part" in
  editor) exec ./runtime/node server.mjs --open "\$@" ;;
  mfd) exec ./runtime/node tools/linux/mfd-window.mjs "\$@" ;;
  hauling) exec ./runtime/node tools/hauling/app.mjs "\$@" ;;
  *) echo "Usage: $ID [editor|mfd|hauling]" >&2; exit 2 ;;
esac
EOF
chmod 755 "$BIN"
entry() { # part, name, comment, terminal
  cat > "$APPS/$ID-$1.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=$2
Comment=$3
Exec="$(printf '%s' "$BIN" | sed 's/[\\"`$]/\\\\&/g')" $1
Icon=$DIR/public/favicon.svg
Terminal=$4
Categories=Game;Utility;
Keywords=Star Citizen;
EOF
}
entry editor 'SC Bindings Editor' 'Star Citizen controller viewer and bindings editor' true
entry mfd 'SC MFD Charts' 'Button charts, live ship pages and the hauling planner for MFD screens' false
entry hauling 'SC Hauling Planner (Control Assistant)' 'Star Citizen hauling routes and cargo loading' false
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" >/dev/null 2>&1 || true

# An earlier installation in another folder is replaced by this one; its data folder stays.
if [ -n "$OLD" ] && [ "$OLD" != "$DIR" ] && [ -f "$OLD/uninstall.sh" ]; then sh "$OLD/uninstall.sh" --files-only; fi
say ""
say "SC Control Assistant is installed in $DIR"
say "Start it from the menu: SC Bindings Editor, SC MFD Charts or SC Hauling Planner,"
say "or with: $BIN editor (or mfd, hauling)"
[ -n "$FOUND" ] || say "Star Citizen's folder is not set. Choose it in the editor under Game folders."

# ---- other software: only checked, nothing is installed ----
have() { command -v "$1" >/dev/null 2>&1; }
missing=''
need() { missing="$missing
  - $1"; }
BROWSER=$("$DIR/runtime/node" --input-type=module -e 'const { findBrowser } = await import(process.argv[1]); console.log(findBrowser() || "")' "file://$DIR/tools/platform.mjs" 2>/dev/null || true)
[ -n "$BROWSER" ] || need "A Chromium-based browser (Chromium, Google Chrome, Brave or Edge): for MFD Charts and the planner's own window"
have python3 || need "Python 3: for reading controllers directly (MFD buttons)"
have tesseract || need "Tesseract (Debian/Ubuntu: tesseract-ocr; Fedora: tesseract; Arch: tesseract tesseract-data-eng): for the mobiGlas scan"
have grim || have spectacle || have gnome-screenshot || have maim || have import || have scrot || need "A screenshot tool (grim, spectacle, gnome-screenshot or maim): for the mobiGlas scan"
if [ -n "$missing" ]; then say ""; say "Not found; the app works without these, minus the parts named:$missing"; fi
say ""
say "Uninstall: sh $(shq "$DIR/uninstall.sh")"
