#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${AGENT_MEM_REPO:-https://github.com/suryamanoj4/agent-mem.git}"
DEFAULT_SRC="${AGENT_MEM_SRC:-$HOME/.local/share/agent-mem}"
BIN_DIR="${AGENT_MEM_BIN_DIR:-$HOME/.local/bin}"

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "agent-mem installer: missing required command: $1" >&2
    exit 1
  }
}

need node
need npm
need git

node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$node_major" -lt 22 ]; then
  echo "agent-mem installer: Node.js 22 or newer is required (found $(node --version))." >&2
  exit 1
fi

script_dir=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

if [ -n "$script_dir" ] && [ -f "$script_dir/package.json" ] && [ -d "$script_dir/packages/adapter-opencode" ]; then
  src="$script_dir"
else
  src="$DEFAULT_SRC"
  if [ ! -d "$src/.git" ]; then
    echo "Cloning agent-mem into $src"
    mkdir -p "$(dirname "$src")"
    git clone --depth 1 "$REPO_URL" "$src"
  elif [ "${AGENT_MEM_SKIP_UPDATE:-0}" != "1" ]; then
    echo "Updating agent-mem in $src"
    git -C "$src" pull --ff-only
  fi
fi

echo "Installing dependencies in $src"
cd "$src"
if [ -f package-lock.json ]; then
  npm ci
else
  npm install
fi

echo "Building agent-mem"
npm run build

mkdir -p "$BIN_DIR"
launcher="$BIN_DIR/agent-mem"
cat >"$launcher" <<EOF
#!/usr/bin/env sh
exec node "$src/packages/adapter-cli/dist/bin.js" "\$@"
EOF
chmod +x "$launcher"

echo "Configuring OpenCode"
"$launcher" setup opencode --local-plugin "$src/packages/adapter-opencode" "$@"

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo
    echo "Add this to your shell profile so the 'agent-mem' command is available:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

echo
echo "Installed. Run: agent-mem status"
