// ============================================
// SERVER-COMPLETE.JS - Serveur Express Complet
// ============================================
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const path = require('path');
const mysql = require('mysql2/promise');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const cors = require('cors');

require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Configuration MySQL
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'whatsapp_mobile'
};

let pool;
let whatsappClient;
let currentQR = null;
let isReady = false;

// Session Store MySQL
const sessionStore = new MySQLStore(dbConfig);

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use(session({
  secret: process.env.SESSION_SECRET || 'whatsapp-mobile-secret-key',
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: { 
    secure: false,
    maxAge: 1000 * 60 * 60 * 24 * 7 // 7 jours
  }
}));

// Configuration EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ============================================
// MIDDLEWARE D'AUTHENTIFICATION
// ============================================
function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    next();
  } else {
    res.redirect('/login');
  }
}

// ============================================
// INITIALISATION BASE DE DONNÉES
// ============================================
async function initDatabase() {
  try {
    pool = mysql.createPool(dbConfig);
    
    // Table utilisateurs
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(255) UNIQUE NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        phone VARCHAR(50),
        profile_pic TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // Table contacts
    await pool.query(`
      CREATE TABLE IF NOT EXISTS contacts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        whatsapp_id VARCHAR(255),
        name VARCHAR(255),
        phone VARCHAR(50),
        profile_pic TEXT,
        is_blocked BOOLEAN DEFAULT FALSE,
        last_seen BIGINT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        synced BOOLEAN DEFAULT TRUE,
        UNIQUE KEY unique_contact (user_id, whatsapp_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Table messages
    await pool.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        message_id VARCHAR(255),
        contact_id INT,
        group_id INT,
        direction ENUM('incoming', 'outgoing'),
        content TEXT,
        media_url TEXT,
        media_type VARCHAR(50),
        timestamp BIGINT,
        is_read BOOLEAN DEFAULT FALSE,
        status ENUM('pending', 'sent', 'delivered', 'read', 'failed') DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        synced BOOLEAN DEFAULT TRUE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
      )
    `);

    // Table chats
    await pool.query(`
      CREATE TABLE IF NOT EXISTS chats (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        contact_id INT,
        unread_count INT DEFAULT 0,
        last_message_id INT,
        last_message_time BIGINT,
        is_pinned BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY unique_chat (user_id, contact_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
      )
    `);

    // Table groupes
    await pool.query(`
      CREATE TABLE IF NOT EXISTS groups (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        whatsapp_id VARCHAR(255),
        name VARCHAR(255),
        description TEXT,
        profile_pic TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY unique_group (user_id, whatsapp_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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
        UNIQUE KEY unique_participant (group_id, contact_id),
        FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
        FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
      )
    `);

    // Table sync_queue
    await pool.query(`
      CREATE TABLE IF NOT EXISTS sync_queue (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        table_name VARCHAR(50),
        record_id INT,
        action ENUM('create', 'update', 'delete'),
        data JSON,
        synced BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    console.log('✅ Base de données initialisée');
  } catch (error) {
    console.error('❌ Erreur initialisation DB:', error);
  }
}

// ============================================
// INITIALISATION WHATSAPP CLIENT
// ============================================
async function initWhatsApp() {
  try {
    whatsappClient = new Client({
      authStrategy: new LocalAuth({
        clientId: 'whatsapp-mobile-app'
      }),
      puppeteer: {
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
      }
    });

    whatsappClient.on('qr', async (qr) => {
      console.log('📱 QR Code généré');
      currentQR = await qrcode.toDataURL(qr);
    });

    whatsappClient.on('authenticated', () => {
      console.log('✅ WhatsApp authentifié');
      currentQR = null;
    });

    whatsappClient.on('ready', async () => {
      console.log('✅ WhatsApp Client prêt');
      isReady = true;
    });

    whatsappClient.on('message', async (message) => {
      await handleIncomingMessage(message);
    });

    whatsappClient.on('message_ack', async (message, ack) => {
      await updateMessageStatus(message.id._serialized, ack);
    });

    await whatsappClient.initialize();
  } catch (error) {
    console.error('❌ Erreur WhatsApp:', error);
  }
}
// ============================================
// CORRECTIONS POUR server-complete.js
// ============================================

// 🔧 CORRECTION 1 : handleIncomingMessage (ligne ~240)
// Remplacez la fonction existante par celle-ci :

async function handleIncomingMessage(message) {
  try {
    // ✅ Utiliser les données du message directement au lieu de getContact()
    const chatId = message.from;
    const chat = await message.getChat();
    
    // Extraire les informations sans appeler getContact()
    const contactName = message._data.notifyName || 
                       chat.name || 
                       message.from.replace('@c.us', '');
    
    const contactNumber = message.from.replace('@c.us', '');
    
    console.log(`📨 Message reçu de: ${contactName} (${contactNumber})`);

    // Vérifier si le contact existe dans la base
    let [contacts] = await pool.query(
      'SELECT id FROM contacts WHERE whatsapp_id = ? AND user_id = 1',
      [chatId]
    );

    let contactId;
    
    // Si le contact n'existe pas, le créer
    if (contacts.length === 0) {
      console.log(`➕ Création nouveau contact: ${contactName}`);
      
      const [result] = await pool.query(`
        INSERT INTO contacts (user_id, whatsapp_id, name, phone, last_seen)
        VALUES (1, ?, ?, ?, ?)
      `, [chatId, contactName, contactNumber, Date.now()]);
      
      contactId = result.insertId;
    } else {
      contactId = contacts[0].id;
    }

    // Gérer les médias
    let mediaUrl = null;
    let mediaType = null;
    
    if (message.hasMedia) {
      try {
        const media = await message.downloadMedia();
        mediaUrl = `/media/${message.id._serialized}`;
        mediaType = media.mimetype;
        console.log(`📎 Média téléchargé: ${mediaType}`);
      } catch (err) {
        console.error('❌ Erreur téléchargement média:', err.message);
      }
    }

    // Sauvegarder le message
    await pool.query(`
      INSERT INTO messages (
        user_id, message_id, contact_id, direction, content, 
        media_url, media_type, timestamp, status
      ) VALUES (1, ?, ?, 'incoming', ?, ?, ?, ?, 'delivered')
    `, [
      message.id._serialized,
      contactId,
      message.body || '',
      mediaUrl,
      mediaType,
      message.timestamp
    ]);

    // Mettre à jour le chat
    await pool.query(`
      INSERT INTO chats (user_id, contact_id, unread_count, last_message_time)
      VALUES (1, ?, 1, ?)
      ON DUPLICATE KEY UPDATE
        unread_count = unread_count + 1,
        last_message_time = VALUES(last_message_time)
    `, [contactId, message.timestamp]);

    console.log('✅ Message sauvegardé');
  } catch (error) {
    console.error('❌ Erreur traitement message:', error.message);
  }
}

// 🔧 CORRECTION 2 : Route /api/sync/contacts (ligne ~555)
// Remplacez la route existante par celle-ci :

app.post('/api/sync/contacts', requireAuth, async (req, res) => {
  try {
    if (!isReady) {
      return res.status(503).json({ 
        error: 'WhatsApp non connecté',
        message: 'Veuillez d\'abord vous connecter à WhatsApp'
      });
    }

    console.log('🔄 Début synchronisation contacts...');
    
    const chats = await whatsappClient.getChats();
    let syncedCount = 0;
    let errors = [];
    
    for (const chat of chats) {
      try {
        // Ignorer les groupes
        if (chat.isGroup) continue;
        
        // Récupérer les infos du chat sans utiliser getContact()
        const chatId = chat.id._serialized;
        const chatName = chat.name || chat.id.user;
        const chatNumber = chat.id.user;
        
        console.log(`  📱 Syncing: ${chatName} (${chatNumber})`);
        
        // Essayer d'obtenir la photo de profil (peut échouer)
        let profilePic = null;
        try {
          profilePic = await chat.getProfilePicUrl();
        } catch (err) {
          // Ignorer silencieusement les erreurs de photo de profil
        }
        
        // Insérer ou mettre à jour le contact
        await pool.query(`
          INSERT INTO contacts (user_id, whatsapp_id, name, phone, profile_pic, last_seen)
          VALUES (?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            name = VALUES(name),
            profile_pic = VALUES(profile_pic),
            last_seen = VALUES(last_seen)
        `, [
          req.session.userId,
          chatId,
          chatName,
          chatNumber,
          profilePic,
          chat.timestamp || Date.now()
        ]);

        // Récupérer l'ID du contact
        const [contacts] = await pool.query(
          'SELECT id FROM contacts WHERE whatsapp_id = ? AND user_id = ?',
          [chatId, req.session.userId]
        );

        if (contacts.length > 0) {
          // Créer ou mettre à jour le chat
          await pool.query(`
            INSERT INTO chats (user_id, contact_id, unread_count, last_message_time)
            VALUES (?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              unread_count = VALUES(unread_count),
              last_message_time = VALUES(last_message_time)
          `, [
            req.session.userId, 
            contacts[0].id, 
            chat.unreadCount || 0, 
            chat.timestamp || Date.now()
          ]);
        }

        syncedCount++;
        
      } catch (error) {
        console.error(`  ❌ Erreur sync ${chat.name}:`, error.message);
        errors.push({
          chat: chat.name || chat.id.user,
          error: error.message
        });
      }
    }

    console.log(`✅ Synchronisation terminée: ${syncedCount} contacts`);
    
    res.json({ 
      success: true, 
      syncedCount,
      totalChats: chats.length,
      errors: errors.length > 0 ? errors : undefined
    });
    
  } catch (error) {
    console.error('❌ Erreur synchronisation:', error);
    res.status(500).json({ 
      error: 'Erreur synchronisation',
      message: error.message 
    });
  }
});

// 🔧 CORRECTION 3 : Route /api/sync/groups (ligne ~620)
// Même correction pour les groupes :

app.post('/api/sync/groups', requireAuth, async (req, res) => {
  try {
    if (!isReady) {
      return res.status(503).json({ 
        error: 'WhatsApp non connecté' 
      });
    }

    console.log('🔄 Début synchronisation groupes...');
    
    const chats = await whatsappClient.getChats();
    let syncedCount = 0;
    
    for (const chat of chats) {
      try {
        // Ne traiter que les groupes
        if (!chat.isGroup) continue;
        
        console.log(`  👥 Syncing groupe: ${chat.name}`);
        
        let profilePic = null;
        try {
          profilePic = await chat.getProfilePicUrl();
        } catch (err) {
          // Ignorer
        }
        
        await pool.query(`
          INSERT INTO groups (user_id, whatsapp_id, name, description, profile_pic)
          VALUES (?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            name = VALUES(name),
            description = VALUES(description),
            profile_pic = VALUES(profile_pic)
        `, [
          req.session.userId,
          chat.id._serialized,
          chat.name,
          chat.description || '',
          profilePic
        ]);

        syncedCount++;
        
      } catch (error) {
        console.error(`  ❌ Erreur sync groupe ${chat.name}:`, error.message);
      }
    }

    console.log(`✅ ${syncedCount} groupes synchronisés`);
    
    res.json({ success: true, syncedCount });
    
  } catch (error) {
    console.error('❌ Erreur synchronisation groupes:', error);
    res.status(500).json({ 
      error: 'Erreur synchronisation',
      message: error.message 
    });
  }
});

// 🔧 CORRECTION 4 : Ajoutez cette route de test pour vérifier la connexion
app.get('/api/whatsapp/test', requireAuth, async (req, res) => {
  try {
    if (!whatsappClient) {
      return res.json({
        status: 'not_initialized',
        message: 'Client WhatsApp non initialisé'
      });
    }

    const state = await whatsappClient.getState();
    const info = whatsappClient.info;

    res.json({
      status: state,
      isReady,
      hasQR: !!currentQR,
      info: info ? {
        wid: info.wid?._serialized,
        platform: info.platform,
        pushname: info.pushname
      } : null
    });
  } catch (error) {
    res.json({
      status: 'error',
      message: error.message
    });
  }
});

// 🔧 CORRECTION 5 : Améliorer l'initialisation WhatsApp (ligne ~215)
async function initWhatsApp() {
  try {
    console.log('🔄 Initialisation WhatsApp Client...');
    
    whatsappClient = new Client({
      authStrategy: new LocalAuth({
        clientId: 'whatsapp-mobile-app'
      }),
      puppeteer: {
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--disable-gpu'
        ]
      }
    });

    whatsappClient.on('qr', async (qr) => {
      console.log('📱 QR Code généré');
      try {
        currentQR = await qrcode.toDataURL(qr);
        isReady = false;
      } catch (err) {
        console.error('❌ Erreur génération QR:', err);
      }
    });

    whatsappClient.on('authenticated', () => {
      console.log('✅ WhatsApp authentifié');
      currentQR = null;
    });

    whatsappClient.on('ready', async () => {
      console.log('✅ WhatsApp Client prêt');
      isReady = true;
      currentQR = null;
      
      const info = whatsappClient.info;
      console.log(`📞 Connecté en tant que: ${info.pushname} (${info.wid.user})`);
    });

    whatsappClient.on('message', async (message) => {
      await handleIncomingMessage(message);
    });

    whatsappClient.on('message_ack', async (message, ack) => {
      await updateMessageStatus(message.id._serialized, ack);
    });

    whatsappClient.on('disconnected', (reason) => {
      console.log('❌ WhatsApp déconnecté:', reason);
      isReady = false;
      currentQR = null;
    });

    whatsappClient.on('auth_failure', (msg) => {
      console.error('❌ Échec authentification:', msg);
      isReady = false;
    });

    await whatsappClient.initialize();
    console.log('✅ Initialisation WhatsApp lancée');
    
  } catch (error) {
    console.error('❌ Erreur initialisation WhatsApp:', error);
    isReady = false;
  }
}

// ============================================
// INSTRUCTIONS D'INSTALLATION
// ============================================

/*
📋 ÉTAPES POUR APPLIQUER LES CORRECTIONS :

1. Ouvrez votre fichier server-complete.js

2. Remplacez la fonction handleIncomingMessage (ligne ~240)

3. Remplacez la route POST /api/sync/contacts (ligne ~555)

4. Remplacez la route POST /api/sync/groups (ligne ~620)

5. Remplacez la fonction initWhatsApp (ligne ~215)

6. Ajoutez la nouvelle route GET /api/whatsapp/test

7. Redémarrez le serveur :
   Ctrl+C puis : node server-complete.js

8. Testez la connexion :
   - Allez sur http://localhost:3000/connect
   - Scannez le QR code
   - Cliquez sur "Synchroniser les contacts"

9. Vérifiez les logs dans la console pour voir :
   ✅ Messages de succès
   ❌ Erreurs éventuelles

10. Pour tester l'API :
    GET http://localhost:3000/api/whatsapp/test
    (doit retourner le statut de connexion)
*/
// ============================================
// CORRECTION : Synchroniser les messages historiques
// ============================================

// 🔧 SOLUTION 1 : Ajouter une route pour synchroniser les messages
// Ajoutez cette route dans server-complete.js après la route /api/sync/contacts

app.post('/api/sync/messages', requireAuth, async (req, res) => {
  try {
    if (!isReady) {
      return res.status(503).json({ 
        error: 'WhatsApp non connecté' 
      });
    }

    const { contactId, limit = 50 } = req.body;
    
    console.log('🔄 Début synchronisation messages...');

    // Si un contactId spécifique est fourni
    if (contactId) {
      const [contacts] = await pool.query(
        'SELECT whatsapp_id FROM contacts WHERE id = ? AND user_id = ?',
        [contactId, req.session.userId]
      );

      if (contacts.length === 0) {
        return res.status(404).json({ error: 'Contact non trouvé' });
      }

      const whatsappId = contacts[0].whatsapp_id;
      const chat = await whatsappClient.getChatById(whatsappId);
      const messages = await chat.fetchMessages({ limit: parseInt(limit) });

      let syncedCount = 0;

      for (const msg of messages) {
        try {
          // Vérifier si le message existe déjà
          const [existing] = await pool.query(
            'SELECT id FROM messages WHERE message_id = ?',
            [msg.id._serialized]
          );

          if (existing.length > 0) continue;

          // Déterminer la direction
          const direction = msg.fromMe ? 'outgoing' : 'incoming';

          // Gérer les médias
          let mediaUrl = null;
          let mediaType = null;

          if (msg.hasMedia) {
            try {
              const media = await msg.downloadMedia();
              mediaUrl = `/media/${msg.id._serialized}`;
              mediaType = media.mimetype;
            } catch (err) {
              console.error('Erreur téléchargement média:', err.message);
            }
          }

          // Insérer le message
          await pool.query(`
            INSERT INTO messages (
              user_id, message_id, contact_id, direction, 
              content, media_url, media_type, timestamp, 
              status, is_read
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `, [
            req.session.userId,
            msg.id._serialized,
            contactId,
            direction,
            msg.body || '',
            mediaUrl,
            mediaType,
            msg.timestamp,
            'delivered',
            msg.fromMe || false
          ]);

          syncedCount++;
        } catch (err) {
          console.error('Erreur sauvegarde message:', err.message);
        }
      }

      // Mettre à jour le chat avec le dernier message
      const [lastMsg] = await pool.query(
        'SELECT id FROM messages WHERE contact_id = ? ORDER BY timestamp DESC LIMIT 1',
        [contactId]
      );

      if (lastMsg.length > 0) {
        await pool.query(
          'UPDATE chats SET last_message_id = ? WHERE contact_id = ?',
          [lastMsg[0].id, contactId]
        );
      }

      console.log(`✅ ${syncedCount} messages synchronisés pour le contact`);

      return res.json({ 
        success: true, 
        syncedCount,
        contactId 
      });
    }

    // Sinon, synchroniser tous les chats
    const chats = await whatsappClient.getChats();
    let totalSynced = 0;
    let processedChats = 0;

    for (const chat of chats) {
      try {
        if (chat.isGroup) continue;

        // Trouver le contact correspondant
        const [contacts] = await pool.query(
          'SELECT id FROM contacts WHERE whatsapp_id = ? AND user_id = ?',
          [chat.id._serialized, req.session.userId]
        );

        if (contacts.length === 0) continue;

        const contactId = contacts[0].id;

        // Récupérer les derniers messages
        const messages = await chat.fetchMessages({ limit: 20 });

        for (const msg of messages) {
          try {
            const [existing] = await pool.query(
              'SELECT id FROM messages WHERE message_id = ?',
              [msg.id._serialized]
            );

            if (existing.length > 0) continue;

            const direction = msg.fromMe ? 'outgoing' : 'incoming';

            let mediaUrl = null;
            let mediaType = null;

            if (msg.hasMedia) {
              try {
                const media = await msg.downloadMedia();
                mediaUrl = `/media/${msg.id._serialized}`;
                mediaType = media.mimetype;
              } catch (err) {
                // Ignorer les erreurs de média
              }
            }

            await pool.query(`
              INSERT INTO messages (
                user_id, message_id, contact_id, direction, 
                content, media_url, media_type, timestamp, 
                status, is_read
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
              req.session.userId,
              msg.id._serialized,
              contactId,
              direction,
              msg.body || '',
              mediaUrl,
              mediaType,
              msg.timestamp,
              'delivered',
              msg.fromMe || false
            ]);

            totalSynced++;
          } catch (err) {
            // Ignorer les messages en doublon
          }
        }

        // Mettre à jour le dernier message du chat
        const [lastMsg] = await pool.query(
          'SELECT id FROM messages WHERE contact_id = ? ORDER BY timestamp DESC LIMIT 1',
          [contactId]
        );

        if (lastMsg.length > 0) {
          await pool.query(
            'UPDATE chats SET last_message_id = ? WHERE contact_id = ?',
            [lastMsg[0].id, contactId]
          );
        }

        processedChats++;
      } catch (err) {
        console.error(`Erreur chat ${chat.name}:`, err.message);
      }
    }

    console.log(`✅ ${totalSynced} messages synchronisés sur ${processedChats} chats`);

    res.json({ 
      success: true, 
      totalSynced,
      processedChats 
    });

  } catch (error) {
    console.error('❌ Erreur synchronisation messages:', error);
    res.status(500).json({ 
      error: 'Erreur synchronisation',
      message: error.message 
    });
  }
});

