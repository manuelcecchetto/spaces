#!/bin/bash
# Fails when what Spaces ships names its owner: a home folder, a name, an email, a token, a Tailscale or LAN address,
# a host name or a paired device of this Mac, or a data key of the owner's own spaces.
#
#   scripts/check-personal-data.sh                 the repository's files that build the download (git's list)
#   scripts/check-personal-data.sh <Spaces.app>    a built bundle: its seed and brain, and every byte for this Mac's
#                                                  own home folder, host name, addresses and paired devices
#   scripts/check-personal-data.sh --reports <dir> crash reports Spaces made (`<logs>/reports`, brain/src/crash-reports.ts):
#                                                  every file in it, the outbox of what was sent among them
#
# Prints file:line and what kind of thing was found, never a secret's value; exits 1 on any finding.
# The invented values tests use (192.168.0.10, 100.101.102.103, agent@spaces.local…) are allowed by name below.
# A word that is a real person's but belongs in the code (a library author in a license) is added to ALLOW, not removed
# from the patterns. Run it before a release (docs/notes/release.md).
set -u
# --public <checkout>: use the trusted private rules on the complete candidate, including its scanner.
public_scan=no
if [ "${1:-}" = --public ]; then
  public_scan=yes
  cd "${2:?expected public tree}" || exit 2
  [ -f scripts/check-personal-data.sh ] && git ls-files --error-unmatch scripts/check-personal-data.sh >/dev/null || exit 2
  shift 2
else
  cd "$(dirname "$0")/.." || exit 2
fi
command -v rg >/dev/null || { echo "check-personal-data: needs ripgrep (rg) on the PATH" >&2; exit 2; }

TARGET=${1:-}
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
LIST="$WORK/files"

if [ "$TARGET" = "--reports" ]; then
  REPORTS=${2:-}
  [ -d "$REPORTS" ] || { echo "check-personal-data: --reports needs the folder of reports" >&2; exit 2; }
  (cd "$REPORTS" && find . -type f -print | sed 's|^\./||') >"$LIST"
  ROOT=$REPORTS
  TARGET=
elif [ -z "$TARGET" ]; then
  # What a download is made of: the original app and the brain it copies, the kernel, the scripts that build and
  # sign it, the phone and watch apps, the release workflow. Not docs/, sweep-notes/ or site/ (not in any download;
  # docs/notes is scrubbed by hand before a public commit, see release.md), not vendored crates or lockfiles.
  # When invoked from the private checkout against a public tree, inspect its scanner too.
  # Only exclude the running script itself, which contains the local match patterns.
  skip=(scripts/check-personal-data.sh)
  if [[ ${public_scan:-no} != yes ]]; then skip=(':!:scripts/check-personal-data.sh'); fi
  git ls-files -z -- seed brain src scripts ios watch .github Cargo.toml build.rs \
    ':!:brain/node_modules' ':!:*.lock' ':!:*package-lock.json' "${skip[@]}" |
    tr '\0' '\n' >"$LIST"
  ROOT=.
else
  RES="$TARGET/Contents/Resources"
  [ -d "$RES/seed" ] || { echo "check-personal-data: $TARGET is not a Spaces.app (no Contents/Resources/seed)" >&2; exit 2; }
  (cd "$RES" && find seed brain -path brain/node_modules -prune -o -type f -print) >"$LIST"
  ROOT=$RES
fi
# Binary files (pictures, the icon) are skipped by rg itself.

found=0
report() { # label, rg arguments…: prints file:line: label for every line matched
  local label=$1; shift
  local out
  out=$(cd "$ROOT" && tr '\n' '\0' <"$LIST" | xargs -0 rg -n --no-heading --with-filename "$@" 2>/dev/null | cut -d: -f1,2)
  if [ -n "$out" ]; then
    printf '%s\n' "$out" | sed "s|\$|: $label|"
    found=1
  fi
}

