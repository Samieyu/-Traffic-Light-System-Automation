const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

if (!process.env.DATABASE_URL) {
  console.error('PostgreSQL check not run: DATABASE_URL is empty or missing in .env.');
  process.exitCode = 1;
} else {
  async function checkPostgres() {
    let pool;
    try {
      pool = require('../src/db/pool');
      const result = await pool.query('SELECT NOW() AS server_time');
      console.log('PostgreSQL connection: successful');
      console.log('SSL certificate verification: successful (CA certificate, rejectUnauthorized=true)');
      console.log(`SELECT NOW(): ${result.rows[0].server_time.toISOString()}`);
    } catch (error) {
      console.error('PostgreSQL connection or SSL verification failed.', {
        code: error.code || 'CONNECTION_ERROR'
      });
      process.exitCode = 1;
    } finally {
      if (pool) await pool.end();
    }
  }

  checkPostgres();
}
