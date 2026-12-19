#!/bin/sh
# Installs (or updates, or uninstalls) Deltacord on Linux:
#   curl -fsSL https://github.com/Narehatechi/deltacord-pc/releases/download/latest/install-linux.sh | sh
set -e

if [ "$(id -u)" -eq 0 ]; then
    echo "Run this as yourself, not as root (no sudo). It asks for your password when it needs it."
    exit 1
fi

case "$(uname -m)" in
    aarch64 | arm64) file="DeltacordInstaller-linux-arm64" ;;
    *) file="DeltacordInstaller-linux" ;;
esac

installer=$(mktemp)
trap 'rm -f "$installer"' EXIT

echo "Downloading the Deltacord installer..."
curl -fsSL "https://github.com/Narehatechi/deltacord-pc/releases/download/latest/$file" -o "$installer"
chmod +x "$installer"

# The installer asks questions, so it reads from the terminal even when this script was piped in.
"$installer" < /dev/tty