# Words that match a pattern but are no one's data: exact strings, each removed from a line before it is matched.
ALLOW='agent@spaces\.local|git@github\.com|[A-Za-z0-9_-]+@[23]x\.(png|jpg)|100\.64\.0\.0|100\.64\.0\.9|100\.90\.1\.2|100\.101\.102\.103|100\.127\.0\.1|192\.168\.0\.1[01]|10\.0\.0\.[234]|10\.9\.9\.9'

pattern() { # label, PCRE: matched after the allowed words are taken out of each line
  local label=$1 re=$2
  local out
  out=$(cd "$ROOT" && tr '\n' '\0' <"$LIST" | xargs -0 rg -n --no-heading --with-filename -P "$re" 2>/dev/null |
    python3 -I -c '
import re, sys
allow, pat = re.compile(sys.argv[1]), re.compile(sys.argv[2])
for line in sys.stdin:
    where, _, text = line.rstrip("\n").partition(":")
    lineno, _, text = text.partition(":")
    if pat.search(allow.sub("", text)): print(f"{where}:{lineno}")
' "$ALLOW" "$re")
  if [ -n "$out" ]; then
    printf '%s\n' "$out" | sed "s|\$|: $label|"
    found=1
  fi
}

pattern "a home folder path" '/Users/(?!Shared\b)[A-Za-z][A-Za-z0-9._-]*|/home/(?!runner\b)[a-z][a-z0-9_-]+/'
pattern "an email address" '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'
pattern "an API key or token" '\bsk-(ant-|proj-)?[A-Za-z0-9_-]{20,}|\bghp_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bxox[abposr]-[0-9A-Za-z-]{10,}|\bAKIA[0-9A-Z]{16}\b|Bearer [A-Za-z0-9._~+/-]{24,}'
pattern "a Tailscale address" '\b100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}\b|\.ts\.net\b'
pattern "a LAN address" '\b(192\.168|10\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01]))\.[0-9]{1,3}\.[0-9]{1,3}\b'

# This Mac's own values, when there is a home to read them from: paired devices' ids and keys, its host id, its
# names and addresses. Looked for as plain strings in every file, binaries too in a bundle. Never printed.
HOME_DIR=${SPACES_HOME:-$HOME/Library/Application Support/Spaces}
OWN="$WORK/own"
{
  [ -f "$HOME_DIR/remote.json" ] && python3 -I -c '
import json, sys
d = json.load(open(sys.argv[1]))
for dev in d.get("devices", []):
    for k in ("id", "key"):
        if isinstance(dev.get(k), str): print(dev[k])
host = d.get("host") or {}
if isinstance(host.get("id"), str): print(host["id"])
' "$HOME_DIR/remote.json"
  scutil --get ComputerName 2>/dev/null
  scutil --get LocalHostName 2>/dev/null
  hostname -s 2>/dev/null
  ifconfig 2>/dev/null | sed -n 's/^[[:space:]]*inet \([0-9.]*\).*/\1/p' | rg -v '^127\.'
  echo "$HOME/"
} 2>/dev/null | awk 'length($0) >= 6' | sort -u >"$OWN"
if [ -s "$OWN" ]; then
  if [ -z "$TARGET" ]; then
    report "a value of this Mac (host name, address or paired device)" -F -f "$OWN"
  else
    out=$(rg -l -a -uu -F -f "$OWN" "$TARGET" 2>/dev/null)
    [ -n "$out" ] && { printf '%s\n' "$out" | sed 's|$|: a value of this Mac (host name, address, paired device or home folder)|'; found=1; }
  fi
fi

files=$(wc -l <"$LIST" | tr -d ' ')
if [ "$found" -ne 0 ]; then
  echo "check-personal-data: personal data found in what ships (${files} files checked)" >&2
  exit 1
fi
echo "check-personal-data: clean (${files} files checked, $(wc -l <"$OWN" | tr -d ' ') values of this Mac looked for)"
