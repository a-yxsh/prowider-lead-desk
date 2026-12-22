const fs = require('node:fs');
if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local');

(async () => {
  const { db } = await import('../lib/db.js');
  const { dispatchNotifications } = await import('../lib/notifications.js');
  try {
    const res = await dispatchNotifications({ simulateFail: process.argv.includes('--fail') });
    console.log(`Processed ${res.processed} notifications (sent: ${res.sent}, failed: ${res.failed}).`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
})();
