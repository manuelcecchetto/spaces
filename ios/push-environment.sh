#!/bin/sh
# A release binary can be signed for either APNs service. Copy the signer's choice into
# the signed application plist, then compare it with the actual entitlements after signing.
set -eu
fail() { echo "push: $*" >&2; exit 1; }
case "${1:-}:$#" in
  prepare:4) # prepare <Spaces.app> <signing-entitlements.plist> development|production
    env=$(plutil -extract aps-environment raw -expect string "$3") || fail "missing aps-environment"
    case "$env" in development|production) ;; *) fail "invalid aps-environment" ;; esac
    [ "$env" = "$4" ] || fail "wrong APNs environment for this package"
    plutil -replace SpacesPushEnvironment -string "$env" "$2/Info.plist"
    ;;
  verify:2) # verify <Spaces.app>
    codesign --verify --strict --deep "$2"
    actual=$(codesign -d --entitlements :- "$2" 2>/dev/null | plutil -extract aps-environment raw -expect string -) ||
      fail "no signed push entitlement"
    case "$actual" in development|production) ;; *) fail "invalid signed environment" ;; esac
    marked=$(plutil -extract SpacesPushEnvironment raw -expect string "$2/Info.plist") || fail "missing push route"
    [ "$marked" = "$actual" ] || fail "push route and signature disagree"
    ;;
  *) fail "use prepare <app> <entitlements> development|production or verify <app>" ;;
esac