async function updateMessageStatus(messageId, ackStatus) {
  const statusMap = {
    1: 'sent',
    2: 'delivered',
    3: 'read'
  };

  await pool.query(
    'UPDATE messages SET status = ? WHERE message_id = ?',
    [statusMap[ackStatus] || 'pending', messageId]
  );
}

// ============================================
// ROUTES AUTHENTIFICATION
// ============================================

// Page de connexion
app.get('/login', (req, res) => {
  if (req.session.userId) {
    return res.redirect('/');
  }
  res.render('login', { error: null });
});

app.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;  // ✅ Changé de 'email' à 'username'
    
    console.log('👤 Tentative de connexion:', username);
    console.log('🔑 Mot de passe reçu:', password);
    
    const [users] = await pool.query(
      'SELECT * FROM users WHERE username = ? AND password = ?',  // ✅ Cherche par username
      [username, password]
    );

    console.log('👥 Utilisateurs trouvés:', users.length);
    if (users.length > 0) {
      console.log('✅ Utilisateur:', users[0].username);
    }

    if (users.length === 0) {
      return res.render('login', { error: 'Nom d\'utilisateur ou mot de passe incorrect' });
    }

    req.session.userId = users[0].id;
    req.session.username = users[0].username;
    res.redirect('/');
  } catch (error) {
    console.error('❌ Erreur login:', error);
    res.render('login', { error: 'Erreur serveur' });
  }
});

