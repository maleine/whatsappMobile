// ============================================
// push-notifications.js - Notifications Push
// ============================================
class PushNotificationManager {
  constructor(pool) {
    this.pool = pool;
    this.subscriptions = new Map();
  }

  // Sauvegarder une subscription
  async saveSubscription(userId, subscription) {
    try {
      await this.pool.query(`
        INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          p256dh = VALUES(p256dh),
          auth = VALUES(auth),
          updated_at = NOW()
      `, [
        userId,
        subscription.endpoint,
        subscription.keys.p256dh,
        subscription.keys.auth
      ]);

      this.subscriptions.set(userId, subscription);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Récupérer les subscriptions d'un utilisateur
  async getUserSubscriptions(userId) {
    const [subs] = await this.pool.query(
      'SELECT * FROM push_subscriptions WHERE user_id = ? AND is_active = TRUE',
      [userId]
    );

    return subs.map(sub => ({
      endpoint: sub.endpoint,
      keys: {
        p256dh: sub.p256dh,
        auth: sub.auth
      }
    }));
  }

  // Envoyer une notification
  async sendNotification(userId, notification) {
    const subscriptions = await this.getUserSubscriptions(userId);

    if (subscriptions.length === 0) {
      console.log('Pas de subscription pour user:', userId);
      return;
    }

    const webpush = require('web-push');

    // Configuration VAPID (à générer avec web-push generate-vapid-keys)
    const vapidKeys = {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY
    };

    webpush.setVapidDetails(
      'mailto:contact@votreapp.com',
      vapidKeys.publicKey,
      vapidKeys.privateKey
    );

    const payload = JSON.stringify({
      title: notification.title,
      body: notification.body,
      icon: notification.icon || '/icons/icon-192x192.png',
      badge: notification.badge || '/icons/badge-72x72.png',
      data: notification.data || {},
      timestamp: Date.now()
    });

    for (const subscription of subscriptions) {
      try {
        await webpush.sendNotification(subscription, payload);
        console.log('✅ Notification envoyée à user:', userId);
      } catch (error) {
        console.error('❌ Erreur notification:', error);
        
        // Supprimer la subscription si expirée
        if (error.statusCode === 410) {
          await this.removeSubscription(subscription.endpoint);
        }
      }
    }

    // Sauvegarder dans l'historique
    await this.saveNotificationHistory(userId, notification);
  }

  // Sauvegarder l'historique
  async saveNotificationHistory(userId, notification) {
    await this.pool.query(`
      INSERT INTO notification_history (user_id, title, body, data)
      VALUES (?, ?, ?, ?)
    `, [userId, notification.title, notification.body, JSON.stringify(notification.data || {})]);
  }

  // Supprimer une subscription
  async removeSubscription(endpoint) {
    await this.pool.query(
      'UPDATE push_subscriptions SET is_active = FALSE WHERE endpoint = ?',
      [endpoint]
    );
  }

  // Notifier nouveau message
  async notifyNewMessage(userId, contactName, messageContent) {
    await this.sendNotification(userId, {
      title: contactName,
      body: messageContent,
      icon: '/icons/icon-192x192.png',
      data: {
        type: 'message',
        contactName,
        url: '/'
      }
    });
  }

  // Notifier appel manqué
  async notifyMissedCall(userId, contactName) {
    await this.sendNotification(userId, {
      title: 'Appel manqué',
      body: `${contactName} vous a appelé`,
      icon: '/icons/icon-192x192.png',
      data: {
        type: 'call',
        contactName
      }
    });
  }
}