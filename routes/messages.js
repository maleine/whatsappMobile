// ============================================
// routes/messages.js - Gestion des messages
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

  // RÉCUPÉRER MESSAGES PAR CONTACT
  router.get('/', async (req, res) => {
    const { contact_id, group_id, limit = 50, offset = 0 } = req.query;

    try {
      let query, params;

      if (contact_id) {
        query = `SELECT * FROM messages 
                 WHERE contact_id = ? 
                 ORDER BY timestamp ASC 
                 LIMIT ? OFFSET ?`;
        params = [contact_id, parseInt(limit), parseInt(offset)];
      } else if (group_id) {
        query = `SELECT m.*, c.name as sender_name, c.profile_pic as sender_pic
                 FROM messages m
                 LEFT JOIN contacts c ON m.contact_id = c.id
                 WHERE m.group_id = ?
                 ORDER BY m.timestamp ASC
                 LIMIT ? OFFSET ?`;
        params = [group_id, parseInt(limit), parseInt(offset)];
      } else {
        return res.status(400).json({ error: 'contact_id ou group_id requis' });
      }

      const [messages] = await db.query(query, params);

      res.json({
        success: true,
        messages,
        count: messages.length
      });
    } catch (error) {
      console.error('Erreur récupération messages:', error);
      res.status(500).json({ error: 'Erreur serveur' });
    }
  });

  // ENVOYER UN MESSAGE
  router.post('/send', async (req, res) => {
    const { contact_id, group_id, content, media_url, media_type } = req.body;

    if (!content || (!contact_id && !group_id)) {
      return res.status(400).json({ error: 'Données incomplètes' });
    }

    try {
      const message_id = `msg_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const timestamp = Date.now();

      const [result] = await db.query(
        `INSERT INTO messages (message_id, contact_id, group_id, direction, content, media_url, media_type, timestamp, status)
         VALUES (?, ?, ?, 'outgoing', ?, ?, ?, ?, 'sent')`,
        [message_id, contact_id || null, group_id || null, content, media_url || null, media_type || null, timestamp]
      );

      res.status(201).json({
        success: true,
        message: 'Message envoyé',
        message_id,
        id: result.insertId
      });
    } catch (error) {
      console.error('Erreur envoi message:', error);
      res.status(500).json({ error: 'Erreur envoi' });
    }
  });

  // MARQUER COMME LU
  router.post('/mark-read', async (req, res) => {
    const { contact_id } = req.body;

    if (!contact_id) {
      return res.status(400).json({ error: 'contact_id requis' });
    }

    try {
      await db.query(
        "UPDATE messages SET is_read = 1 WHERE contact_id = ? AND direction = 'incoming'",
        [contact_id]
      );

      res.json({ success: true, message: 'Messages marqués comme lus' });
    } catch (error) {
      console.error('Erreur marquage lu:', error);
      res.status(500).json({ error: 'Erreur' });
    }
  });

  // METTRE À JOUR STATUT
  router.put('/status', async (req, res) => {
    const { message_id, status } = req.body;

    if (!message_id || !status) {
      return res.status(400).json({ error: 'Données incomplètes' });
    }

    try {
      await db.query(
        'UPDATE messages SET status = ? WHERE message_id = ?',
        [status, message_id]
      );

      res.json({ success: true, message: 'Statut mis à jour' });
    } catch (error) {
      console.error('Erreur mise à jour statut:', error);
      res.status(500).json({ error: 'Erreur mise à jour' });
    }
  });

  return router;
};