// Page d'inscription
app.get('/register', (req, res) => {
  if (req.session.userId) {
    return res.redirect('/');
  }
  res.render('register', { error: null });
});

// Traitement inscription
app.post('/register', async (req, res) => {
  try {
    const { username, email, password, phone } = req.body;
    
    await pool.query(
      'INSERT INTO users (username, email, password, phone) VALUES (?, ?, ?, ?)',
      [username, email, password, phone]
    );

    res.redirect('/login');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.render('register', { error: 'Email ou nom d\'utilisateur déjà utilisé' });
    }
    res.render('register', { error: 'Erreur serveur' });
  }
});

// Déconnexion
app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

// ============================================
// ROUTES WEB (EJS VIEWS) - PROTÉGÉES
// ============================================
// ============================================
// ROUTE PRINCIPALE CORRIGÉE - Page d'accueil
// ============================================

// Remplacez la route app.get('/', ...) dans server-complete.js par celle-ci :

app.get('/', requireAuth, async (req, res) => {
  try {
    // Requête SQL corrigée avec gestion des valeurs NULL
    const [chats] = await pool.query(`
      SELECT 
        c.id, 
        c.name, 
        c.phone, 
        c.profile_pic,
        COALESCE(ch.unread_count, 0) as unread_count, 
        COALESCE(ch.last_message_time, 0) as last_message_time, 
        COALESCE(ch.is_pinned, 0) as is_pinned,
        m.content as last_message,
        m.direction as last_message_direction
      FROM contacts c
      LEFT JOIN chats ch ON ch.contact_id = c.id AND ch.user_id = ?
      LEFT JOIN messages m ON ch.last_message_id = m.id
      WHERE c.user_id = ?
      ORDER BY ch.is_pinned DESC, ch.last_message_time DESC
    `, [req.session.userId, req.session.userId]);

    console.log(`📊 ${chats.length} chats trouvés pour l'utilisateur ${req.session.username}`);

    res.render('index', {
      chats,
      isReady,
      currentQR,
      username: req.session.username
    });
  } catch (error) {
    console.error('❌ Erreur page d\'accueil:', error);
    res.status(500).send(`
      <html>
        <body style="font-family: Arial; padding: 40px; text-align: center;">
          <h1>❌ Erreur serveur</h1>
          <p>${error.message}</p>
          <a href="/contacts" style="padding: 10px 20px; background: #25D366; color: white; text-decoration: none; border-radius: 5px; display: inline-block; margin-top: 20px;">
            Voir mes contacts
          </a>
          <br><br>
          <a href="/connect" style="padding: 10px 20px; background: #128C7E; color: white; text-decoration: none; border-radius: 5px; display: inline-block;">
            Connecter WhatsApp
          </a>
        </body>
      </html>
    `);
  }
});
// Page de connexion WhatsApp
app.get('/connect', requireAuth, (req, res) => {
  res.render('connect', {
    qrCode: currentQR,
    isReady,
    username: req.session.username
  });
});

