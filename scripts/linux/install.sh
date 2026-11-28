#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$HOME/.local/share/rupeetrack"
BIN_DIR="$HOME/.local/bin"
DESKTOP_DIR="$HOME/.local/share/applications"
NODE_VERSION="v24.13.1"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Installing RupeeTrack to $APP_DIR..."
mkdir -p "$APP_DIR" "$BIN_DIR" "$DESKTOP_DIR"
cp -r "$SCRIPT_DIR/app/"* "$APP_DIR/"

NODE_BIN=""
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p "parseInt(process.versions.node.split('.')[0],10)" 2>/dev/null || echo 0)"
  if [[ "$NODE_MAJOR" -ge 22 ]]; then
    NODE_BIN="$(command -v node)"
  fi
fi

if [[ -z "$NODE_BIN" && -x "$APP_DIR/runtime/bin/node" ]]; then
  NODE_BIN="$APP_DIR/runtime/bin/node"
fi

if [[ -z "$NODE_BIN" ]]; then
  ARCH="$(uname -m)"
  case "$ARCH" in
    x86_64|amd64) NODE_ARCH="linux-x64" ;;
    aarch64|arm64) NODE_ARCH="linux-arm64" ;;
    *) echo "Unsupported architecture: $ARCH. Please install Node.js >= 22."; exit 1 ;;
  esac
  echo "Downloading Node.js $NODE_VERSION ($NODE_ARCH)..."
  mkdir -p "$APP_DIR/runtime/bin"
  TMP_TAR="$(mktemp)"
  curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-${NODE_ARCH}.tar.xz" -o "$TMP_TAR"
  tar -xJf "$TMP_TAR" -C "$APP_DIR/runtime" --strip-components=1 "node-${NODE_VERSION}-${NODE_ARCH}/bin/node"
  rm -f "$TMP_TAR"
  chmod +x "$APP_DIR/runtime/bin/node"
  NODE_BIN="$APP_DIR/runtime/bin/node"
fi

cat > "$BIN_DIR/rupeetrack" <<EOF
#!/usr/bin/env bash
APP_DIR="$APP_DIR"
cd "\$APP_DIR"
exec "$NODE_BIN" "\$APP_DIR/server.js" "\$@"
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

echo "✅ Installed RupeeTrack!"
echo "Run: $BIN_DIR/rupeetrack"
