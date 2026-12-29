const config = new URL(self.location.href).searchParams;

importScripts('https://www.gstatic.com/firebasejs/10.13.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.13.2/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: config.get('apiKey'),
  authDomain: config.get('authDomain'),
  projectId: config.get('projectId'),
  appId: config.get('appId'),
  messagingSenderId: config.get('messagingSenderId'),
});

const messaging = firebase.messaging();
messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || 'VAROTRA';
  const body = payload.notification?.body || '';
  self.registration.showNotification(title, {
    body,
    icon: payload.notification?.icon || '/brand/Varotra_icone.svg',
    data: { link: payload.fcmOptions?.link || 'https://varotra.site/?portal=license' },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = event.notification.data?.link || 'https://varotra.site/?portal=license';
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const windowClient of windows) {
      if ('focus' in windowClient) {
        await windowClient.focus();
        windowClient.navigate(link);
        return;
      }
    }
    await self.clients.openWindow(link);
  })());
});
