/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PORTAL_API_BASE_URL?: string;
  readonly VITE_LICENSE_API_BASE_URL?: string;
  readonly VITE_CLOUDFLARE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_PORTAL_TURNSTILE_DISABLED?: string;
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_FIRESTORE_DATABASE_ID?: string;
  readonly VITE_FIREBASE_VAPID_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
