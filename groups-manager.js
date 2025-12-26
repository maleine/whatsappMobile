
// ============================================
// groups-manager.js - Gestion des groupes
// ============================================
class GroupsManager {
  constructor(pool, whatsappClient) {
    this.pool = pool;
    this.client = whatsappClient;
  }

  // Synchroniser les groupes depuis WhatsApp
  async syncGroups() {
    try {
      const chats = await this.client.getChats();
      const groups = chats.filter(chat => chat.isGroup);

      for (const group of groups) {
        const groupData = {
          whatsapp_id: group.id._serialized,
          name: group.name,
          description: await group.getDescription() || '',
          profile_pic: await group.getProfilePicUrl().catch(() => null),
          participants_count: group.participants.length,
          created_at: group.groupMetadata?.creation || Date.now(),
          owner: group.groupMetadata?.owner._serialized
        };

        // Insérer ou mettre à jour le groupe
        const [result] = await this.pool.query(`
          INSERT INTO groups (whatsapp_id, name, description, profile_pic, participants_count, owner)
          VALUES (?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            name = VALUES(name),
            description = VALUES(description),
            profile_pic = VALUES(profile_pic),
            participants_count = VALUES(participants_count)
        `, [
          groupData.whatsapp_id,
          groupData.name,
          groupData.description,
          groupData.profile_pic,
          groupData.participants_count,
          groupData.owner
        ]);

        const groupId = result.insertId || (await this.getGroupIdByWhatsAppId(groupData.whatsapp_id));

        // Synchroniser les participants
        await this.syncGroupParticipants(groupId, group.participants);
      }

      console.log(`✅ ${groups.length} groupes synchronisés`);
      return { success: true, count: groups.length };
    } catch (error) {
      console.error('❌ Erreur sync groupes:', error);
      return { success: false, error: error.message };
    }
  }

  // Synchroniser les participants d'un groupe
  async syncGroupParticipants(groupId, participants) {
    // Supprimer les anciens participants
    await this.pool.query('DELETE FROM group_participants WHERE group_id = ?', [groupId]);

    // Ajouter les nouveaux
    for (const participant of participants) {
      // Trouver ou créer le contact
      let contactId = await this.getContactIdByWhatsAppId(participant.id._serialized);

      if (!contactId) {
        const [result] = await this.pool.query(
          'INSERT INTO contacts (whatsapp_id, phone) VALUES (?, ?)',
          [participant.id._serialized, participant.id.user]
        );
        contactId = result.insertId;
      }

      // Ajouter au groupe
      await this.pool.query(`
        INSERT INTO group_participants (group_id, contact_id, is_admin)
        VALUES (?, ?, ?)
      `, [groupId, contactId, participant.isAdmin]);
    }
  }

  // Récupérer tous les groupes
  async getAllGroups(userId) {
    const [groups] = await this.pool.query(`
      SELECT 
        g.*,
        COUNT(gp.id) as participants_count,
        (SELECT content FROM messages m 
         WHERE m.group_id = g.id 
         ORDER BY m.timestamp DESC LIMIT 1) as last_message,
        (SELECT timestamp FROM messages m 
         WHERE m.group_id = g.id 
         ORDER BY m.timestamp DESC LIMIT 1) as last_message_time
      FROM groups g
      LEFT JOIN group_participants gp ON g.id = gp.group_id
      GROUP BY g.id
      ORDER BY last_message_time DESC
    `);

    return groups;
  }

  // Récupérer les messages d'un groupe
  async getGroupMessages(groupId, limit = 50, offset = 0) {
    const [messages] = await this.pool.query(`
      SELECT 
        m.*,
        c.name as sender_name,
        c.phone as sender_phone,
        c.profile_pic as sender_pic
      FROM messages m
      JOIN contacts c ON m.contact_id = c.id
      WHERE m.group_id = ?
      ORDER BY m.timestamp DESC
      LIMIT ? OFFSET ?
    `, [groupId, limit, offset]);

    return messages.reverse();
  }

