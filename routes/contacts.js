// ============================================
// routes/contacts.js - Gestion des contacts
// ============================================
const express = require('express');
const router = express.Router();

// Middleware d'authentification
const authMiddleware = (req, res, next) => {
  if (!req.session.user_id) {
    return res.status(401).json({ error: 'Non authentifié' });
  }
  next();
};

module.exports = (db) => {
  router.use(authMiddleware);

  // RÉCUPÉRER TOUS LES CONTACTS
  router.get('/', async (req, res) => {
    const { search = '', limit = 100, offset = 0 } = req.query;

    try {
      let query = 'SELECT * FROM contacts';
      const params = [];

      if (search) {
        query += ' WHERE name LIKE ? OR phone LIKE ?';
        params.push(`%${search}%`, `%${search}%`);
      }

      query += ' ORDER BY name ASC LIMIT ? OFFSET ?';
      params.push(parseInt(limit), parseInt(offset));

      const [contacts] = await db.query(query, params);

      // Compter le total
      let countQuery = 'SELECT COUNT(*) as total FROM contacts';
      const countParams = [];

      if (search) {
        countQuery += ' WHERE name LIKE ? OR phone LIKE ?';
        countParams.push(`%${search}%`, `%${search}%`);
      }

      const [countResult] = await db.query(countQuery, countParams);

      res.json({
        success: true,
        contacts,
        total: countResult[0].total,
        limit: parseInt(limit),
        offset: parseInt(offset)
      });
    } catch (error) {
      console.error('Erreur récupération contacts:', error);
      res.status(500).json({ error: 'Erreur serveur' });
    }
  });

  // RÉCUPÉRER UN CONTACT
  router.get('/:id', async (req, res) => {
    try {
      const [contacts] = await db.query(
        'SELECT * FROM contacts WHERE id = ?',
        [req.params.id]
      );

      if (contacts.length === 0) {
        return res.status(404).json({ error: 'Contact non trouvé' });
      }

      res.json({ success: true, contact: contacts[0] });
    } catch (error) {
      console.error('Erreur récupération contact:', error);
      res.status(500).json({ error: 'Erreur serveur' });
    }
  });

  // CRÉER UN CONTACT
  router.post('/', async (req, res) => {
    const { whatsapp_id, name, phone, profile_pic, last_seen } = req.body;

    if (!name || !phone) {
      return res.status(400).json({ error: 'Données incomplètes' });
    }

    try {
      const [result] = await db.query(
        `INSERT INTO contacts (whatsapp_id, name, phone, profile_pic, last_seen)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           profile_pic = VALUES(profile_pic),
           last_seen = VALUES(last_seen)`,
        [whatsapp_id || null, name, phone, profile_pic || null, last_seen || Date.now()]
      );

      res.status(201).json({ success: true, message: 'Contact créé', id: result.insertId });
    } catch (error) {
      console.error('Erreur création contact:', error);
      res.status(500).json({ error: 'Erreur création' });
    }
  });

  // METTRE À JOUR UN CONTACT
  router.put('/:id', async (req, res) => {
    const { name, phone, profile_pic, is_blocked } = req.body;

    try {
      await db.query(
        'UPDATE contacts SET name = ?, phone = ?, profile_pic = ?, is_blocked = ? WHERE id = ?',
        [name, phone, profile_pic, is_blocked || 0, req.params.id]
      );

      res.json({ success: true, message: 'Contact mis à jour' });
    } catch (error) {
      console.error('Erreur mise à jour contact:', error);
      res.status(500).json({ error: 'Erreur mise à jour' });
    }
  });

  // SUPPRIMER UN CONTACT
  router.delete('/:id', async (req, res) => {
    try {
      await db.query('DELETE FROM contacts WHERE id = ?', [req.params.id]);
      res.json({ success: true, message: 'Contact supprimé' });
    } catch (error) {
      console.error('Erreur suppression contact:', error);
      res.status(500).json({ error: 'Erreur suppression' });
    }
  });

  return router;
};
