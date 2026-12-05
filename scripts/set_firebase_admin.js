/**
 * ============================================================================
 * PALAS ATLAS — ATRIBUIÇÃO DE CUSTOM CLAIM ADMINISTRATIVO NO FIREBASE AUTH
 * ============================================================================
 * Uso:
 *   1. Baixe a chave Service Account no Firebase Console:
 *      Project Settings -> Service accounts -> Generate new private key
 *   2. Execute (nunca commite o arquivo JSON da service account):
 *      $env:GOOGLE_APPLICATION_CREDENTIALS="C:\caminho\service-account.json"
 *      node scripts/set_firebase_admin.js seu-email@dominio.com
 *
 * Requer: npm install --no-save firebase-admin (ou instalado globalmente)
 */

const admin = require('firebase-admin');

async function main() {
  const email = (process.argv[2] || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    console.error('Uso: node scripts/set_firebase_admin.js <email-do-administrador>');
    process.exit(1);
  }

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error('Defina GOOGLE_APPLICATION_CREDENTIALS apontando para o JSON da Service Account do Firebase.');
    process.exit(1);
  }

  admin.initializeApp({
    credential: admin.credential.applicationDefault()
  });

  const user = await admin.auth().getUserByEmail(email);
  const existingClaims = user.customClaims || {};

  await admin.auth().setCustomUserClaims(user.uid, {
    ...existingClaims,
    admin: true
  });

  if (!user.emailVerified) {
    await admin.auth().updateUser(user.uid, { emailVerified: true });
    console.log(`[Firebase Admin] emailVerified marcado como true para ${email}.`);
  }

  console.log(`[Firebase Admin] Sucesso! Custom claim { admin: true } aplicada ao UID ${user.uid} (${email}).`);
  console.log('[Firebase Admin] IMPORTANTE: faça logout e login novamente no painel CMS para renovar o ID Token.');
}

main().catch((err) => {
  console.error('[Firebase Admin] Erro:', err.message);
  process.exit(1);
});
