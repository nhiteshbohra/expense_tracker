#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$HOME/.local/share/hermes-expense-tracker"
BIN_DIR="$HOME/.local/bin"
DESKTOP_DIR="$HOME/.local/share/applications"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Installing Hermes Expense Tracker to $APP_DIR..."
mkdir -p "$APP_DIR" "$BIN_DIR" "$DESKTOP_DIR"

cp -r "$SCRIPT_DIR/app/"* "$APP_DIR/"
cp -r "$SCRIPT_DIR/runtime" "$APP_DIR/"
chmod +x "$APP_DIR/runtime/bin/node"

cat > "$BIN_DIR/hermes-expense-tracker" <<'EOF'
#!/usr/bin/env bash
APP_DIR="$HOME/.local/share/hermes-expense-tracker"
cd "$APP_DIR"
exec "$APP_DIR/runtime/bin/node" "$APP_DIR/server.js" "$@"
EOF
chmod +x "$BIN_DIR/hermes-expense-tracker"

cat > "$DESKTOP_DIR/hermes-expense-tracker.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Money Manager (Hermes)
Comment=Personal Finance & Expense Tracker
Exec=$BIN_DIR/hermes-expense-tracker
Terminal=true
Categories=Office;Finance;
EOF

echo "✅ Installed!"
echo "Run: $BIN_DIR/hermes-expense-tracker"
