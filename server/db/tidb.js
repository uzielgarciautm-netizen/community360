const mysql = require('mysql2/promise');
const config = require('../config');

let pool = null;

function obtenerPoolTiDB() {
  if (!config.tieneTiDB) return null;
  if (!pool) {
    pool = mysql.createPool({
      host: config.tidb.host,
      port: config.tidb.port,
      user: config.tidb.user,
      password: config.tidb.password,
      database: config.tidb.database,
      waitForConnections: true,
      connectionLimit: 6,
      queueLimit: 0,
      timezone: 'Z',
      dateStrings: true,
      decimalNumbers: true,
      ssl: {
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true
      }
    });
  }
  return pool;
}

async function cerrarPoolTiDB() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  obtenerPoolTiDB,
  cerrarPoolTiDB
};
