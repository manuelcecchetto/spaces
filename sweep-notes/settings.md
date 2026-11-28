# Launch sweep: Settings workstream

### settings-exa-key-never-saves
The Exa key was stored as the secret `EXA_API_KEY`, which `checkSecretName` refuses (lowercase only), so Save threw
unseen and the agent's ask_question for it failed too. The name is now `exa` in both `brain/src/web.ts` (`EXA_KEY`)
and `seed/settings/agent.js`; Save awaits and says why in a toast when it fails. `brain/test/secrets.test.ts`; in a
scratch window, Add key, Save: `secrets.json` held `exa` and the row said "Your own key is in use".

### settings-client-hostonly-silent
`secrets.set/remove` and `providers.logout` are this computer's only, yet another device was offered them and a
refusal vanished. On another device Keys, the Exa key row, General's Start over and every Sign out are no longer
offered (the words say where it is done); every such call now awaits and shows a failure as `action-error`. Tried:
Keys Replace and Exa Save on the Mac in a scratch window; the away branch read only (no client run).

### settings-pair-kills-copied-link
`remote.pair` dropped every pairing not yet used, so showing an iPhone code revoked a computer's link copied just
before. It now replaces only an unused pairing of the same name ("iPhone" for a code, "Computer" for a link), so
each kind keeps its newest. `brain/test/remote.test.ts` (new test fails with the fix reversed); in a scratch home a
Computer pairing stayed after Pair iPhone.

### settings-forget-device-no-confirm
Forget on a paired device unpaired it at once. It now asks in a dialog (`unpair` in `seed/settings/phone.js`) and a
failure is a toast; rename failures too. Tried in a scratch window with a made-up paired device: dialog, then gone.

### settings-account-actions-silent-fail
Sign out, Remove, Rename and Add account in `seed/settings/providers.js`, and answering a sign-in step in
`seed/connect.js`, now show the brain's error as a toast (`tell`). Read only plus check-views: a failing `claude
auth logout` was not staged.

### settings-notify-toggles-dead-when-off
With notifications off, the Agent and per-space switches drew off and wrote "on" at each press. They now show their
own value, faded and not pressable (`under` in `seed/settings/notifications.js`), and Agent says to turn
notifications on first. Tried in a scratch window: a press wrote nothing.

### settings-general-note-wrong-row / phone-startover-wrong-row
`attempt` in `seed/settings/app.js` kept one note drawn only under Undo, and ran with the dialog's cx. A failure is
now kept with its row (update, undo, start over) and the view redraws through its own timer; Start over is not
offered on another device. Tried: Undo with nothing to undo showed its reason on Undo's row, Start over from the
dialog redrew the view.

### phone-no-updater-state
On a phone `page()` drew no freshness, citing a corner button `main.js` never had. Now a failing updater shows the
full "Not updating" line (error, Try again, Have it fixed) under the title (`seed/ui.js`), and a fill space shows it
under Ask's corner (`levels` in `seed/main.js`); a working one stays quiet (pull to update). Tried in a scratch home
with a failing updater, `LEAD` forced for the run (the look stage cannot make `ui.js` load as a phone).

### phone-webpage-covers-search
Not real in the product: `listPage`, the dock tabs and the preview column are not in `seed/`, only in the owner's
own installed copy.
