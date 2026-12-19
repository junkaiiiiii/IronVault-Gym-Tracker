export type LegalDocumentType = "terms" | "privacy";

export const LEGAL_LAST_UPDATED = "1 October 2026";
export const LEGAL_TERMS_VERSION = "terms-2026-10-01";
export const LEGAL_PRIVACY_VERSION = "privacy-2026-10-01";
export const LEGAL_WEBSITE_URL = "https://gymtracker-128ca.web.app";
export const LEGAL_SUPPORT_EMAIL = "ironvault.app@gmail.com";

export const CURRENT_LEGAL_ACCEPTANCE = {
  termsVersion: LEGAL_TERMS_VERSION,
  privacyVersion: LEGAL_PRIVACY_VERSION,
} as const;

export const LEGAL_DOCUMENTS: Record<LegalDocumentType, {
  title: string;
  version: string;
  sections: { title: string; body: string }[];
}> = {
  "terms": {
    "title": "Terms of Service",
    "version": "terms-2026-10-01",
    "sections": [
      {
        "title": "1. About These Terms",
        "body": "IronVault is operated by Wong Jun Kai. These terms govern your use of IronVault, a workout logging and training organisation app. By accepting these terms, you agree to use the app in accordance with them. The Privacy Policy explains how your information is handled. For support or questions about these terms, contact ironvault.app@gmail.com."
      },
      {
        "title": "2. Fitness and Medical Disclaimer",
        "body": "IronVault does not provide medical advice, diagnosis, treatment, coaching, personalised exercise prescriptions or emergency assistance. Historical weight prefills, target reps and RPE, statistics, PRs and estimates are informational. Training blocks and generated deload adjustments organise your chosen routines; they do not assess whether a load or programme is safe or appropriate for you. Review and adjust every planned or prefilled value before training. Exercise carries a risk of injury. Use appropriate equipment and seek qualified professional advice where needed; stop exercising if you experience pain, dizziness or other concerning symptoms."
      },
      {
        "title": "3. Accounts and Acceptable Use",
        "body": "Keep your account credentials secure and provide information you are authorised to use. You are responsible for the logs, notes, exercises, templates, schedules and other content you enter. Do not attempt unauthorised access to accounts or data, disrupt the service, or use it unlawfully. These terms do not restrict rights that applicable law does not allow us to restrict."
      },
      {
        "title": "4. Your Content and Sharing",
        "body": "You retain any rights you hold in your content. You permit IronVault to process it as needed to provide the features you use, as described in the Privacy Policy. Share or import content only when you have permission to do so. Shared templates can include custom exercises, cues and other information in the file. Review files and workout cards before sharing, and avoid including another person's private information without permission. Recipients may keep or redistribute copies outside IronVault's control. Import validation does not guarantee authenticity, safety of a training routine, or that a file cannot be edited."
      },
      {
        "title": "5. Storage, Sync and Restore",
        "body": "Local storage, cloud sync and exported backups are different features. Sync is not a versioned archive of every past change. Restoring a selected cloud category can replace current local data in that category; it is not simply a merge or a way to recover every previously deleted item. Review the app's confirmation before restoring, importing or deleting. Some next-session information is device-only and is not included in IronVault's cloud sync or exported backups. Keep appropriate backups before major changes. Storage, synchronisation and recovery can fail; do not rely on IronVault as your only copy of important information."
      },
      {
        "title": "6. Account Deletion",
        "body": "You can initiate account deletion from Settings > Account Actions > Delete Account. We verify account ownership before deletion; Apple-linked accounts may require fresh Apple verification and an attempt to revoke Apple sign-in access. The deletion process removes the Firebase account, username reservation, workouts, training blocks and cloud configuration, and attempts to clear account-specific data on the current device. These steps are not a single transaction: a connection or service failure can leave deletion incomplete. If an error is shown, retry or contact ironvault.app@gmail.com so we can help complete the request. Do not assume deletion succeeded after an error. Deletion does not remove exported backups, saved images, recipients' copies, or copies on other devices automatically."
      },
      {
        "title": "7. Availability and Legal Rights",
        "body": "We work to keep IronVault reliable, but cannot promise uninterrupted service, error-free calculations or recovery of every lost record. To the extent permitted by applicable law, we are not responsible for indirect or consequential losses arising from use of the app. Nothing in these terms excludes or limits liability that cannot lawfully be excluded or limited, including applicable liability for fraud or death or personal injury caused by negligence. Your mandatory consumer rights remain unaffected."
      },
      {
        "title": "8. Changes",
        "body": "Features and these terms may change. Updated terms will be available in the app and on the support website with a revised date. The app uses versioned acceptance and may require you to review and accept an updated version to continue. Changes do not remove rights you already have under applicable law. If you do not agree, you can stop using the service and request deletion of your account."
      }
    ]
  },
  "privacy": {
    "title": "Privacy Policy",
    "version": "privacy-2026-10-01",
    "sections": [
      {
        "title": "1. Information You Provide",
        "body": "IronVault processes account information such as email address, username/display name, authentication identifiers and sign-in provider details. It also processes the information you enter or generate through use of the app: workouts, warm-up and working sets, weights, reps, optional RPE, duration, notes, remarks, exercise history, PRs and statistics; templates, folders, splits, training blocks, deload selections, planned inputs and schedules; custom exercises, cues, favourites, exercise variants and attachments; gym names, machine brands and gym-specific replacements. Gym names are entered by you, not collected as GPS coordinates. Avoid entering sensitive information that is unnecessary for your workout tracking."
      },
      {
        "title": "2. Preferences and Technical Information",
        "body": "The app stores preferences such as units, rest timers, auto-check, plate calculator settings, Advanced Features switches and onboarding choices, plus active-session state, sync metadata, deletion markers and legal-document acceptance versions and timestamps. Authentication and hosting providers receive technical information needed to serve requests, such as IP addresses and request details. If you contact support, we receive the message and any information or attachments you choose to send."
      },
      {
        "title": "3. How Information Is Used",
        "body": "Information is used to authenticate accounts, reserve usernames, save and synchronise data, resume sessions, organise training, apply your preferences, calculate progress, import/export data, handle support and deletion requests, and maintain the service. We do not sell your personal information or workout data to data brokers. Historical prefills and planned values organise your data; they are not medical assessments or coaching."
      },
      {
        "title": "4. Device Storage and Cloud Sync",
        "body": "Workouts and app data may be stored locally on your device. Supported account data, including workout logs and RPE, templates, folders, training blocks and their planned inputs, custom exercises, equipment selections and preferences, may also be stored in Firebase through cloud sync. Next-session note drafts and normal-split next-session plans are stored locally and are not included in IronVault cloud sync or exported backups. When a plan is used, values recorded in the resulting workout become part of that workout's history and may sync. Next-session drafts are cleared when their applicable workout is finished, not merely abandoned. Interactive guide practice uses temporary demo state and is not saved to your workout history or synced."
      },
      {
        "title": "5. Service Providers and External Content",
        "body": "IronVault uses Google Firebase for authentication, database hosting and cloud sync, and Apple or Google when you choose their sign-in options. Apple account-deletion verification may send fresh authentication credentials to Firebase to attempt token revocation; the app does not intentionally save or log those revocation credentials. The exercise library retrieves data from GitHub and may load images from external hosts, which receive the network information needed to serve those requests. Sharing or opening external links involves the service you choose and its own privacy practices. Provider infrastructure may process information outside your country. Firebase privacy information is available at https://firebase.google.com/support/privacy; Apple at https://www.apple.com/legal/privacy/; Google at https://policies.google.com/privacy; and GitHub at https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement."
      },
      {
        "title": "6. Sharing, Backups and Restore",
        "body": "Template exports can contain the template's exercise structure and required custom-exercise details. Workout cards contain the information shown on the generated card. Full backup exports contain supported app data and may reveal fitness records and personal notes. Files and images you export or share are outside IronVault's control; recipients can retain copies. Store them securely and review their contents before sharing. Cloud category restore can replace current local data in selected categories. It is not a versioned backup of all previous states."
      },
      {
        "title": "7. Retention and Deletion",
        "body": "Account-linked cloud information remains available for the service until you delete the relevant data or account. Offline changes may remain on a device until it reconnects; failed sync does not confirm cloud deletion. Local-only drafts remain until consumed by the relevant feature or removed through app/device cleanup. Disabling Advanced Features, signing out or uninstalling the app does not itself delete your cloud account or all previously recorded data. You can initiate account deletion from Settings > Account Actions > Delete Account. We verify account ownership before deletion; Apple-linked accounts may require fresh Apple verification and an attempt to revoke Apple sign-in access. The deletion process removes the Firebase account, username reservation, workouts, training blocks and cloud configuration, and attempts to clear account-specific data on the current device. These steps are not a single transaction: a connection or service failure can leave deletion incomplete. If an error is shown, retry or contact ironvault.app@gmail.com so we can help complete the request. Do not assume deletion succeeded after an error. Deletion does not remove exported backups, saved images, recipients' copies, or copies on other devices automatically. Service-provider operational logs and backup copies, if retained by those providers, follow their applicable retention practices and may not disappear immediately when active account data is deleted."
      },
      {
        "title": "8. Your Choices and Requests",
        "body": "You can edit supported records, export a backup, change feature settings, and initiate account deletion in the app. Disabling optional features prevents their normal use but does not erase historical records. Device settings control permissions such as notifications and saving images. To request access, correction, deletion, or to raise a privacy concern or withdraw consent where applicable, contact ironvault.app@gmail.com. We may need to verify ownership before handling a request. Some service functions cannot continue without the information needed to provide them. Your rights and applicable exceptions depend on the law that applies to you; this policy does not limit those rights."
      },
      {
        "title": "9. Security",
        "body": "We use Firebase authentication, access controls and other technical safeguards, but cannot guarantee absolute security. Local app storage and exported files should not be treated as an encrypted vault. Protect access to your device and exported files. Never send passwords, Apple private keys or authentication tokens to support."
      },
      {
        "title": "10. Changes and Contact",
        "body": "IronVault is operated by Wong Jun Kai, who is responsible for the handling of personal information described in this policy. This policy describes IronVault's current features; older app versions may differ. Updated versions are published in the app and on the support website. For privacy questions, support or unresolved deletion requests, contact IronVault support at ironvault.app@gmail.com."
      }
    ]
  }
};
