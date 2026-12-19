import { Platform } from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import Constants from "expo-constants";
import { OAuthProvider, reauthenticateWithCredential, type User } from "firebase/auth";
import { auth } from "../config/firebaseConfig";
import { AppleRevocationError, revokeAppleAuthorization } from "./appleRevocation";

export const hasAppleProvider = (user: User) => user.providerData.some(provider => provider.providerId === "apple.com");

export async function prepareAppleAccountDeletion(user: User): Promise<boolean> {
  const provider = user.providerData.find(item => item.providerId === "apple.com");
  if (!provider) return false;
  if (Platform.OS !== "ios" || !(await AppleAuthentication.isAvailableAsync())) {
    throw new AppleRevocationError("apple/unavailable", "Please delete this Apple-linked account from IronVault on your Apple device. If you no longer have access, contact support for account deletion.");
  }
  const rawNonce = Crypto.randomUUID();
  const nonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  await revokeAppleAuthorization({
    expectedAppleUser: provider.uid,
    apiKey: auth.app.options.apiKey || "",
    bundleId: Constants.expoConfig?.ios?.bundleIdentifier || "",
    tenantId: auth.tenantId,
    isCurrentUser: () => auth.currentUser?.uid === user.uid,
    requestCredential: () => AppleAuthentication.signInAsync({ nonce }),
    reauthenticate: async identityToken => {
      const credential = new OAuthProvider("apple.com").credential({ idToken: identityToken, rawNonce });
      await reauthenticateWithCredential(user, credential);
    },
    getIdToken: () => user.getIdToken(true),
    fetch: (url, options) => fetch(url, options),
  });
  return true;
}
