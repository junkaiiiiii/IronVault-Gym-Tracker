# Apple account deletion: verification status

Implemented using existing Expo Apple authentication and Firebase JS authentication.
No native Firebase migration, custom backend, or Apple private key is added to the app.

## Flow

- Non-Apple accounts keep their existing deletion flow.
- Apple-linked accounts obtain fresh credentials with a SHA-256 nonce.
- Check the Apple user identifier against the linked provider, then reauthenticate the existing Firebase user.
- Submit the fresh authorization code and Firebase ID token to Google's accounts:revokeToken endpoint.
- Only after success, run the existing cloud/account/local deletion steps.
- Cancellation and revocation failure stop before data deletion. Network revocation requests have a 20-second timeout.
- An in-memory guard prevents simultaneous deletion attempts and is released in finally.
- Never persist or log Apple credentials or raw revocation responses.

## Verified locally

Run `npm run test:apple-deletion`. These tests use mocks only; they cannot contact Apple or Firebase.
They cover request sequencing, identity mismatch, cancellation, missing credentials, session changes,
HTTP/network failure, timeout, non-Apple bypass and nonce-bound reauthentication.
Settings integration guard checks inspect source; they are not native interaction tests.

## Release gate: NOT verified against Apple

Do not treat this implementation as end-to-end verified. Use a separate Apple Account with a disposable
IronVault account. Never test account deletion using an account containing important workouts.

Confirm on an iPhone:
- Apple provider Services ID, Team ID, Key ID and private key configuration is correct.
- The actual build's bundle ID is associated with the configured Apple primary app; a separate .dev ID may need separate configuration.
- Successful revocation, Firebase account deletion, cloud data deletion and local cleanup.
- Cancelling Apple verification leaves data unchanged and the UI responsive.
- Repeated taps do not start multiple operations; failed requests release the loading state.
- Interrupted deletion can be retried after signing back in.

The REST documentation lists redirectUri for CODE, but Firebase iOS's native request omits it.
This implementation follows the native request and sends the iOS bundle header. Native compatibility
with this project's provider must be tested; do not invent a web redirect URI for a native code.

Existing deletion is not atomic across Firestore and Firebase Auth. After successful revocation,
later deletion can fail; the app reports this separately and preserves local data. Existing cloud
rollback is best-effort, not a guarantee of complete recovery. Background sync/deletion coordination
and interruption recovery remain separate hardening work.

Unavailable Apple credentials or persistent failures must not strand a deletion request indefinitely.
The current failure path directs the user to support; operators must fulfill those requests through
a verified manual process. The app does not implement an automated pending-deletion queue.

Sources:
- https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/accounts/revokeToken
- https://github.com/firebase/firebase-ios-sdk/blob/main/FirebaseAuth/Sources/Swift/Backend/RPC/RevokeTokenRequest.swift
- https://firebase.google.com/docs/auth/ios/apple#token_revocation
