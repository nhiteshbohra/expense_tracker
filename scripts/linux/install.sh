#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$HOME/.local/share/rupeetrack"
BIN_DIR="$HOME/.local/bin"
DESKTOP_DIR="$HOME/.local/share/applications"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Installing RupeeTrack to $APP_DIR..."
mkdir -p "$APP_DIR" "$BIN_DIR" "$DESKTOP_DIR"

cp -r "$SCRIPT_DIR/app/"* "$APP_DIR/"
cp -r "$SCRIPT_DIR/runtime" "$APP_DIR/"
chmod +x "$APP_DIR/runtime/bin/node"

cat > "$BIN_DIR/rupeetrack" <<'EOF'
#!/usr/bin/env bash
APP_DIR="$HOME/.local/share/rupeetrack"
cd "$APP_DIR"
exec "$APP_DIR/runtime/bin/node" "$APP_DIR/server.js" "$@"
EOF
chmod +x "$BIN_DIR/rupeetrack"

cat > "$DESKTOP_DIR/rupeetrack.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=RupeeTrack
Comment=Personal Finance & Expense Tracker
Exec=$BIN_DIR/rupeetrack
Terminal=true
Categories=Office;Finance;
EOF

echo "✅ Installed!"
echo "Run: $BIN_DIR/rupeetrack"