// Page de conversation
app.get('/chat/:contactId', requireAuth, async (req, res) => {
  try {
    const { contactId } = req.params;

    const [contacts] = await pool.query(
      'SELECT * FROM contacts WHERE id = ? AND user_id = ?',
      [contactId, req.session.userId]
    );

    if (contacts.length === 0) {
      return res.redirect('/');
    }

    const [messages] = await pool.query(`
      SELECT * FROM messages 
      WHERE contact_id = ? AND user_id = ?
      ORDER BY timestamp ASC
    `, [contactId, req.session.userId]);

    await pool.query(`
      UPDATE messages SET is_read = TRUE 
      WHERE contact_id = ? AND direction = 'incoming' AND user_id = ?
    `, [contactId, req.session.userId]);

    await pool.query(
      'UPDATE chats SET unread_count = 0 WHERE contact_id = ? AND user_id = ?',
      [contactId, req.session.userId]
    );

    res.render('chat', {
      contact: contacts[0],
      messages,
      username: req.session.username
    });
  } catch (error) {
    res.status(500).send('Erreur serveur');
  }
});

// Page des contacts
app.get('/contacts', requireAuth, async (req, res) => {
  try {
    const [contacts] = await pool.query(`
      SELECT * FROM contacts 
      WHERE user_id = ?
      ORDER BY name ASC
    `, [req.session.userId]);

    res.render('contacts', { 
      contacts,
      username: req.session.username
    });
  } catch (error) {
    res.status(500).send('Erreur serveur');
  }
});

