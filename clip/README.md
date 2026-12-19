# Clip to Spaces

Select a passage and click the extension. For a visual reference, clear the text selection first. Click **Image** and pick a fully visible image, or drag a **Rectangle** around the detail you mean. You get the displayed pixels, including any overlay, not the original file. Review the crop or passage **and full source URL** (including query and fragment), choose a space, add a note, then save. Cancel closes the review without writing to Spaces.

Open the extension's **Options** to browse the saved clips by space, even with the site offline. Spaces must be running. Existing spaces receive the records without a layout change. To display them in Spaces too, adapt the [reference view](reference/) or follow the key in the space's own view.

## Find this page again

Click the extension, review the URL, then **Find references**. Click a clip to open its space on the Mac and the exact saved item in the extension. A conversation opens in the Mac window, a contributed record at its own page. Switch to Spaces if the browser stays in front. **Check again** after a removal. The list is a snapshot; opening rechecks the source. Requires this version of the brain and window as well as the new extension and host.

By default only the manual action reads the page. **Show count** requests optional Chrome access to that scheme and hostname (all paths and ports). On subsequent loads the extension checks the URL locally and puts only a count on the toolbar. Uncheck it to remove access. No injected page UI, history permission, visit log, cookies, external server or model. Chrome still maintains its own history and permission choices. Incognito is disabled. Normal capture still uses a temporary screenshot for a visual selection. The URL, including any query string, goes to the local native host; fragments are ignored for matching.

A local space's clips participate by default. To include ordinary active conversation titles for that space, opt it in with `"conversations": true` in capture.json. The lookup checks explicit HTTP(S) links in indexed user and assistant text, not tool calls, thinking, background runs, side chats or archived chats. It opens the conversation, not a scroll position. Very long messages are subject to the existing recall index's truncation. No unfiled chats or connected placements. For decisions and other page-backed records use `"references": true` and the [local reference contract](../seed/guide/data.md#local-page-references). Keep both options off for private material. An empty `accept` excludes the entire space.

## Local setup (macOS, Node 24.22+)

1. Keep this checkout and Node at stable paths. Load the **extension** directory unpacked in Chromium developer mode. Copy its extension ID. No build or npm packages needed for capture.
2. With the intended home running, register only that extension. Supply absolute paths to the browser's NativeMessagingHosts directory and the Spaces home containing brain.sock. For Google Chrome the former is under ~/Library/Application Support/Google/Chrome/NativeMessagingHosts. Example from the repository root:

       node clip/install.mjs "$EXTENSION_ID" "$NATIVE_HOSTS_DIR" "$SPACES_HOME"

   The installer creates app.usespaces.clip and app.usespaces.clip.json exclusively, never replacing an existing host. To disconnect, remove the extension and those two files. No server starts. Do not copy the host registration between homes.
3. Pin Clip to Spaces. Try it on an ordinary HTTP(S) page. Text is from the main document (32,000 UTF-16 units max); for embedded frames use Rectangle. Keep crops under 800,000 data URL characters (~585 KiB PNG). Chrome limits fast consecutive screenshots.

## Rules and storage

Optional published app file: spaces/&lt;id&gt;/capture.json. The default accepts all three kinds with no tag and an optional note. An empty accept list opts out. For a visual board:

    {"accept":["area","image"],"tag":"Storyboard","requireNote":true}

These rules are data, not code. The native host checks them again at save. The only destination is the local space's **&lt;id&gt;/web-clips** list. Each record has id, at (save time in ms), url, note, tag, kind (text, image, area), material (literal text or uploads/… PNG source). Images use the ordinary files.receive path, then data.add. If interrupted between writes an approved PNG can remain without a record. Inspect the gallery before retrying an interrupted save. The host excludes linked placements, Shared and keys already on unrevoked live links. Like other data, these records are visible to the home's trusted app and paired clients. Check what is included before sharing a space later.

[activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) grants temporary access on invocation. No required site permissions, external messages, cookie access, model requests or remote services. The review runs outside the source page. A visual clip uses a transient viewport snapshot; only the approved crop is sent to the host. A passage needs no screenshot. Treat all material as untrusted data. Do not turn page text into agent instructions.

## Repeat the check

From the repository root, with Chrome for Testing 151 and a short enough path for a Unix socket:

    npm ci --prefix brain
    npm ci --prefix clip
    CHROME="/absolute/path/to/Google Chrome for Testing" node clip/check.mjs

The test starts a scratch brain and a fresh Chromium profile over a private pipe, invokes the real extension action and native host, closes the source server, puts Chromium offline and restarts the brain. It then permits local page requests to the brain to verify both Spaces web views. It does not launch the desktop shell. For scratch initialization commit the unmodified seed first, then the spaces: putting extra files in the initial commit makes the original-app merge remove them.

Output goes to clip/node_modules/proof by default. [Recorded run](proof/check.txt): [review](proof/review.png), [visual](proof/design-reference.png), [passage](proof/reading.png), [board view](proof/space-design-reference.png), [reading view](proof/space-reading.png).

### Desktop revisit check

Repeat the command above with `SPACES_TEST_BINARY` set to an absolute path to the compatible Mac executable. This uses the checkout's brain and seed, a synthetic model, a new home and private Chrome profiles. The native permission dialog cannot be approved in headless mode: the second profile installs a scratch copy with just the loopback host grant to exercise the granted worker. Check approval and revocation separately in a headed browser before shipping.

[Run](proof/backlinks/check.txt) · [browser](proof/backlinks/browser.png) · [Reading](proof/backlinks/reading.jpg) · [Timing](proof/backlinks/timing.jpg) · [conversation](proof/backlinks/production.jpg) · [after removal](proof/backlinks/removed.png) · [tests](proof/backlinks/tests.txt) · [capture regression](proof/backlinks/regression.txt)
