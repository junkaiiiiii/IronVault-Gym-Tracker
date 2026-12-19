#!/usr/bin/env node
// No Firebase configuration is loaded and no real network requests are permitted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
function compile(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, require: name => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  }, AbortController, setTimeout, clearTimeout, fetch: () => { throw Error('Real network forbidden'); } });
  return exports;
}
const core = compile('src/utils/appleRevocation.ts', {});
function fixture(overrides = {}) {
  const calls = [];
  return { calls, deps: {
    expectedAppleUser: 'apple-user', apiKey: 'test-key', bundleId: 'com.test.app', isCurrentUser: () => true,
    requestCredential: async () => { calls.push('apple'); return { user: 'apple-user', identityToken: 'identity', authorizationCode: 'code' }; },
    reauthenticate: async token => { assert.equal(token, 'identity'); calls.push('reauth'); },
    getIdToken: async () => { calls.push('firebase-token'); return 'firebase-id'; },
    fetch: async (url, options) => {
      calls.push('revoke');
      assert.equal(options.headers['X-Ios-Bundle-Identifier'], 'com.test.app');
      assert.equal(url, 'https://identitytoolkit.googleapis.com/v2/accounts:revokeToken?key=test-key');
      assert.deepEqual(JSON.parse(options.body), { providerId: 'apple.com', tokenType: 'CODE', token: 'code', idToken: 'firebase-id' });
      return { ok: true };
    }, ...overrides,
  } };
}
(async () => {
  let f = fixture();
  await core.revokeAppleAuthorization(f.deps);
  assert.deepEqual(f.calls, ['apple', 'reauth', 'firebase-token', 'revoke']);
  console.log('PASS verifies identity before requesting revocation; sends native code, not identity token');
  for (const [name, override, code] of [
    ['cancel', { requestCredential: async () => { throw { code: 'ERR_REQUEST_CANCELED' }; } }, 'ERR_REQUEST_CANCELED'],
    ['wrong account', { requestCredential: async () => ({ user: 'wrong' }) }, 'apple/account-mismatch'],
    ['missing code', { requestCredential: async () => ({ user: 'apple-user', identityToken: 'identity' }) }, 'apple/missing-credential'],
    ['changed session', { isCurrentUser: () => false }, 'apple/session-changed'],
    ['reauth failure', { reauthenticate: async () => { throw { code: 'auth/user-mismatch' }; } }, 'auth/user-mismatch'],
  ]) {
    f = fixture(override);
    await assert.rejects(core.revokeAppleAuthorization(f.deps), error => error.code === code);
    assert.ok(!f.calls.includes('revoke'));
    console.log('PASS stops before revocation on ' + name);
  }
  for (const [name, response, code] of [
    ['HTTP rejection', async () => ({ ok: false }), 'apple/revocation-failed'],
    ['network failure', async () => { throw Error('SENSITIVE RAW PAYLOAD'); }, 'apple/network'],
    ['timeout', () => new Promise(() => {}), 'apple/timeout'],
  ]) {
    f = fixture({ fetch: response, timeoutMs: 5 });
    await assert.rejects(core.revokeAppleAuthorization(f.deps), error => error.code === code && !error.message.includes('SENSITIVE'));
    console.log('PASS safe error and bounded request: ' + name);
  }
  let current = true;
  f = fixture({ isCurrentUser: () => current, reauthenticate: async () => { current = false; } });
  await assert.rejects(core.revokeAppleAuthorization(f.deps), error => error.code === 'apple/session-changed');
  assert.ok(!f.calls.includes('revoke'));
  console.log('PASS session changes after Apple prompt cannot revoke another account');

  const user = { uid: 'u', providerData: [{ providerId: 'apple.com', uid: 'apple-user' }] };
  let requests = 0;
  let reauthUser;
  const wrapper = compile('src/utils/appleAccountDeletion.ts', {
    'react-native': { Platform: { OS: 'ios' } },
    'expo-constants': { default: { expoConfig: { ios: { bundleIdentifier: 'com.test.app' } } } },
    'expo-apple-authentication': { isAvailableAsync: async () => true, signInAsync: async ({ nonce }) => { assert.equal(nonce, 'hashed'); return {}; } },
    'expo-crypto': { randomUUID: () => 'nonce', CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async () => 'hashed' },
    'firebase/auth': { OAuthProvider: class { credential(value) { return value; } }, reauthenticateWithCredential: async (u, credential) => { reauthUser = u; assert.equal(credential.rawNonce, 'nonce'); } },
    '../config/firebaseConfig': { auth: { currentUser: user, app: { options: { apiKey: 'test' } } } },
    './appleRevocation': { AppleRevocationError: core.AppleRevocationError, revokeAppleAuthorization: async deps => { requests++; await deps.requestCredential(); await deps.reauthenticate('identity'); assert.equal(deps.expectedAppleUser, 'apple-user'); } },
  });
  assert.equal(await wrapper.prepareAppleAccountDeletion({ providerData: [{ providerId: 'password' }] }), false);
  assert.equal(requests, 0);
  assert.equal(await wrapper.prepareAppleAccountDeletion(user), true);
  assert.equal(reauthUser, user);
  console.log('PASS non-Apple bypass and nonce-bound reauthentication of existing user');

  const screen = fs.readFileSync(path.join(root, 'src/screens/SettingsScreen.tsx'), 'utf8');
  const handler = screen.slice(screen.indexOf('const handleDeleteAccount ='), screen.indexOf('const openUsernameEditor ='));
  assert.ok(handler.indexOf('if (deleteInFlightRef.current) return') < handler.indexOf('await prepareAppleAccountDeletion'));
  assert.ok(handler.indexOf('deleteInFlightRef.current = true') < handler.indexOf('await prepareAppleAccountDeletion'));
  assert.ok(handler.indexOf('await prepareAppleAccountDeletion') < handler.indexOf('deleteDoc('));
  assert.match(handler, /finally\s*\{\s*deleteInFlightRef.current = false;\s*setIsDeleting\(false\)/);
  console.log('PASS deletion integration source guard/order/finally checks (not a native UI test)');
})().catch(error => { console.error(error); process.exitCode = 1; });