// Page des groupes
app.get('/groups', requireAuth, async (req, res) => {
  try {
    const [groups] = await pool.query(`
      SELECT g.*, COUNT(gp.id) as member_count
      FROM groups g
      LEFT JOIN group_participants gp ON g.id = gp.group_id
      WHERE g.user_id = ?
      GROUP BY g.id
      ORDER BY g.name ASC
    `, [req.session.userId]);

    res.render('groups', {
      groups,
      username: req.session.username
    });
  } catch (error) {
    res.status(500).send('Erreur serveur');
  }
});

// Page conversation groupe
app.get('/group/:groupId', requireAuth, async (req, res) => {
  try {
    const { groupId } = req.params;

    const [groups] = await pool.query(
      'SELECT * FROM groups WHERE id = ? AND user_id = ?',
      [groupId, req.session.userId]
    );

    if (groups.length === 0) {
      return res.redirect('/groups');
    }

    const [messages] = await pool.query(`
      SELECT m.*, c.name as sender_name, c.profile_pic as sender_pic
      FROM messages m
      LEFT JOIN contacts c ON m.contact_id = c.id
      WHERE m.group_id = ? AND m.user_id = ?
      ORDER BY m.timestamp ASC
    `, [groupId, req.session.userId]);

    const [participants] = await pool.query(`
      SELECT c.*, gp.is_admin
      FROM group_participants gp
      JOIN contacts c ON gp.contact_id = c.id
      WHERE gp.group_id = ?
    `, [groupId]);

    res.render('group-chat', {
      group: groups[0],
      messages,
      participants,
      username: req.session.username
    });
  } catch (error) {
    res.status(500).send('Erreur serveur');
  }
});

