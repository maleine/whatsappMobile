// ============================================
// auth-middleware.js - Gestion authentification
// ============================================
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);

class AuthManager {
  constructor(pool) {
    this.pool = pool;
  }

  // Middleware de protection des routes
  requireAuth(req, res, next) {
    if (req.session && req.session.userId) {
      return next();
    }
    res.redirect('/login');
  }

  // Créer un utilisateur
  async createUser(username, email, password, phone) {
    try {
      const [result] = await this.pool.query(
        'INSERT INTO users (username, email, password, phone) VALUES (?, ?, ?, ?)',
        [username, email, password, phone] // Mot de passe en clair
      );
      return { success: true, userId: result.insertId };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Connexion utilisateur
  async login(username, password) {
    try {
      const [users] = await this.pool.query(
        'SELECT * FROM users WHERE username = ? AND password = ? AND is_active = TRUE',
        [username, password] // Comparaison directe
      );

      if (users.length === 0) {
        return { success: false, error: 'Identifiants incorrects' };
      }

      const user = users[0];

      // Mettre à jour last_login
      await this.pool.query(
        'UPDATE users SET last_login = NOW() WHERE id = ?',
        [user.id]
      );

      return { 
        success: true, 
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          phone: user.phone
        }
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Récupérer un utilisateur
  async getUser(userId) {
    const [users] = await this.pool.query(
      'SELECT id, username, email, phone, created_at, last_login FROM users WHERE id = ?',
      [userId]
    );
    return users[0] || null;
  }

  // Mettre à jour le profil
  async updateProfile(userId, updates) {
    const allowedFields = ['username', 'email', 'phone', 'password'];
    const fields = [];
    const values = [];

    for (const [key, value] of Object.entries(updates)) {
      if (allowedFields.includes(key) && value) {
        fields.push(`${key} = ?`);
        values.push(value);
      }
    }

    if (fields.length === 0) return { success: false, error: 'Aucun champ à mettre à jour' };

    values.push(userId);

    await this.pool.query(
      `UPDATE users SET ${fields.join(', ')} WHERE id = ?`,
      values
    );

    return { success: true };
  }

  // Changer le mot de passe
  async changePassword(userId, oldPassword, newPassword) {
    const [users] = await this.pool.query(
      'SELECT password FROM users WHERE id = ?',
      [userId]
    );

    if (users.length === 0 || users[0].password !== oldPassword) {
      return { success: false, error: 'Ancien mot de passe incorrect' };
    }

    await this.pool.query(
      'UPDATE users SET password = ? WHERE id = ?',
      [newPassword, userId]
    );

    return { success: true };
  }
}


