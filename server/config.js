const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const tidbHost = (process.env.TIDB_HOST || '').trim();
const tidbPort = parseInt(process.env.TIDB_PORT || '4000', 10) || 4000;
const tidbUser = (process.env.TIDB_USER || '').trim();
const tidbPassword = (process.env.TIDB_PASSWORD || '').trim();
const tidbDb = (process.env.TIDB_DB || 'community360').trim();
const upstashRedisUrl = (process.env.UPSTASH_REDIS_URL || '').trim();

const tieneTiDB = Boolean(tidbHost && tidbUser && tidbPassword && !tidbHost.includes('tu_'));
const tieneRedis = Boolean(
  upstashRedisUrl &&
  (upstashRedisUrl.startsWith('rediss://') || upstashRedisUrl.startsWith('redis://')) &&
  !upstashRedisUrl.includes('tu_token')
);

const modoNube = tieneTiDB && tieneRedis;

if (process.env.NODE_ENV === 'production' && !modoNube) {
  console.error(
    '[CONFIG] En producción es obligatorio configurar TIDB_HOST, TIDB_USER, TIDB_PASSWORD y UPSTASH_REDIS_URL.'
  );
  process.exit(1);
}

module.exports = {
  puerto: parseInt(process.env.PORT || '3000', 10) || 3000,
  entorno: process.env.NODE_ENV || 'development',
  corsOrigen: process.env.CORS_ORIGEN || '*',
  jwtSecret: process.env.JWT_SECRET || 'c360_uziel_dev_secret_key_change_in_prod_2026!',
  jwtExpira: process.env.JWT_EXPIRA || '8h',
  tidb: {
    host: tidbHost,
    port: tidbPort,
    user: tidbUser,
    password: tidbPassword,
    database: tidbDb
  },
  redisUrl: upstashRedisUrl,
  tieneTiDB,
  tieneRedis,
  modoNube
};