// Page analytics
app.get('/analytics', requireAuth, async (req, res) => {
  try {
    // Total messages
    const [totalMessages] = await pool.query(
      'SELECT COUNT(*) as count FROM messages WHERE user_id = ?',
      [req.session.userId]
    );

    // Total contacts
    const [totalContacts] = await pool.query(
      'SELECT COUNT(*) as count FROM contacts WHERE user_id = ?',
      [req.session.userId]
    );

    // Messages par jour (7 derniers jours)
    const [messagesByDay] = await pool.query(`
      SELECT DATE(created_at) as date, COUNT(*) as count
      FROM messages
      WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `, [req.session.userId]);

    // Top 5 contacts
    const [topContacts] = await pool.query(`
      SELECT c.name, COUNT(m.id) as message_count
      FROM messages m
      JOIN contacts c ON m.contact_id = c.id
      WHERE m.user_id = ?
      GROUP BY c.id
      ORDER BY message_count DESC
      LIMIT 5
    `, [req.session.userId]);

    res.render('analytics', {
      totalMessages: totalMessages[0].count,
      totalContacts: totalContacts[0].count,
      messagesByDay,
      topContacts,
      username: req.session.username
    });
  } catch (error) {
    res.status(500).send('Erreur serveur');
  }
});

// ============================================
// API ROUTES
// ============================================

