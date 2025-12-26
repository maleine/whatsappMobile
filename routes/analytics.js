// ============================================
// routes/analytics.js - Route Analytics Node.js
// ============================================
const express = require('express');
const router = express.Router();

const authMiddleware = (req, res, next) => {
  if (!req.session.user_id) {
    return res.status(401).json({ error: 'Non authentifié' });
  }
  next();
};

module.exports = (db) => {
  router.use(authMiddleware);

  // STATISTIQUES GLOBALES
  router.get('/stats', async (req, res) => {
    try {
      const { period = 7 } = req.query;
      const userId = req.session.user_id;

      // Statistiques globales
      const [overallStats] = await db.query(`
        SELECT 
          (SELECT COUNT(*) FROM contacts WHERE user_id = ?) as total_contacts,
          (SELECT COUNT(*) FROM messages WHERE user_id = ?) as total_messages,
          (SELECT COUNT(*) FROM messages WHERE user_id = ? AND direction = 'outgoing') as sent_messages,
          (SELECT COUNT(*) FROM messages WHERE user_id = ? AND direction = 'incoming') as received_messages,
          (SELECT COUNT(*) FROM groups WHERE user_id = ?) as total_groups
      `, [userId, userId, userId, userId, userId]);

      // Messages par période
      const startTimestamp = Date.now() - (period * 24 * 60 * 60 * 1000);
      const [byPeriod] = await db.query(`
        SELECT 
          DATE(FROM_UNIXTIME(timestamp/1000)) as date,
          COUNT(*) as total,
          COUNT(CASE WHEN direction = 'outgoing' THEN 1 END) as sent,
          COUNT(CASE WHEN direction = 'incoming' THEN 1 END) as received
        FROM messages
        WHERE user_id = ? AND timestamp >= ?
        GROUP BY DATE(FROM_UNIXTIME(timestamp/1000))
        ORDER BY date ASC
      `, [userId, startTimestamp]);

      // Top 10 contacts
      const [topContacts] = await db.query(`
        SELECT 
          c.id, c.name, c.phone, c.profile_pic,
          COUNT(m.id) as message_count,
          MAX(m.timestamp) as last_message
        FROM contacts c
        JOIN messages m ON c.id = m.contact_id
        WHERE c.user_id = ?
        GROUP BY c.id
        ORDER BY message_count DESC
        LIMIT 10
      `, [userId]);

      // Activité par heure
      const [activityByHour] = await db.query(`
        SELECT 
          HOUR(FROM_UNIXTIME(timestamp/1000)) as hour,
          COUNT(*) as message_count,
          COUNT(CASE WHEN direction = 'outgoing' THEN 1 END) as sent,
          COUNT(CASE WHEN direction = 'incoming' THEN 1 END) as received
        FROM messages
        WHERE user_id = ? AND timestamp > ?
        GROUP BY hour
        ORDER BY hour
      `, [userId, Date.now() - (30 * 24 * 60 * 60 * 1000)]);

      // Taux de lecture
      const [readRate] = await db.query(`
        SELECT 
          COUNT(*) as total,
          COUNT(CASE WHEN status = 'read' THEN 1 END) as read_count,
          (COUNT(CASE WHEN status = 'read' THEN 1 END) / COUNT(*)) * 100 as read_rate
        FROM messages
        WHERE user_id = ? AND direction = 'outgoing' AND timestamp > ?
      `, [userId, Date.now() - (30 * 24 * 60 * 60 * 1000)]);

      // Temps de réponse moyen (simplifié)
      const responseTime = 5 * 60 * 1000; // 5 minutes par défaut (à calculer réellement)

      res.json({
        success: true,
        overall: overallStats[0],
        byPeriod,
        topContacts,
        activityByHour,
        readRate: readRate[0] || { read_rate: 0 },
        responseTime
      });

    } catch (error) {
      console.error('Erreur stats:', error);
      res.status(500).json({ error: error.message });
    }
  });

  return router;
};




