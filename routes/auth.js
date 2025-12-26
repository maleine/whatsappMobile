// ============================================
// routes/auth.js - Authentification
// ============================================
const express = require('express');
const router = express.Router();

module.exports = (db) => {
  // INSCRIPTION
  router.post('/register', async (req, res) => {
    const { username, email, password, phone } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Données incomplètes' });
    }

    try {
      // Vérifier si username existe
      const [existingUser] = await db.query(
        'SELECT id FROM users WHERE username = ?',
        [username]
      );

      if (existingUser.length > 0) {
        return res.status(400).json({ error: 'Ce nom d\'utilisateur existe déjà' });
      }

      // Vérifier si email existe
      const [existingEmail] = await db.query(
        'SELECT id FROM users WHERE email = ?',
        [email]
      );

      if (existingEmail.length > 0) {
        return res.status(400).json({ error: 'Cet email existe déjà' });
      }

      // Créer l'utilisateur (mot de passe en clair)
      const [result] = await db.query(
        'INSERT INTO users (username, email, password, phone, is_active) VALUES (?, ?, ?, ?, 1)',
        [username, email, password, phone || null]
      );

      res.status(201).json({
        success: true,
        message: 'Utilisateur créé avec succès',
        user: {
          id: result.insertId,
          username,
          email
        }
      });
    } catch (error) {
      console.error('Erreur inscription:', error);
      res.status(500).json({ error: 'Erreur lors de la création' });
    }
  });

  // CONNEXION
  router.post('/login', async (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Données incomplètes' });
    }

    try {
      const [users] = await db.query(
        'SELECT * FROM users WHERE username = ? AND password = ? AND is_active = 1',
        [username, password]
      );

      if (users.length === 0) {
        return res.status(401).json({ error: 'Identifiants incorrects' });
      }

      const user = users[0];

      // Mettre à jour last_login
      await db.query(
        'UPDATE users SET last_login = NOW() WHERE id = ?',
        [user.id]
      );

      // Créer la session
      req.session.user_id = user.id;
      req.session.username = user.username;

      res.json({
        success: true,
        message: 'Connexion réussie',
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          phone: user.phone
        }
      });
    } catch (error) {
      console.error('Erreur connexion:', error);
      res.status(500).json({ error: 'Erreur serveur' });
    }
  });

  // DÉCONNEXION
  router.post('/logout', (req, res) => {
    req.session.destroy((err) => {
      if (err) {
        return res.status(500).json({ error: 'Erreur déconnexion' });
      }
      res.json({ success: true, message: 'Déconnexion réussie' });
    });
  });

  // PROFIL
  router.get('/profile', async (req, res) => {
    if (!req.session.user_id) {
      return res.status(401).json({ error: 'Non authentifié' });
    }

    try {
      const [users] = await db.query(
        'SELECT id, username, email, phone, profile_pic, created_at, last_login FROM users WHERE id = ? AND is_active = 1',
        [req.session.user_id]
      );

      if (users.length === 0) {
        return res.status(404).json({ error: 'Utilisateur non trouvé' });
      }

      res.json({ success: true, user: users[0] });
    } catch (error) {
      console.error('Erreur profil:', error);
      res.status(500).json({ error: 'Erreur serveur' });
    }
  });

  // MISE À JOUR PROFIL
  router.put('/profile', async (req, res) => {
    if (!req.session.user_id) {
      return res.status(401).json({ error: 'Non authentifié' });
    }

    const { username, email, phone, password, profile_pic } = req.body;

    try {
      let query = 'UPDATE users SET username = ?, email = ?, phone = ?';
      const params = [username, email, phone];

      if (password) {
        query += ', password = ?';
        params.push(password);
      }

      if (profile_pic) {
        query += ', profile_pic = ?';
        params.push(profile_pic);
      }

      query += ' WHERE id = ?';
      params.push(req.session.user_id);

      await db.query(query, params);

      res.json({ success: true, message: 'Profil mis à jour' });
    } catch (error) {
      console.error('Erreur mise à jour:', error);
      res.status(500).json({ error: 'Erreur mise à jour' });
    }
  });

  return router;
};