// Obtenir le statut de connexion
app.get('/api/status', (req, res) => {
  res.json({
    isReady,
    hasQR: !!currentQR,
    qrCode: currentQR
  });
});




// Envoyer un message
app.post('/api/messages/send', requireAuth, async (req, res) => {
  try {
    const { contactId, message } = req.body;

    if (!isReady) {
      return res.status(400).json({ error: 'WhatsApp non connecté' });
    }

    const [contacts] = await pool.query(
      'SELECT whatsapp_id FROM contacts WHERE id = ? AND user_id = ?',
      [contactId, req.session.userId]
    );

    if (contacts.length === 0) {
      return res.status(404).json({ error: 'Contact non trouvé' });
    }

    const whatsappId = contacts[0].whatsapp_id;
    const sent = await whatsappClient.sendMessage(whatsappId, message);

    await pool.query(`
      INSERT INTO messages (
        user_id, message_id, contact_id, direction, content, timestamp, status
      ) VALUES (?, ?, ?, 'outgoing', ?, ?, 'sent')
    `, [
      req.session.userId,
      sent.id._serialized,
      contactId,
      message,
      sent.timestamp
    ]);

    await pool.query(`
      UPDATE chats 
      SET last_message_time = ?
      WHERE contact_id = ? AND user_id = ?
    `, [sent.timestamp, contactId, req.session.userId]);

    res.json({ success: true, messageId: sent.id._serialized });
  } catch (error) {
    console.error('Erreur envoi message:', error);
    res.status(500).json({ error: error.message });
  }
});

