// ============================================
// scripts/init-database-complete.js - Script DB complet
// ============================================
const mysql = require('mysql2/promise');
require('dotenv').config();

async function initCompleteDatabase() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || ''
  });

  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS ${process.env.DB_NAME || 'whatsapp_mobile'}`);
    await connection.query(`USE ${process.env.DB_NAME || 'whatsapp_mobile'}`);

    // Users (mot de passe en clair)
    await connection.query(`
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

    // Contacts
    await connection.query(`
      CREATE TABLE IF NOT EXISTS contacts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        whatsapp_id VARCHAR(255) UNIQUE,
        name VARCHAR(255),
        phone VARCHAR(50),
        profile_pic TEXT,
        is_blocked BOOLEAN DEFAULT FALSE,
        last_seen BIGINT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        synced BOOLEAN DEFAULT TRUE,
        INDEX idx_phone (phone),
        INDEX idx_name (name)
      )
    `);

    // Messages
    await connection.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        message_id VARCHAR(255) UNIQUE,
        contact_id INT,
        group_id INT NULL,
        direction ENUM('incoming', 'outgoing'),
        content TEXT,
        media_url TEXT,
        media_type VARCHAR(50),
        timestamp BIGINT,
        is_read BOOLEAN DEFAULT FALSE,
        status ENUM('pending', 'sent', 'delivered', 'read', 'failed') DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        synced BOOLEAN DEFAULT TRUE,
        FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
        INDEX idx_contact_timestamp (contact_id, timestamp),
        INDEX idx_timestamp (timestamp)
      )
    `);

    // Chats
    await connection.query(`
      CREATE TABLE IF NOT EXISTS chats (
        id INT AUTO_INCREMENT PRIMARY KEY,
        contact_id INT UNIQUE,
        unread_count INT DEFAULT 0,
        last_message_id INT,
        last_message_time BIGINT,
        is_pinned BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
      )
    `);

    // Groups
    await connection.query(`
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
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // Group Participants
    await connection.query(`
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

    // Push Subscriptions
    await connection.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        endpoint TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Notification History
    await connection.query(`
      CREATE TABLE IF NOT EXISTS notification_history (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        title VARCHAR(255),
        body TEXT,
        data JSON,
        is_read BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Statistics
    await connection.query(`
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

    // Sync Queue
    await connection.query(`
      CREATE TABLE IF NOT EXISTS sync_queue (
        id INT AUTO_INCREMENT PRIMARY KEY,
        table_name VARCHAR(50),
        record_id INT,
        action ENUM('create', 'update', 'delete'),
        data JSON,
        synced BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log('\n✅ Base de données complète initialisée!');
    console.log('📊 Tables créées:');
    console.log('   - users');
    console.log('   - contacts');
    console.log('   - messages');
    console.log('   - chats');
    console.log('   - groups');
    console.log('   - group_participants');
    console.log('   - push_subscriptions');
    console.log('   - notification_history');
    console.log('   - statistics');
    console.log('   - sync_queue');
    console.log('\n🚀 Vous pouvez maintenant lancer: npm start');

  } catch (error) {
    console.error('❌ Erreur:', error.message);
  } finally {
    await connection.end();
  }
}

initCompleteDatabase();