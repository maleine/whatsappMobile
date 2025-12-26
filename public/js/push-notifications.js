// ============================================
// public/js/push-notifications.js - Client Push
// ============================================
class PushNotificationClient {
  constructor() {
    this.vapidPublicKey = null;
    this.subscription = null;
  }

  async init() {
    if (!('serviceWorker' in navigator)) {
      console.warn('Service Worker non supporté');
      return false;
    }

    if (!('PushManager' in window)) {
      console.warn('Push API non supportée');
      return false;
    }

    try {
      // Enregistrer le service worker
      const registration = await navigator.serviceWorker.register('/push-sw.js');
      console.log('✅ Service Worker enregistré');

      // Demander la permission
      const permission = await this.requestPermission();
      if (permission !== 'granted') {
        console.warn('Permission notifications refusée');
        return false;
      }

      // S'abonner aux notifications
      await this.subscribe(registration);
      return true;

    } catch (error) {
      console.error('Erreur init push:', error);
      return false;
    }
  }

  async requestPermission() {
    const permission = await Notification.requestPermission();
    return permission;
  }

  async subscribe(registration) {
    try {
      // Récupérer la clé VAPID publique depuis le serveur
      const response = await fetch('/api/notifications/vapid-public-key');
      const data = await response.json();
      this.vapidPublicKey = data.publicKey;

      // Convertir la clé en Uint8Array
      const convertedVapidKey = this.urlBase64ToUint8Array(this.vapidPublicKey);

      // S'abonner
      this.subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedVapidKey
      });

      console.log('✅ Abonné aux notifications push');

      // Envoyer la subscription au serveur
      await fetch('/api/notifications/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: this.subscription })
      });

      return this.subscription;

    } catch (error) {
      console.error('Erreur subscription:', error);
      throw error;
    }
  }

  async unsubscribe() {
    if (!this.subscription) return;

    try {
      await this.subscription.unsubscribe();
      console.log('✅ Désabonné des notifications');
    } catch (error) {
      console.error('Erreur unsubscribe:', error);
    }
  }

  urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding)
      .replace(/\-/g, '+')
      .replace(/_/g, '/');

    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);

    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  // Tester une notification
  async testNotification() {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Test WhatsApp Mobile', {
        body: 'Les notifications fonctionnent !',
        icon: '/icons/icon-192x192.png',
        badge: '/icons/badge-72x72.png'
      });
    }
  }
}

// Initialisation automatique
const pushClient = new PushNotificationClient();

// Demander la permission au chargement
document.addEventListener('DOMContentLoaded', () => {
  // Attendre 3 secondes avant de demander
  setTimeout(() => {
    pushClient.init().then(success => {
      if (success) {
        console.log('✅ Notifications push activées');
      }
    });
  }, 3000);
});
