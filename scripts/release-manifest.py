#!/usr/bin/env python3
"""Writes site/static/update.json: the signed description of the newest Spaces, which every installed copy reads
(brain/src/update.ts) to update itself. Run it with the DMG the GitHub release of that version holds (the Release workflow builds it).

    python3 scripts/release-manifest.py target/release/Spaces-arm64.dmg [--notes "What changed"] [--date 2026-11-20]

The version is read from the app inside the image. The signature is Ed25519 with the release key, by default
~/.spaces-signing/update-ed25519.pem (SPACES_UPDATE_SIGNING_KEY), whose public half is KEY in update.ts. The key never
goes in the repository. Needs openssl, which macOS has.
"""
import argparse, base64, datetime, hashlib, json, os, plistlib, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "site", "static", "update.json")
KEY = os.environ.get("SPACES_UPDATE_SIGNING_KEY", os.path.expanduser("~/.spaces-signing/update-ed25519.pem"))
DOWNLOADS = "https://github.com/manuelcecchetto/spaces/releases/download"


def version_in(image):
    mount = tempfile.mkdtemp(prefix="spaces-manifest-")
    subprocess.run(["hdiutil", "attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, image], check=True, stdout=subprocess.DEVNULL)
    try:
        with open(os.path.join(mount, "Spaces.app", "Contents", "Info.plist"), "rb") as file:
            info = plistlib.load(file)
        return info["CFBundleShortVersionString"], info.get("LSMinimumSystemVersion")
    finally:
        subprocess.run(["hdiutil", "detach", mount, "-force"], check=False, stdout=subprocess.DEVNULL)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("image")
    parser.add_argument("--notes", default="")
    parser.add_argument("--date", default=datetime.date.today().isoformat())
    parser.add_argument("--url", help="where the image is; by default the file of its GitHub release")
    args = parser.parse_args()
    version, system = version_in(args.image)
    digest = hashlib.sha256()
    with open(args.image, "rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            digest.update(chunk)
    manifest = {
        "version": version,
        "url": args.url or f"{DOWNLOADS}/v{version}/Spaces-{version}-arm64.dmg",
        "sha256": digest.hexdigest(),
        "size": os.path.getsize(args.image),
        "date": args.date,
    }
    if args.notes:
        manifest["notes"] = args.notes
    if system:
        manifest["minimumSystem"] = system
    payload = json.dumps(manifest, separators=(",", ":")).encode()
    with tempfile.NamedTemporaryFile() as message, tempfile.NamedTemporaryFile() as signature:
        message.write(payload)
        message.flush()
        subprocess.run(["openssl", "pkeyutl", "-sign", "-rawin", "-inkey", KEY, "-in", message.name, "-out", signature.name], check=True)
        sig = open(signature.name, "rb").read()
    out = {"manifest": base64.b64encode(payload).decode(), "signature": base64.b64encode(sig).decode()}
    with open(OUT, "w") as file:
        json.dump(out, file)
        file.write("\n")
    print(f"{os.path.relpath(OUT)}: Spaces {version}, {manifest['size']:,} bytes, {manifest['url']}")


if __name__ == "__main__":
    sys.exit(main())
