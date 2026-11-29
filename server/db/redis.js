const Redis = require('ioredis');
const config = require('../config');

// Upstash Redis exige dos conexiones TCP/TLS separadas cuando se usa Pub/Sub:
// 1) clienteCmd -> HGETALL, HINCRBY, ZINCRBY, MULTI/EXEC, PUBLISH, SET EX (revoked:jti)
// 2) clienteSub -> dedicada exclusivamente a SUBSCRIBE interacciones
let clienteCmd = null;
let clienteSub = null;

function opcionesRedis() {
  const usaTls = config.redisUrl.startsWith('rediss://');
  const exigirCertEstricto = config.entorno === 'production';
  return {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: false,
    tls: usaTls ? { rejectUnauthorized: exigirCertEstricto } : undefined,
    retryStrategy(intentos) {
      return Math.min(intentos * 300, 4000);
    }
  };
}

function obtenerRedisCmd() {
  if (!config.tieneRedis) return null;
  if (!clienteCmd) {
    clienteCmd = new Redis(config.redisUrl, opcionesRedis());
    clienteCmd.on('error', (err) => {
      console.error('[Redis CMD] Error de conexión:', err.message);
    });
  }
  return clienteCmd;
}

function obtenerRedisSub() {
  if (!config.tieneRedis) return null;
  if (!clienteSub) {
    clienteSub = new Redis(config.redisUrl, opcionesRedis());
    clienteSub.on('error', (err) => {
      console.error('[Redis SUB] Error de conexión:', err.message);
    });
  }
  return clienteSub;
}

async function cerrarRedis() {
  const promesas = [];
  if (clienteSub) {
    promesas.push(clienteSub.quit().catch(() => {}));
    clienteSub = null;
  }
  if (clienteCmd) {
    promesas.push(clienteCmd.quit().catch(() => {}));
    clienteCmd = null;
  }
  await Promise.all(promesas);
}

module.exports = {
  obtenerRedisCmd,
  obtenerRedisSub,
  cerrarRedis
};
