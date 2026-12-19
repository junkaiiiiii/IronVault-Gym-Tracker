export class AppleRevocationError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

type Credential = { user: string; identityToken: string | null; authorizationCode: string | null };
type Dependencies = {
  expectedAppleUser: string;
  apiKey: string;
  bundleId: string;
  tenantId?: string | null;
  requestCredential: () => Promise<Credential>;
  reauthenticate: (identityToken: string) => Promise<void>;
  getIdToken: () => Promise<string>;
  isCurrentUser: () => boolean;
  fetch: typeof fetch;
  timeoutMs?: number;
};

// Keep credentials in memory only. Never log the request, raw errors, or response body.
export async function revokeAppleAuthorization(deps: Dependencies): Promise<void> {
  const assertCurrent = () => {
    if (!deps.isCurrentUser()) throw new AppleRevocationError("apple/session-changed", "Your signed-in account changed. Please try again.");
  };
  assertCurrent();
  if (!deps.apiKey || !deps.expectedAppleUser || !deps.bundleId) throw new AppleRevocationError("apple/configuration", "Apple account verification is unavailable. No data has been deleted.");
  const credential = await deps.requestCredential();
  assertCurrent();
  if (credential.user !== deps.expectedAppleUser) throw new AppleRevocationError("apple/account-mismatch", "Choose the Apple Account linked to this IronVault account. No data has been deleted.");
  if (!credential.identityToken || !credential.authorizationCode) throw new AppleRevocationError("apple/missing-credential", "Apple did not return the required credentials. No data has been deleted. Please try again.");
  await deps.reauthenticate(credential.identityToken);
  assertCurrent();
  const idToken = await deps.getIdToken();
  assertCurrent();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new AppleRevocationError("apple/timeout", "Apple verification timed out. No workout data has been deleted. Please try again."));
      }, deps.timeoutMs ?? 20000);
    });
    // Match Firebase iOS RevokeTokenRequest: native Apple codes have no web redirect URI.
    // Live compatibility with this project's Apple provider still needs device verification.
    const response = await Promise.race([deps.fetch(
      `https://identitytoolkit.googleapis.com/v2/accounts:revokeToken?key=${encodeURIComponent(deps.apiKey)}`,
      {
        method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Ios-Bundle-Identifier": deps.bundleId },
        body: JSON.stringify({ providerId: "apple.com", tokenType: "CODE", token: credential.authorizationCode,
          idToken, ...(deps.tenantId ? { tenantId: deps.tenantId } : {}) }),
      },
    ), timeout]);
    if (!response.ok) throw new AppleRevocationError("apple/revocation-failed", "Apple access could not be revoked. No workout data has been deleted. Please try again; if this continues, contact support.");
    assertCurrent();
  } catch (error) {
    if (error instanceof AppleRevocationError) throw error;
    throw new AppleRevocationError("apple/network", "Could not finish Apple verification. No workout data has been deleted. Check your connection and try again.");
  } finally {
    if (timer) clearTimeout(timer);
  }
}
