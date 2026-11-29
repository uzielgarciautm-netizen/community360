/**
 * Reconstruye las tres claves analíticas en Upstash Redis directamente desde TiDB
 * y publica el aviso `recarga_etl` en el canal `interacciones`.
 */
const { reconstruirRedisDesdeTiDB } = require('../server/services/almacenHibrido');
const { cerrarPoolTiDB } = require('../server/db/tidb');
const { cerrarRedis } = require('../server/db/redis');

async function main() {
  const resultado = await reconstruirRedisDesdeTiDB();
  console.log('[Redis reconstruido desde TiDB]', JSON.stringify(resultado.kpis, null, 2));
  await Promise.all([cerrarPoolTiDB(), cerrarRedis()]);
}

main().catch(async (err) => {
  console.error('[Error reconstruyendo Redis]', err.message);
  await Promise.all([cerrarPoolTiDB(), cerrarRedis()]);
  process.exit(1);
});