// Obtenir les messages d'un contact
app.get('/api/messages/:contactId', requireAuth, async (req, res) => {
  try {
    const { contactId } = req.params;
    const { offset = 0, limit = 50 } = req.query;

    const [messages] = await pool.query(`
      SELECT * FROM messages 
      WHERE contact_id = ? AND user_id = ?
      ORDER BY timestamp DESC
      LIMIT ? OFFSET ?
    `, [contactId, req.session.userId, parseInt(limit), parseInt(offset)]);

    res.json(messages);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// DÉMARRAGE DU SERVEUR
// ============================================
async function startServer() {
  await initDatabase();
  // Importer les routes API
const authApiRoutes = require('./routes/auth')(pool);
const contactsApiRoutes = require('./routes/contacts')(pool);
const messagesApiRoutes = require('./routes/messages')(pool);
const analyticsApiRoutes = require('./routes/analytics')(pool);
const exportApiRoutes = require('./routes/export')(pool);

const analyticsRoutes = require('./routes/analytics')(pool);
app.use('/api/analytics', analyticsRoutes);

// Enregistrer les routes API
app.use('/api/auth', authApiRoutes);
app.use('/api/contacts', contactsApiRoutes);
app.use('/api/messages', messagesApiRoutes);
app.use('/api/analytics', analyticsApiRoutes);
app.use('/api/export', exportApiRoutes);

console.log('✅ Routes API chargées');
  await initWhatsApp();

  app.listen(PORT, () => {
    console.log(`🚀 Serveur démarré sur http://localhost:${PORT}`);
    console.log(`📱 Application WhatsApp Mobile prête`);
  });
}

startServer().catch(console.error);

module.exports = app;