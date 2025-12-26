// ============================================
// scripts/generate-vapid.js - Génération clés VAPID
// ============================================
const webpush = require('web-push');
const fs = require('fs');
const path = require('path');

// Générer les clés VAPID
const vapidKeys = webpush.generateVAPIDKeys();

console.log('='.repeat(60));
console.log('CLÉS VAPID GÉNÉRÉES');
console.log('='.repeat(60));
console.log('\nPublic Key:');
console.log(vapidKeys.publicKey);
console.log('\nPrivate Key:');
console.log(vapidKeys.privateKey);
console.log('\n' + '='.repeat(60));

// Sauvegarder dans .env
const envPath = path.join(__dirname, '..', '.env');
let envContent = '';

try {
  envContent = fs.readFileSync(envPath, 'utf8');
} catch (error) {
  console.log('Fichier .env non trouvé, création...');
}

// Ajouter ou mettre à jour les clés
if (envContent.includes('VAPID_PUBLIC_KEY')) {
  envContent = envContent.replace(
    /VAPID_PUBLIC_KEY=.*/,
    `VAPID_PUBLIC_KEY=${vapidKeys.publicKey}`
  );
  envContent = envContent.replace(
    /VAPID_PRIVATE_KEY=.*/,
    `VAPID_PRIVATE_KEY=${vapidKeys.privateKey}`
  );
} else {
  envContent += `\n# VAPID Keys pour Push Notifications\n`;
  envContent += `VAPID_PUBLIC_KEY=${vapidKeys.publicKey}\n`;
  envContent += `VAPID_PRIVATE_KEY=${vapidKeys.privateKey}\n`;
}

fs.writeFileSync(envPath, envContent);
console.log('\n✅ Clés sauvegardées dans .env');
console.log('\nAjoutez ces lignes à votre .env si ce n\'est pas déjà fait:');
console.log(`VAPID_PUBLIC_KEY=${vapidKeys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${vapidKeys.privateKey}`);
