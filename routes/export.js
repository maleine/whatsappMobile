// ============================================
// routes/export.js - Export de conversations
// ============================================
const express = require('express');
const router = express.Router();
const archiver = require('archiver');

const authMiddleware = (req, res, next) => {
  if (!req.session.user_id) {
    return res.status(401).json({ error: 'Non authentifié' });
  }
  next();
};

module.exports = (db) => {
  router.use(authMiddleware);

  router.get('/', async (req, res) => {
    const { format = 'json', startDate, endDate, contactIds } = req.query;

    try {
      // Construire la requête
      let query = `SELECT m.*, c.name as contact_name, c.phone as contact_phone
                   FROM messages m
                   JOIN contacts c ON m.contact_id = c.id
                   WHERE 1=1`;
      const params = [];

      if (startDate) {
        query += ' AND m.timestamp >= ?';
        params.push(new Date(startDate).getTime());
      }

      if (endDate) {
        query += ' AND m.timestamp <= ?';
        params.push(new Date(endDate).getTime());
      }

      if (contactIds) {
        const ids = contactIds.split(',').map(id => parseInt(id));
        query += ` AND m.contact_id IN (${ids.map(() => '?').join(',')})`;
        params.push(...ids);
      }

      query += ' ORDER BY m.timestamp ASC';

      const [messages] = await db.query(query, params);

      // Exporter selon le format
      switch (format) {
        case 'json':
          exportJSON(res, messages);
          break;
        case 'csv':
          exportCSV(res, messages);
          break;
        case 'txt':
          exportTXT(res, messages);
          break;
        default:
          res.status(400).json({ error: 'Format non supporté' });
      }
    } catch (error) {
      console.error('Erreur export:', error);
      res.status(500).json({ error: 'Erreur export' });
    }
  });

  // EXPORT JSON
  function exportJSON(res, messages) {
    const data = {
      export_date: new Date().toISOString(),
      total_messages: messages.length,
      messages
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="whatsapp_export_${Date.now()}.json"`);
    res.send(JSON.stringify(data, null, 2));
  }

  // EXPORT CSV
  function exportCSV(res, messages) {
    res.setHeader('Content-Type', 'text/csv; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="whatsapp_export_${Date.now()}.csv"`);

    // BOM UTF-8
    res.write('\uFEFF');

    // En-têtes
    res.write('Date,Contact,Téléphone,Direction,Message,Statut\n');

    // Données
    messages.forEach(msg => {
      const date = new Date(msg.timestamp).toLocaleString();
      const direction = msg.direction === 'outgoing' ? 'Envoyé' : 'Reçu';
      const content = msg.content.replace(/"/g, '""'); // Échapper les guillemets
      res.write(`"${date}","${msg.contact_name}","${msg.contact_phone}","${direction}","${content}","${msg.status}"\n`);
    });

    res.end();
  }

  // EXPORT TXT
  function exportTXT(res, messages) {
    res.setHeader('Content-Type', 'text/plain; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="whatsapp_export_${Date.now()}.txt"`);

    res.write('=== Export WhatsApp ===\n');
    res.write(`Date: ${new Date().toLocaleString()}\n`);
    res.write(`Total messages: ${messages.length}\n\n`);

    // Grouper par contact
    const messagesByContact = {};
    messages.forEach(msg => {
      if (!messagesByContact[msg.contact_name]) {
        messagesByContact[msg.contact_name] = [];
      }
      messagesByContact[msg.contact_name].push(msg);
    });

    // Afficher par conversation
    Object.entries(messagesByContact).forEach(([contactName, msgs]) => {
      res.write(`\n=== Conversation avec ${contactName} ===\n\n`);

      msgs.forEach(msg => {
        const date = new Date(msg.timestamp).toLocaleString();
        const sender = msg.direction === 'outgoing' ? 'Vous' : contactName;
        res.write(`[${date}] ${sender}: ${msg.content}\n`);
      });
    });

    res.end();
  }

  return router;
};