// The phone's notification extension: opens a push sealed by the Mac (seed/brain/push.mjs) and shows its words.
//
// Apple and the push gateway see only "Spaces · Something new" and `s`: base64url of a 12-byte nonce, then the
// AES-256-GCM sealed JSON { title, subtitle, body, space?, chat?, thread? } with its 16-byte tag. The key is the one
// the app made and keeps in the keychain group they share (src/push.rs: service app.usespaces.push, account seal).
// If anything is missing, the notification stays as Apple brought it.
//
// AES-GCM through CommonCrypto's CCCryptorGCMOneshotDecrypt (public in libcommonCrypto since iOS 13, not in a header).

#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#import <Security/Security.h>

typedef int32_t CCCryptorStatus;
extern CCCryptorStatus CCCryptorGCMOneshotDecrypt(uint32_t alg, const void *key, size_t keyLength, const void *iv, size_t ivLen,
                                                  const void *aData, size_t aDataLen, const void *dataIn, size_t dataInLength,
                                                  void *dataOut, const void *tagIn, size_t tagLength);

static NSData *base64url(NSString *text) {
  NSMutableString *s = [[text stringByReplacingOccurrencesOfString:@"-" withString:@"+"] mutableCopy];
  [s replaceOccurrencesOfString:@"_" withString:@"/" options:0 range:NSMakeRange(0, s.length)];
  while (s.length % 4) [s appendString:@"="];
  return [[NSData alloc] initWithBase64EncodedString:s options:0];
}

static NSData *sealingKey(void) {
  NSDictionary *query = @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : @"app.usespaces.push",
    (__bridge id)kSecAttrAccount : @"seal",
    (__bridge id)kSecAttrAccessGroup : @"SZZ5WBV4PY.app.usespaces.shared",
    (__bridge id)kSecReturnData : @YES,
  };
  CFTypeRef out = NULL;
  if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &out) != errSecSuccess) return nil;
  return (__bridge_transfer NSData *)out;
}

static NSDictionary *opened(NSString *sealedText) {
  NSData *sealed = base64url(sealedText), *key = sealingKey();
  if (!sealed || key.length != 32 || sealed.length < 12 + 16) return nil;
  const uint8_t *bytes = sealed.bytes;
  size_t length = sealed.length - 12 - 16;
  NSMutableData *plain = [NSMutableData dataWithLength:length];
  // kCCAlgorithmAES = 0
  if (CCCryptorGCMOneshotDecrypt(0, key.bytes, 32, bytes, 12, NULL, 0, bytes + 12, length, plain.mutableBytes, bytes + 12 + length, 16) != 0) return nil;
  id value = [NSJSONSerialization JSONObjectWithData:plain options:0 error:nil];
  return [value isKindOfClass:[NSDictionary class]] ? value : nil;
}

@interface NotificationService : UNNotificationServiceExtension
@end

@implementation NotificationService
- (void)didReceiveNotificationRequest:(UNNotificationRequest *)request withContentHandler:(void (^)(UNNotificationContent *))handler {
  UNMutableNotificationContent *content = [request.content mutableCopy];
  id s = request.content.userInfo[@"s"];
  NSDictionary *words = [s isKindOfClass:[NSString class]] ? opened(s) : nil;
  if (words) {
    NSString *(^text)(NSString *) = ^NSString *(NSString *name) { id v = words[name]; return [v isKindOfClass:[NSString class]] ? v : @""; };
    content.title = text(@"title").length ? text(@"title") : @"Spaces";
    content.subtitle = text(@"subtitle");
    content.body = text(@"body");
    if (text(@"thread").length) content.threadIdentifier = text(@"thread");
    // What a press opens, as the app's own notifications carry it (src/notify.rs).
    id chat = words[@"chat"];
    content.userInfo = @{
      @"space" : text(@"space"),
      @"chat" : [chat isKindOfClass:[NSNumber class]] ? [chat stringValue] : @"",
      @"tag" : @"",
      @"side" : @"",
    };
  }
  handler(content);
}
- (void)serviceExtensionTimeWillExpire {
}
@end
