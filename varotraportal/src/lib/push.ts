import { getApp } from 'firebase/app';
import { deleteToken, getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { firebaseConfig } from './firebase';

async function messagingServiceWorker(): Promise<ServiceWorkerRegistration> {
  const config = new URLSearchParams({
    apiKey: firebaseConfig.apiKey,
    authDomain: firebaseConfig.authDomain,
    projectId: firebaseConfig.projectId,
    appId: firebaseConfig.appId,
    messagingSenderId: firebaseConfig.messagingSenderId,
  });
  return navigator.serviceWorker.register(`/firebase-messaging-sw.js?${config.toString()}`);
}

export async function registerBrowserPush(): Promise<string> {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    throw new Error('Les notifications push ne sont pas prises en charge par ce navigateur.');
  }
  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Autorisation de notification refusée.');
  if (!(await isSupported())) {
    throw new Error('Les notifications push Firebase ne sont pas prises en charge par ce navigateur.');
  }
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY?.trim();
  if (!vapidKey) throw new Error('La clé publique VAPID Firebase n’est pas configurée.');
  const registration = await messagingServiceWorker();
  const token = await getToken(getMessaging(getApp()), { vapidKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error('Firebase n’a pas fourni de jeton push pour ce navigateur.');
  return token;
}

export async function revokeBrowserPush(): Promise<string | null> {
  if (!(await isSupported())) return null;
  const registration = await messagingServiceWorker();
  const messaging = getMessaging(getApp());
  const token = await getToken(messaging, {
    vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY?.trim(),
    serviceWorkerRegistration: registration,
  });
  if (token) await deleteToken(messaging);
  return token || null;
}

export async function listenForForegroundPush(
  onNotification: (title: string, body: string) => void,
): Promise<() => void> {
  if (Notification.permission !== 'granted' || !(await isSupported())) return () => undefined;
  return onMessage(getMessaging(getApp()), (payload) => {
    const title = payload.notification?.title || 'VAROTRA';
    const body = payload.notification?.body || '';
    onNotification(title, body);
  });
}
