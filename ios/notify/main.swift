// The phone's notification extension: opens a push sealed by the Mac (seed/brain/push.mjs) and shows its words.
//
// Apple and the push gateway see only "Spaces · Something new" and `s`: base64url of a 12-byte nonce, then the
// AES-256-GCM sealed JSON { device, title, subtitle, body, space?, chat?, thread? } with its 16-byte tag. The key is the one
// the app made and keeps in the keychain group they share (src/push.rs: service app.usespaces.push, account seal-locked).
// If anything is missing, the notification stays as Apple brought it.
//
// AES-GCM through CryptoKit: the App Store refuses CommonCrypto's CCCryptorGCMOneshotDecrypt as a non-public symbol
// (error 90338, 2026-12-11), though it runs on a device.

import CryptoKit
import Foundation
import Security
import UserNotifications

private func base64url(_ text: String) -> Data? {
  var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
  while s.count % 4 != 0 { s += "=" }
  return Data(base64Encoded: s)
}

// The key is under "seal-locked", readable after the first unlock (pushes arrive on a locked phone); "seal" is where
// an app from before kept it, readable only while unlocked.
private func sealingKey() -> Data? {
  for account in ["seal-locked", "seal"] {
    if let key = sealingKey(account) { return key }
  }
  return nil
}

private func sealingKey(_ account: String) -> Data? {
  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "app.usespaces.push",
    kSecAttrAccount as String: account,
    kSecAttrAccessGroup as String: "SZZ5WBV4PY.app.usespaces.shared",
    kSecReturnData as String: true,
  ]
  var out: CFTypeRef?
  guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess else { return nil }
  return out as? Data
}

private func opened(_ sealedText: String) -> [String: Any]? {
  guard let sealed = base64url(sealedText), let key = sealingKey(), key.count == 32, sealed.count >= 12 + 16,
    let box = try? AES.GCM.SealedBox(combined: sealed),
    let plain = try? AES.GCM.open(box, using: SymmetricKey(data: key))
  else { return nil }
  return (try? JSONSerialization.jsonObject(with: plain)) as? [String: Any]
}

@objc(NotificationService)
final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(
    _ request: UNNotificationRequest, withContentHandler handler: @escaping (UNNotificationContent) -> Void
  ) {
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      return handler(request.content)
    }
    if let s = request.content.userInfo["s"] as? String, let words = opened(s) {
      let selected = sealingKey("selected-device").flatMap { String(data: $0, encoding: .utf8) }
      apply(words, selected: selected, to: content)
    }
    handler(content)
  }

  override func serviceExtensionTimeWillExpire() {}
}

// A tap needs the destination even when the words must stay hidden.
func apply(_ words: [String: Any], selected: String?, to content: UNMutableNotificationContent) {
  let text = { (name: String) -> String in words[name] as? String ?? "" }
  let chat = (words["chat"] as? NSNumber)?.stringValue ?? ""
  content.userInfo = ["space": text("space"), "chat": chat, "tag": "", "side": "push/" + text("device")]
  guard selected == text("device") else { return }
  content.title = text("title").isEmpty ? "Spaces" : text("title")
  content.subtitle = text("subtitle")
  content.body = text("body")
  if !text("thread").isEmpty { content.threadIdentifier = text("thread") }
}