  // Envoyer un message dans un groupe
  async sendGroupMessage(groupWhatsAppId, message) {
    try {
      const sent = await this.client.sendMessage(groupWhatsAppId, message);

      // Sauvegarder dans la DB
      const groupId = await this.getGroupIdByWhatsAppId(groupWhatsAppId);

      await this.pool.query(`
        INSERT INTO messages (
          message_id, group_id, direction, content, timestamp, status
        ) VALUES (?, ?, 'outgoing', ?, ?, 'sent')
      `, [sent.id._serialized, groupId, message, sent.timestamp]);

      return { success: true, messageId: sent.id._serialized };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Créer un nouveau groupe
  async createGroup(name, participantNumbers) {
    try {
      const group = await this.client.createGroup(name, participantNumbers);
      
      // Synchroniser le nouveau groupe
      await this.syncGroups();

      return { success: true, groupId: group.gid._serialized };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Ajouter des participants
  async addParticipants(groupWhatsAppId, participantNumbers) {
    try {
      const chat = await this.client.getChatById(groupWhatsAppId);
      await chat.addParticipants(participantNumbers);

      // Re-synchroniser
      await this.syncGroups();

      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Retirer des participants
  async removeParticipants(groupWhatsAppId, participantNumbers) {
    try {
      const chat = await this.client.getChatById(groupWhatsAppId);
      await chat.removeParticipants(participantNumbers);

      // Re-synchroniser
      await this.syncGroups();

      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Quitter un groupe
  async leaveGroup(groupWhatsAppId) {
    try {
      const chat = await this.client.getChatById(groupWhatsAppId);
      await chat.leave();

      // Marquer comme inactif dans la DB
      await this.pool.query(
        'UPDATE groups SET is_active = FALSE WHERE whatsapp_id = ?',
        [groupWhatsAppId]
      );

      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Fonctions utilitaires
  async getGroupIdByWhatsAppId(whatsappId) {
    const [rows] = await this.pool.query(
      'SELECT id FROM groups WHERE whatsapp_id = ?',
      [whatsappId]
    );
    return rows[0]?.id || null;
  }

  async getContactIdByWhatsAppId(whatsappId) {
    const [rows] = await this.pool.query(
      'SELECT id FROM contacts WHERE whatsapp_id = ?',
      [whatsappId]
    );
    return rows[0]?.id || null;
  }
}

// ============================================
// Mise à jour du server.js principal
// ============================================

// Ajouter dans server.js après les imports
const AuthManager = require('./auth-middleware');
const PushNotificationManager = require('./push-notifications');
const GroupsManager = require('./groups-manager');

let authManager;
let pushManager;
let groupsManager;

// Dans initDatabase(), ajouter les nouvelles tables
async function initDatabaseTables() {
  // Table utilisateurs (mot de passe en clair)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      username VARCHAR(100) UNIQUE NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      password VARCHAR(255) NOT NULL,
      phone VARCHAR(50),
      profile_pic TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      last_login TIMESTAMP NULL,
      is_active BOOLEAN DEFAULT TRUE,
      INDEX idx_username (username),
      INDEX idx_email (email)
    )
  `);

  // Table subscriptions push
  await pool.query(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE KEY unique_endpoint (endpoint(255))
    )
  `);

  // Table historique notifications
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notification_history (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      title VARCHAR(255),
      body TEXT,
      data JSON,
      is_read BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_user_created (user_id, created_at)
    )
  `);

  // Table groupes
  await pool.query(`
    CREATE TABLE IF NOT EXISTS groups (
      id INT AUTO_INCREMENT PRIMARY KEY,
      whatsapp_id VARCHAR(255) UNIQUE NOT NULL,
      name VARCHAR(255),
      description TEXT,
      profile_pic TEXT,
      participants_count INT DEFAULT 0,
      owner VARCHAR(255),
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_name (name)
    )
  `);

  // Table participants groupes
  await pool.query(`
    CREATE TABLE IF NOT EXISTS group_participants (
      id INT AUTO_INCREMENT PRIMARY KEY,
      group_id INT NOT NULL,
      contact_id INT NOT NULL,
      is_admin BOOLEAN DEFAULT FALSE,
      joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
      UNIQUE KEY unique_participant (group_id, contact_id)
    )
  `);

  // Modifier la table messages pour supporter les groupes
  await pool.query(`
    ALTER TABLE messages 
    ADD COLUMN IF NOT EXISTS group_id INT NULL,
    ADD FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
  `);

  // Table statistiques
  await pool.query(`
    CREATE TABLE IF NOT EXISTS statistics (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      stat_date DATE NOT NULL,
      messages_sent INT DEFAULT 0,
      messages_received INT DEFAULT 0,
      groups_active INT DEFAULT 0,
      contacts_active INT DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE KEY unique_user_date (user_id, stat_date)
    )
  `);

  console.log('✅ Toutes les tables créées');
}

// Initialiser les managers
authManager = new AuthManager(pool);
pushManager = new PushNotificationManager(pool);
groupsManager = new GroupsManager(pool, whatsappClient);

module.exports = {
  AuthManager,
  PushNotificationManager,
  GroupsManager
};