const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { obtenerPoolTiDB } = require('../db/tidb');
const { obtenerRedisCmd } = require('../db/redis');

const busEventosLocal = new EventEmitter();

// Clasificación exacta de sentimiento definida en Fase 2 y proyecto.md (sección 5):
// Neutra entre -0.05 y 0.05; mayor a 0.05 positiva; menor a -0.05 negativa.
function clasificarSentimiento(valor) {
  const v = Number(valor) || 0;
  if (v > 0.05) return 'positivas';
  if (v < -0.05) return 'negativas';
  return 'neutras';
}

// Convierte una fecha ISO / SQL UTC a clave "dia:hora" donde 0 = lunes .. 6 = domingo (igual a WEEKDAY() de TiDB)
function celdaDiaHoraUTC(fechaStr) {
  const iso = String(fechaStr).includes('T')
    ? String(fechaStr)
    : String(fechaStr).replace(' ', 'T') + 'Z';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '0:0';
  const jsDay = d.getUTCDay(); // 0 = domingo .. 6 = sábado
  const lunesCero = (jsDay + 6) % 7; // 0 = lunes .. 6 = domingo
  const hora = d.getUTCHours();
  return `${lunesCero}:${hora}`;
}

function ahoraSqlUTC() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

// ============================================================================
// MODO MEMORIA LOCAL (cuando aún no se configuran credenciales de TiDB/Upstash)
// Usa exactamente los 1,068 usuarios y 207 interacciones limpios del ETL
// ============================================================================
let memoria = null;

function inicializarMemoriaLocal() {
  if (memoria) return memoria;

  const rutaRespaldo = path.join(__dirname, '..', 'data', 'respaldo_analitico.json');
  let respaldo = {
    bitacora: { recibidos: 2068, aceptados: 1275, transformados: 204, rechazados: 793 },
    resumen_etl: {
      usuarios_cargados: 1068,
      interacciones_cargadas: 207,
      cuarentena_total: 793,
      ids_huerfanos_distintos: 614,
      usuarios_sin_consentimiento: 171,
      interacciones_sin_consentimiento: 26,
      filas_interaccion_etiqueta: 318,
      atipicos: []
    },
    usuarios: [],
    interacciones: []
  };

  if (fs.existsSync(rutaRespaldo)) {
    respaldo = JSON.parse(fs.readFileSync(rutaRespaldo, 'utf8'));
  }

  const claveDocente = process.env.DOCENTE_PASSWORD || 'Clave_Local_Demo_Cambiar';
  const claveAdmin = process.env.ALUMNO_ADMIN_PASSWORD || 'Admin_Local_Demo_Cambiar';

  const admins = [
    {
      id_admin: 1,
      usuario: process.env.DOCENTE_USER || 'lizandro.reyes',
      correo: process.env.DOCENTE_EMAIL || 'lizandro.reyes@utmetropolitana.edu.mx',
      password_hash: bcrypt.hashSync(claveDocente, 10),
      rol: 'docente'
    },
    {
      id_admin: 2,
      usuario: process.env.ALUMNO_ADMIN_USER || 'uziel.garcia',
      correo: process.env.ALUMNO_ADMIN_EMAIL || 'uziel.garcia@utmetropolitana.edu.mx',
      password_hash: bcrypt.hashSync(claveAdmin, 10),
      rol: 'admin'
    }
  ];

  const usuariosMap = new Map();
  for (const u of respaldo.usuarios) {
    usuariosMap.set(u.id_usuario, { ...u });
  }

  const interaccionesMap = new Map();
  for (const it of respaldo.interacciones) {
    interaccionesMap.set(it.id_interaccion, {
      ...it,
      etiquetas: Array.isArray(it.etiquetas) ? [...it.etiquetas] : []
    });
  }

  memoria = {
    admins,
    usuarios: usuariosMap,
    interacciones: interaccionesMap,
    bitacora: respaldo.bitacora,
    resumenEtl: respaldo.resumen_etl,
    revocados: new Map(), // jti -> expEpochMs
    redisSim: {
      kpiTotales: { total: 0, suma_sentimiento: 0, positivas: 0, neutras: 0, negativas: 0 },
      zsetTemas: new Map(),
      heatDiaHora: new Map()
    },
    secuenciaPost: 9000000
  };

  recalcularRedisMemoria();
  return memoria;
}

function recalcularRedisMemoria() {
  const m = memoria;
  let total = 0;
  let suma = 0;
  let pos = 0;
  let neu = 0;
  let neg = 0;
  const temas = new Map([
    ['arte_comisiones', 0],
    ['bienvenida', 0],
    ['cosplay_fursuit', 0],
    ['eventos_convenciones', 0],
    ['memes_humor', 0],
    ['musica', 0],
    ['reglas_moderacion', 0],
    ['videojuegos', 0]
  ]);
  const heat = new Map();

  for (const it of m.interacciones.values()) {
    total += 1;
    const s = Number(it.sentimiento) || 0;
    suma += s;
    const clase = clasificarSentimiento(s);
    if (clase === 'positivas') pos += 1;
    else if (clase === 'negativas') neg += 1;
    else neu += 1;

    temas.set(it.tema, (temas.get(it.tema) || 0) + 1);
    const celda = celdaDiaHoraUTC(it.fecha_hora);
    heat.set(celda, (heat.get(celda) || 0) + 1);
  }

  m.redisSim.kpiTotales = {
    total,
    suma_sentimiento: Number(suma.toFixed(4)),
    positivas: pos,
    neutras: neu,
    negativas: neg
  };
  m.redisSim.zsetTemas = temas;
  m.redisSim.heatDiaHora = heat;
}

// ============================================================================
// 1. AUTENTICACIÓN Y REVOCACIÓN JTI EN REDIS
// ============================================================================
async function buscarAdministrador(identificador) {
  const limpio = String(identificador || '').trim().toLowerCase();
  if (!limpio) return null;

  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const [filas] = await pool.execute(
      `SELECT id_admin, usuario, correo, password_hash, rol
       FROM administrador
       WHERE LOWER(usuario) = ? OR LOWER(correo) = ?
       LIMIT 1`,
      [limpio, limpio]
    );
    return filas[0] || null;
  }

  const m = inicializarMemoriaLocal();
  return (
    m.admins.find(
      (a) =>
        a.usuario.toLowerCase() === limpio ||
        (a.correo && a.correo.toLowerCase() === limpio)
    ) || null
  );
}

async function buscarAdministradorPorId(idAdmin) {
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const [filas] = await pool.execute(
      `SELECT id_admin, usuario, correo, rol
       FROM administrador
       WHERE id_admin = ?
       LIMIT 1`,
      [idAdmin]
    );
    return filas[0] || null;
  }
  const m = inicializarMemoriaLocal();
  const a = m.admins.find((x) => x.id_admin === Number(idAdmin));
  if (!a) return null;
  return { id_admin: a.id_admin, usuario: a.usuario, correo: a.correo, rol: a.rol };
}

async function revocarTokenJti(jti, ttlSegundos) {
  if (!jti) return;
  const ttl = Math.max(1, Math.ceil(Number(ttlSegundos) || 3600));
  if (config.modoNube) {
    const redis = obtenerRedisCmd();
    await redis.set(`revoked:${jti}`, '1', 'EX', ttl);
    return;
  }
  const m = inicializarMemoriaLocal();
  m.revocados.set(jti, Date.now() + ttl * 1000);
}

async function estaRevocadoJti(jti) {
  if (!jti) return false;
  if (config.modoNube) {
    const redis = obtenerRedisCmd();
    const existe = await redis.exists(`revoked:${jti}`);
    return existe === 1;
  }
  const m = inicializarMemoriaLocal();
  const exp = m.revocados.get(jti);
  if (!exp) return false;
  if (Date.now() > exp) {
    m.revocados.delete(jti);
    return false;
  }
  return true;
}

// ============================================================================
// 2. SALUD DE LOS DOS MOTORES (TiDB + Upstash Redis)
// ============================================================================
async function obtenerEstadoSalud() {
  const inicio = Date.now();
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const redis = obtenerRedisCmd();

    const t0Sql = Date.now();
    await pool.query('SELECT 1 AS ok');
    const msSql = Date.now() - t0Sql;

    const t0Redis = Date.now();
    const pong = await redis.ping();
    const msRedis = Date.now() - t0Redis;

    return {
      estado: 'operativo',
      modo: 'nube_hibrida',
      motores: {
        tidb_sql: { conectado: true, latencia_ms: msSql },
        upstash_redis: { conectado: pong === 'PONG', latencia_ms: msRedis }
      },
      tiempo_respuesta_ms: Date.now() - inicio,
      timestamp: new Date().toISOString()
    };
  }

  inicializarMemoriaLocal();
  return {
    estado: 'operativo',
    modo: 'respaldo_local_etl',
    motores: {
      tidb_sql: { conectado: false, nota: 'Usando dataset depurado local hasta configurar .env' },
      upstash_redis: { conectado: false, nota: 'Usando motor en memoria local hasta configurar .env' }
    },
    tiempo_respuesta_ms: Date.now() - inicio,
    timestamp: new Date().toISOString()
  };
}

// ============================================================================
// 3. LECTURA EN VIVO DESDE REDIS (kpi:totales, zset:temas, heat:dia:hora)
// ============================================================================
async function obtenerUltimasInteraccionesSinTexto(limite = 12) {
  const lim = Math.min(30, Math.max(1, Number(limite) || 12));
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const [filas] = await pool.query(
      `SELECT i.id_interaccion, u.alias, c.nombre AS canal, t.nombre AS tema,
              i.tipo, i.sentimiento, i.dispositivo, i.reacciones_recibidas, i.fecha_hora
       FROM interaccion i
       INNER JOIN usuario u ON u.id_usuario = i.id_usuario
       INNER JOIN canal c ON c.id_canal = i.id_canal
       INNER JOIN tema t ON t.id_tema = i.id_tema
       ORDER BY i.fecha_hora DESC, i.id_interaccion DESC
       LIMIT ?`,
      [lim]
    );
    return filas.map((f) => ({
      id_interaccion: f.id_interaccion,
      alias: f.alias,
      canal: f.canal,
      tema: f.tema,
      tipo: f.tipo,
      sentimiento: Number(f.sentimiento),
      tono: clasificarSentimiento(f.sentimiento),
      dispositivo: f.dispositivo,
      reacciones_recibidas: Number(f.reacciones_recibidas),
      fecha_hora: f.fecha_hora
    }));
  }

  const m = inicializarMemoriaLocal();
  const arr = Array.from(m.interacciones.values());
  arr.sort((a, b) => String(b.fecha_hora).localeCompare(String(a.fecha_hora)));
  return arr.slice(0, lim).map((it) => {
    const u = m.usuarios.get(it.id_usuario);
    return {
      id_interaccion: it.id_interaccion,
      alias: u ? u.alias : it.id_usuario,
      canal: it.canal,
      tema: it.tema,
      tipo: it.tipo,
      sentimiento: Number(it.sentimiento),
      tono: clasificarSentimiento(it.sentimiento),
      dispositivo: it.dispositivo,
      reacciones_recibidas: Number(it.reacciones_recibidas),
      fecha_hora: it.fecha_hora
    };
  });
}

async function obtenerMetricasEnVivo() {
  if (config.modoNube) {
    const redis = obtenerRedisCmd();
    const [[, kpiRaw], [, zsetRaw], [, heatRaw]] = await redis
      .pipeline()
      .hgetall('kpi:totales')
      .zrevrange('zset:temas', 0, -1, 'WITHSCORES')
      .hgetall('heat:dia:hora')
      .exec();

    // Si Redis estuviera vacío (p. ej. recién creado), reconstruir automáticamente desde TiDB
    if (!kpiRaw || Object.keys(kpiRaw).length === 0) {
      await reconstruirRedisDesdeTiDB();
      return obtenerMetricasEnVivo();
    }

    const total = parseInt(kpiRaw.total || '0', 10) || 0;
    const suma = parseFloat(kpiRaw.suma_sentimiento || '0') || 0;
    const positivas = parseInt(kpiRaw.positivas || '0', 10) || 0;
    const neutras = parseInt(kpiRaw.neutras || '0', 10) || 0;
    const negativas = parseInt(kpiRaw.negativas || '0', 10) || 0;
    const sentimientoPromedio = total > 0 ? Number((suma / total).toFixed(3)) : 0;

    const rankingTemas = [];
    for (let i = 0; i < (zsetRaw || []).length; i += 2) {
      const tema = zsetRaw[i];
      const conteo = Math.max(0, Math.round(parseFloat(zsetRaw[i + 1] || '0')));
      rankingTemas.push({
        tema,
        interacciones: conteo,
        porcentaje: total > 0 ? Number(((conteo / total) * 100).toFixed(1)) : 0
      });
    }

    const mapaCalor = [];
    for (const [clave, valor] of Object.entries(heatRaw || {})) {
      const [dStr, hStr] = clave.split(':');
      const conteo = Math.max(0, parseInt(valor, 10) || 0);
      if (conteo > 0) {
        mapaCalor.push({
          dia: parseInt(dStr, 10),
          hora: parseInt(hStr, 10),
          interacciones: conteo
        });
      }
    }

    const recientes = await obtenerUltimasInteraccionesSinTexto(12);

    return {
      fuente: 'Upstash Redis (WebSocket / PubSub)',
      actualizado_en: new Date().toISOString(),
      kpis: {
        total_interacciones: total,
        suma_sentimiento: Number(suma.toFixed(3)),
        sentimiento_promedio: sentimientoPromedio,
        positivas,
        neutras,
        negativas,
        porcentaje_positivas: total > 0 ? Number(((positivas / total) * 100).toFixed(1)) : 0,
        porcentaje_neutras: total > 0 ? Number(((neutras / total) * 100).toFixed(1)) : 0,
        porcentaje_negativas: total > 0 ? Number(((negativas / total) * 100).toFixed(1)) : 0
      },
      ranking_temas: rankingTemas,
      mapa_calor: mapaCalor,
      recientes
    };
  }

  // Modo respaldo local
  const m = inicializarMemoriaLocal();
  const k = m.redisSim.kpiTotales;
  const total = k.total;
  const promedio = total > 0 ? Number((k.suma_sentimiento / total).toFixed(3)) : 0;

  const rankingTemas = Array.from(m.redisSim.zsetTemas.entries())
    .map(([tema, conteo]) => ({
      tema,
      interacciones: conteo,
      porcentaje: total > 0 ? Number(((conteo / total) * 100).toFixed(1)) : 0
    }))
    .sort((a, b) => b.interacciones - a.interacciones || a.tema.localeCompare(b.tema));

  const mapaCalor = [];
  for (const [clave, conteo] of m.redisSim.heatDiaHora.entries()) {
    if (conteo > 0) {
      const [dStr, hStr] = clave.split(':');
      mapaCalor.push({ dia: Number(dStr), hora: Number(hStr), interacciones: conteo });
    }
  }

  const recientes = await obtenerUltimasInteraccionesSinTexto(12);

  return {
    fuente: 'Redis en Memoria (Simulación Local)',
    actualizado_en: new Date().toISOString(),
    kpis: {
      total_interacciones: total,
      suma_sentimiento: k.suma_sentimiento,
      sentimiento_promedio: promedio,
      positivas: k.positivas,
      neutras: k.neutras,
      negativas: k.negativas,
      porcentaje_positivas: total > 0 ? Number(((k.positivas / total) * 100).toFixed(1)) : 0,
      porcentaje_neutras: total > 0 ? Number(((k.neutras / total) * 100).toFixed(1)) : 0,
      porcentaje_negativas: total > 0 ? Number(((k.negativas / total) * 100).toFixed(1)) : 0
    },
    ranking_temas: rankingTemas,
    mapa_calor: mapaCalor,
    recientes
  };
}

async function reconstruirRedisDesdeTiDB() {
  if (!config.modoNube) {
    inicializarMemoriaLocal();
    recalcularRedisMemoria();
    return obtenerMetricasEnVivo();
  }

  const pool = obtenerPoolTiDB();
  const redis = obtenerRedisCmd();

  const [[totRow]] = await pool.query(`
    SELECT
      COUNT(*) AS total,
      COALESCE(SUM(sentimiento), 0) AS suma,
      COALESCE(SUM(CASE WHEN sentimiento > 0.05 THEN 1 ELSE 0 END), 0) AS pos,
      COALESCE(SUM(CASE WHEN sentimiento BETWEEN -0.05 AND 0.05 THEN 1 ELSE 0 END), 0) AS neu,
      COALESCE(SUM(CASE WHEN sentimiento < -0.05 THEN 1 ELSE 0 END), 0) AS neg
    FROM interaccion
  `);

  const [temasRows] = await pool.query(`
    SELECT t.nombre AS tema, COUNT(i.id_interaccion) AS conteo
    FROM tema t
    LEFT JOIN interaccion i ON i.id_tema = t.id_tema
    GROUP BY t.id_tema, t.nombre
  `);

  const [calorRows] = await pool.query(`
    SELECT WEEKDAY(fecha_hora) AS d,
           HOUR(fecha_hora) AS h,
           COUNT(*) AS conteo
    FROM interaccion
    GROUP BY d, h
  `);

  const pipe = redis.multi();
  pipe.del('kpi:totales', 'zset:temas', 'heat:dia:hora');
  pipe.hset('kpi:totales', {
    total: Number(totRow.total || 0),
    suma_sentimiento: Number(Number(totRow.suma || 0).toFixed(4)),
    positivas: Number(totRow.pos || 0),
    neutras: Number(totRow.neu || 0),
    negativas: Number(totRow.neg || 0)
  });

  for (const r of temasRows) {
    pipe.zadd('zset:temas', Number(r.conteo || 0), r.tema);
  }
  if (calorRows.length > 0) {
    const objCalor = {};
    for (const c of calorRows) objCalor[`${c.d}:${c.h}`] = Number(c.conteo || 0);
    pipe.hset('heat:dia:hora', objCalor);
  }
  pipe.publish('interacciones', JSON.stringify({ evento: 'recarga_etl', ts: new Date().toISOString() }));
  await pipe.exec();

  return obtenerMetricasEnVivo();
}

// ============================================================================
// 4. CONSULTAS HISTÓRICAS DESDE TiDB (REST)
// ============================================================================
async function obtenerResumenHistorico() {
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();

    const [[resUsuarios]] = await pool.query(`
      SELECT
        COUNT(*) AS total_usuarios,
        SUM(CASE WHEN estatus = 'activo' THEN 1 ELSE 0 END) AS activos,
        SUM(CASE WHEN estatus = 'en_riesgo' THEN 1 ELSE 0 END) AS en_riesgo,
        SUM(CASE WHEN estatus = 'inactivo' THEN 1 ELSE 0 END) AS inactivos,
        SUM(CASE WHEN es_artista = 1 THEN 1 ELSE 0 END) AS artistas,
        SUM(CASE WHEN consentimiento_datos = 1 THEN 1 ELSE 0 END) AS con_consentimiento,
        SUM(CASE WHEN consentimiento_datos = 0 THEN 1 ELSE 0 END) AS sin_consentimiento,
        ROUND(AVG(sentimiento_promedio), 3) AS sentimiento_usuarios,
        SUM(mensajes_30d) AS mensajes_30d_total,
        SUM(reacciones_30d) AS reacciones_30d_total,
        SUM(eventos_asistidos) AS eventos_total,
        SUM(comisiones_compradas) AS comisiones_total
      FROM usuario
    `);

    const [bitacoraRows] = await pool.query(`
      SELECT id_corrida, fecha_ejecucion, recibidos, aceptados, transformados, rechazados
      FROM bitacora_etl
      ORDER BY id_corrida DESC
      LIMIT 1
    `);

    let cuarentenaTotal = 793;
    if (bitacoraRows[0]) {
      const [[cuarRow]] = await pool.query(
        'SELECT COUNT(*) AS total FROM interaccion_cuarentena WHERE id_corrida = ?',
        [bitacoraRows[0].id_corrida]
      );
      cuarentenaTotal = Number(cuarRow.total || 0);
    }

    const [[etqRow]] = await pool.query('SELECT COUNT(*) AS total FROM interaccion_etiqueta');
    const [[interRow]] = await pool.query(`
      SELECT COUNT(*) AS total_interacciones, COUNT(DISTINCT id_usuario) AS usuarios_participantes
      FROM interaccion
    `);

    return formatearResumenHistorico(resUsuarios, interRow, bitacoraRows[0] || null, cuarentenaTotal, Number(etqRow.total || 0));
  }

  const m = inicializarMemoriaLocal();
  const usuarios = Array.from(m.usuarios.values());
  let activos = 0, enRiesgo = 0, inactivos = 0, artistas = 0, conCons = 0, sinCons = 0;
  let sumSent = 0, sumMsg = 0, sumReac = 0, sumEv = 0, sumCom = 0;

  for (const u of usuarios) {
    if (u.estatus === 'activo') activos++;
    else if (u.estatus === 'en_riesgo') enRiesgo++;
    else inactivos++;
    if (Number(u.es_artista) === 1) artistas++;
    if (Number(u.consentimiento_datos) === 1) conCons++;
    else sinCons++;
    sumSent += Number(u.sentimiento_promedio) || 0;
    sumMsg += Number(u.mensajes_30d) || 0;
    sumReac += Number(u.reacciones_30d) || 0;
    sumEv += Number(u.eventos_asistidos) || 0;
    sumCom += Number(u.comisiones_compradas) || 0;
  }

  const participantes = new Set(Array.from(m.interacciones.values()).map((i) => i.id_usuario)).size;

  return formatearResumenHistorico(
    {
      total_usuarios: usuarios.length,
      activos,
      en_riesgo: enRiesgo,
      inactivos,
      artistas,
      con_consentimiento: conCons,
      sin_consentimiento: sinCons,
      sentimiento_usuarios: usuarios.length ? Number((sumSent / usuarios.length).toFixed(3)) : 0,
      mensajes_30d_total: sumMsg,
      reacciones_30d_total: sumReac,
      eventos_total: sumEv,
      comisiones_total: sumCom
    },
    {
      total_interacciones: m.interacciones.size,
      usuarios_participantes: participantes
    },
    { id_corrida: 1, fecha_ejecucion: new Date().toISOString().slice(0, 19).replace('T', ' '), ...m.bitacora },
    m.resumenEtl.cuarentena_total || 793,
    m.resumenEtl.filas_interaccion_etiqueta || 318
  );
}

function formatearResumenHistorico(u, inter, bitacora, cuarentenaTotal, filasEtiquetas) {
  const totalU = Number(u.total_usuarios || 0);
  const activos = Number(u.activos || 0);
  const enRiesgo = Number(u.en_riesgo || 0);
  const inactivos = Number(u.inactivos || 0);
  const conCons = Number(u.con_consentimiento || 0);
  const artistas = Number(u.artistas || 0);

  return {
    fuente: 'TiDB Cloud Starter (REST · SQL 3FN)',
    padron: {
      total_usuarios: totalU,
      activos,
      en_riesgo: enRiesgo,
      inactivos,
      artistas,
      con_consentimiento: conCons,
      sin_consentimiento: Number(u.sin_consentimiento || 0),
      porcentaje_activos: totalU ? Number(((activos / totalU) * 100).toFixed(1)) : 0,
      porcentaje_retencion_saludable: totalU ? Number((((activos + enRiesgo) / totalU) * 100).toFixed(1)) : 0,
      porcentaje_consentimiento: totalU ? Number(((conCons / totalU) * 100).toFixed(1)) : 0,
      porcentaje_artistas: totalU ? Number(((artistas / totalU) * 100).toFixed(1)) : 0,
      sentimiento_promedio_usuarios: Number(u.sentimiento_usuarios || 0),
      mensajes_30d_total: Number(u.mensajes_30d_total || 0),
      reacciones_30d_total: Number(u.reacciones_30d_total || 0),
      eventos_asistidos_total: Number(u.eventos_total || 0),
      comisiones_compradas_total: Number(u.comisiones_total || 0)
    },
    auditoria_etl: {
      interacciones_validas: Number(inter.total_interacciones || 0),
      usuarios_con_interacciones: Number(inter.usuarios_participantes || 0),
      interacciones_cuarentena: cuarentenaTotal,
      filas_interaccion_etiqueta: filasEtiquetas,
      ultima_corrida: bitacora
    }
  };
}

async function obtenerDemografia() {
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const [edad] = await pool.query(`
      SELECT rango_edad AS categoria, COUNT(*) AS usuarios,
             ROUND(AVG(sentimiento_promedio), 3) AS sentimiento
      FROM usuario
      GROUP BY rango_edad
      ORDER BY FIELD(rango_edad, '18-24', '25-31', '32-38', '39+')
    `);
    const [especie] = await pool.query(`
      SELECT especie_fursona AS categoria, COUNT(*) AS usuarios
      FROM usuario
      GROUP BY especie_fursona
      ORDER BY usuarios DESC
    `);
    const [interes] = await pool.query(`
      SELECT interes_principal AS categoria, COUNT(*) AS usuarios
      FROM usuario
      GROUP BY interes_principal
      ORDER BY usuarios DESC
    `);
    const [plataforma] = await pool.query(`
      SELECT c.nombre AS categoria, COUNT(u.id_usuario) AS usuarios,
             SUM(u.mensajes_30d) AS mensajes_30d, SUM(u.reacciones_30d) AS reacciones_30d
      FROM canal c
      LEFT JOIN usuario u ON u.id_canal = c.id_canal
      GROUP BY c.id_canal, c.nombre
      ORDER BY usuarios DESC
    `);
    const [dispositivos] = await pool.query(`
      SELECT dispositivo AS categoria, COUNT(*) AS interacciones
      FROM interaccion
      GROUP BY dispositivo
      ORDER BY interacciones DESC
    `);
    const [tipos] = await pool.query(`
      SELECT tipo AS categoria, COUNT(*) AS interacciones
      FROM interaccion
      GROUP BY tipo
      ORDER BY interacciones DESC
    `);

    return {
      fuente: 'TiDB Cloud Starter (REST · SQL 3FN)',
      rango_edad: edad,
      especie_fursona: especie,
      interes_principal: interes,
      plataforma_principal: plataforma,
      dispositivos,
      tipos_interaccion: tipos
    };
  }

  const m = inicializarMemoriaLocal();
  const usuarios = Array.from(m.usuarios.values());
  const interacciones = Array.from(m.interacciones.values());

  const agrupar = (arr, campo) => {
    const mapa = new Map();
    for (const x of arr) {
      const k = x[campo] || 'sin_dato';
      mapa.set(k, (mapa.get(k) || 0) + 1);
    }
    return Array.from(mapa.entries())
      .map(([categoria, total]) => ({ categoria, total }))
      .sort((a, b) => b.total - a.total);
  };

  const ordenEdad = ['18-24', '25-31', '32-38', '39+'];
  const mapaEdad = new Map(ordenEdad.map((e) => [e, { usuarios: 0, suma: 0 }]));
  const mapaPlat = new Map();

  for (const u of usuarios) {
    const ed = mapaEdad.get(u.rango_edad) || { usuarios: 0, suma: 0 };
    ed.usuarios += 1;
    ed.suma += Number(u.sentimiento_promedio) || 0;
    mapaEdad.set(u.rango_edad, ed);

    const p = u.plataforma_principal;
    const regP = mapaPlat.get(p) || { categoria: p, usuarios: 0, mensajes_30d: 0, reacciones_30d: 0 };
    regP.usuarios += 1;
    regP.mensajes_30d += Number(u.mensajes_30d) || 0;
    regP.reacciones_30d += Number(u.reacciones_30d) || 0;
    mapaPlat.set(p, regP);
  }

  return {
    fuente: 'TiDB Local (Dataset ETL)',
    rango_edad: Array.from(mapaEdad.entries()).map(([categoria, v]) => ({
      categoria,
      usuarios: v.usuarios,
      sentimiento: v.usuarios ? Number((v.suma / v.usuarios).toFixed(3)) : 0
    })),
    especie_fursona: agrupar(usuarios, 'especie_fursona').map((x) => ({ categoria: x.categoria, usuarios: x.total })),
    interes_principal: agrupar(usuarios, 'interes_principal').map((x) => ({ categoria: x.categoria, usuarios: x.total })),
    plataforma_principal: Array.from(mapaPlat.values()).sort((a, b) => b.usuarios - a.usuarios),
    dispositivos: agrupar(interacciones, 'dispositivo').map((x) => ({ categoria: x.categoria, interacciones: x.total })),
    tipos_interaccion: agrupar(interacciones, 'tipo').map((x) => ({ categoria: x.categoria, interacciones: x.total }))
  };
}

async function obtenerActividadHistorica() {
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();

    const [porDia] = await pool.query(`
      SELECT DATE_FORMAT(fecha_hora, '%Y-%m-%d') AS fecha,
             COUNT(*) AS interacciones,
             ROUND(AVG(sentimiento), 3) AS sentimiento_promedio,
             SUM(reacciones_recibidas) AS reacciones
      FROM interaccion
      GROUP BY fecha
      ORDER BY fecha ASC
    `);

    const [porCanal] = await pool.query(`
      SELECT c.nombre AS canal,
             COUNT(i.id_interaccion) AS interacciones,
             ROUND(COALESCE(AVG(i.sentimiento), 0), 3) AS sentimiento_promedio,
             COALESCE(SUM(i.reacciones_recibidas), 0) AS reacciones_recibidas
      FROM canal c
      LEFT JOIN interaccion i ON i.id_canal = c.id_canal
      GROUP BY c.id_canal, c.nombre
      ORDER BY interacciones DESC, c.nombre ASC
    `);

    const [porDiaSemana] = await pool.query(`
      SELECT WEEKDAY(fecha_hora) AS dia_idx,
             COUNT(*) AS interacciones
      FROM interaccion
      GROUP BY dia_idx
      ORDER BY dia_idx ASC
    `);

    const [porEtiqueta] = await pool.query(`
      SELECT e.nombre AS etiqueta, COUNT(ie.id_interaccion) AS usos
      FROM etiqueta e
      LEFT JOIN interaccion_etiqueta ie ON ie.id_etiqueta = e.id_etiqueta
      GROUP BY e.id_etiqueta, e.nombre
      ORDER BY usos DESC, e.nombre ASC
    `);

    return {
      fuente: 'TiDB Cloud Starter (REST · SQL 3FN)',
      serie_diaria: porDia,
      por_canal: porCanal,
      por_dia_semana: completarDiasSemana(porDiaSemana),
      etiquetas: porEtiqueta
    };
  }

  const m = inicializarMemoriaLocal();
  const interacciones = Array.from(m.interacciones.values());

  const mapaFecha = new Map();
  const mapaCanal = new Map();
  const mapaDiaSem = new Map();
  const mapaEtiq = new Map();

  for (const u of m.usuarios.values()) {
    if (!mapaCanal.has(u.plataforma_principal)) {
      mapaCanal.set(u.plataforma_principal, { canal: u.plataforma_principal, interacciones: 0, sumaSent: 0, reacciones_recibidas: 0 });
    }
  }

  for (const it of interacciones) {
    const fecha = String(it.fecha_hora).slice(0, 10);
    const rf = mapaFecha.get(fecha) || { fecha, interacciones: 0, sumaSent: 0, reacciones: 0 };
    rf.interacciones += 1;
    rf.sumaSent += Number(it.sentimiento) || 0;
    rf.reacciones += Number(it.reacciones_recibidas) || 0;
    mapaFecha.set(fecha, rf);

    const rc = mapaCanal.get(it.canal) || { canal: it.canal, interacciones: 0, sumaSent: 0, reacciones_recibidas: 0 };
    rc.interacciones += 1;
    rc.sumaSent += Number(it.sentimiento) || 0;
    rc.reacciones_recibidas += Number(it.reacciones_recibidas) || 0;
    mapaCanal.set(it.canal, rc);

    const [dIdx] = celdaDiaHoraUTC(it.fecha_hora).split(':').map(Number);
    mapaDiaSem.set(dIdx, (mapaDiaSem.get(dIdx) || 0) + 1);

    for (const et of it.etiquetas || []) {
      mapaEtiq.set(et, (mapaEtiq.get(et) || 0) + 1);
    }
  }

  return {
    fuente: 'TiDB Local (Dataset ETL)',
    serie_diaria: Array.from(mapaFecha.values())
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
      .map((x) => ({
        fecha: x.fecha,
        interacciones: x.interacciones,
        sentimiento_promedio: Number((x.sumaSent / x.interacciones).toFixed(3)),
        reacciones: x.reacciones
      })),
    por_canal: Array.from(mapaCanal.values())
      .map((c) => ({
        canal: c.canal,
        interacciones: c.interacciones,
        sentimiento_promedio: c.interacciones ? Number((c.sumaSent / c.interacciones).toFixed(3)) : 0,
        reacciones_recibidas: c.reacciones_recibidas
      }))
      .sort((a, b) => b.interacciones - a.interacciones),
    por_dia_semana: completarDiasSemana(
      Array.from(mapaDiaSem.entries()).map(([dia_idx, total]) => ({ dia_idx, interacciones: total }))
    ),
    etiquetas: Array.from(mapaEtiq.entries())
      .map(([etiqueta, usos]) => ({ etiqueta, usos }))
      .sort((a, b) => b.usos - a.usos)
  };
}

function completarDiasSemana(filas) {
  const nombres = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const mapa = new Map(filas.map((f) => [Number(f.dia_idx), Number(f.interacciones || 0)]));
  return nombres.map((dia, idx) => ({
    dia_idx: idx,
    etiqueta: dia,
    interacciones: mapa.get(idx) || 0
  }));
}

async function obtenerRetencionYLideres() {
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();

    const [enRiesgo] = await pool.query(`
      SELECT u.id_usuario, u.alias, c.nombre AS canal, u.interes_principal,
             u.rango_edad, u.mensajes_30d, u.reacciones_30d, u.sentimiento_promedio,
             u.ultima_actividad, u.estatus, u.es_artista
      FROM usuario u
      INNER JOIN canal c ON c.id_canal = u.id_canal
      WHERE u.estatus = 'en_riesgo'
      ORDER BY u.sentimiento_promedio ASC, u.mensajes_30d DESC
      LIMIT 25
    `);

    const [lideres] = await pool.query(`
      SELECT u.id_usuario, u.alias, c.nombre AS canal, u.especie_fursona,
             u.interes_principal, u.es_artista, u.mensajes_30d, u.reacciones_30d,
             u.eventos_asistidos, u.comisiones_compradas, u.sentimiento_promedio,
             COUNT(i.id_interaccion) AS interacciones_registradas
      FROM usuario u
      INNER JOIN canal c ON c.id_canal = u.id_canal
      LEFT JOIN interaccion i ON i.id_usuario = u.id_usuario
      WHERE u.estatus = 'activo'
      GROUP BY u.id_usuario, u.alias, c.nombre, u.especie_fursona, u.interes_principal,
               u.es_artista, u.mensajes_30d, u.reacciones_30d, u.eventos_asistidos,
               u.comisiones_compradas, u.sentimiento_promedio
      ORDER BY interacciones_registradas DESC, (u.mensajes_30d + u.reacciones_30d) DESC
      LIMIT 20
    `);

    return {
      fuente: 'TiDB Cloud Starter (REST · SQL 3FN)',
      cohorte_en_riesgo: enRiesgo,
      lideres_comunidad: lideres
    };
  }

  const m = inicializarMemoriaLocal();
  const conteoInterPorUsuario = new Map();
  for (const it of m.interacciones.values()) {
    conteoInterPorUsuario.set(it.id_usuario, (conteoInterPorUsuario.get(it.id_usuario) || 0) + 1);
  }

  const usuarios = Array.from(m.usuarios.values());
  const enRiesgo = usuarios
    .filter((u) => u.estatus === 'en_riesgo')
    .sort((a, b) => a.sentimiento_promedio - b.sentimiento_promedio || b.mensajes_30d - a.mensajes_30d)
    .slice(0, 25)
    .map((u) => ({
      id_usuario: u.id_usuario,
      alias: u.alias,
      canal: u.plataforma_principal,
      interes_principal: u.interes_principal,
      rango_edad: u.rango_edad,
      mensajes_30d: u.mensajes_30d,
      reacciones_30d: u.reacciones_30d,
      sentimiento_promedio: u.sentimiento_promedio,
      ultima_actividad: u.ultima_actividad,
      estatus: u.estatus,
      es_artista: u.es_artista
    }));

  const lideres = usuarios
    .filter((u) => u.estatus === 'activo')
    .map((u) => ({
      id_usuario: u.id_usuario,
      alias: u.alias,
      canal: u.plataforma_principal,
      especie_fursona: u.especie_fursona,
      interes_principal: u.interes_principal,
      es_artista: u.es_artista,
      mensajes_30d: u.mensajes_30d,
      reacciones_30d: u.reacciones_30d,
      eventos_asistidos: u.eventos_asistidos,
      comisiones_compradas: u.comisiones_compradas,
      sentimiento_promedio: u.sentimiento_promedio,
      interacciones_registradas: conteoInterPorUsuario.get(u.id_usuario) || 0
    }))
    .sort(
      (a, b) =>
        b.interacciones_registradas - a.interacciones_registradas ||
        b.mensajes_30d + b.reacciones_30d - (a.mensajes_30d + a.reacciones_30d)
    )
    .slice(0, 20);

  return {
    fuente: 'TiDB Local (Dataset ETL)',
    cohorte_en_riesgo: enRiesgo,
    lideres_comunidad: lideres
  };
}

// Privacidad geográfica estricta:
// 1) SOLO usuarios con consentimiento_datos = 1
// 2) Agrupación k-anonimato >= 5 por ciudad (nunca coordenadas individuales)
async function obtenerGeografiaSegura() {
  const UMBRAL_GRUPO = 5;
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const [ciudades] = await pool.query(
      `SELECT
         pais,
         estado,
         ciudad,
         COUNT(*) AS miembros,
         SUM(CASE WHEN estatus = 'activo' THEN 1 ELSE 0 END) AS activos,
         SUM(CASE WHEN estatus = 'en_riesgo' THEN 1 ELSE 0 END) AS en_riesgo,
         SUM(CASE WHEN es_artista = 1 THEN 1 ELSE 0 END) AS artistas,
         SUM(eventos_asistidos) AS eventos_asistidos,
         ROUND(AVG(latitud), 4) AS latitud_centro,
         ROUND(AVG(longitud), 4) AS longitud_centro
       FROM usuario
       WHERE consentimiento_datos = 1
         AND ciudad IS NOT NULL
         AND latitud IS NOT NULL
         AND longitud IS NOT NULL
       GROUP BY pais, estado, ciudad
       HAVING COUNT(*) >= ?
       ORDER BY miembros DESC`,
      [UMBRAL_GRUPO]
    );

    const [paises] = await pool.query(
      `SELECT pais, COUNT(*) AS miembros
       FROM usuario
       WHERE consentimiento_datos = 1 AND pais IS NOT NULL
       GROUP BY pais
       HAVING COUNT(*) >= ?
       ORDER BY miembros DESC`,
      [UMBRAL_GRUPO]
    );

    return {
      fuente: 'TiDB Cloud Starter (REST · Privacidad con consentimiento)',
      umbral_minimo_grupo: UMBRAL_GRUPO,
      ciudades,
      paises
    };
  }

  const m = inicializarMemoriaLocal();
  const grupos = new Map();
  const paisesMap = new Map();

  for (const u of m.usuarios.values()) {
    if (Number(u.consentimiento_datos) !== 1) continue;
    if (u.pais) paisesMap.set(u.pais, (paisesMap.get(u.pais) || 0) + 1);
    if (!u.ciudad || u.latitud == null || u.longitud == null) continue;

    const clave = `${u.pais}|${u.estado}|${u.ciudad}`;
    const g = grupos.get(clave) || {
      pais: u.pais,
      estado: u.estado,
      ciudad: u.ciudad,
      miembros: 0,
      activos: 0,
      en_riesgo: 0,
      artistas: 0,
      eventos_asistidos: 0,
      sumLat: 0,
      sumLon: 0
    };
    g.miembros += 1;
    if (u.estatus === 'activo') g.activos += 1;
    if (u.estatus === 'en_riesgo') g.en_riesgo += 1;
    if (Number(u.es_artista) === 1) g.artistas += 1;
    g.eventos_asistidos += Number(u.eventos_asistidos) || 0;
    g.sumLat += Number(u.latitud);
    g.sumLon += Number(u.longitud);
    grupos.set(clave, g);
  }

  const ciudades = Array.from(grupos.values())
    .filter((g) => g.miembros >= UMBRAL_GRUPO)
    .map((g) => ({
      pais: g.pais,
      estado: g.estado,
      ciudad: g.ciudad,
      miembros: g.miembros,
      activos: g.activos,
      en_riesgo: g.en_riesgo,
      artistas: g.artistas,
      eventos_asistidos: g.eventos_asistidos,
      latitud_centro: Number((g.sumLat / g.miembros).toFixed(4)),
      longitud_centro: Number((g.sumLon / g.miembros).toFixed(4))
    }))
    .sort((a, b) => b.miembros - a.miembros);

  const paises = Array.from(paisesMap.entries())
    .filter(([, total]) => total >= UMBRAL_GRUPO)
    .map(([pais, miembros]) => ({ pais, miembros }))
    .sort((a, b) => b.miembros - a.miembros);

  return {
    fuente: 'TiDB Local (Privacidad con consentimiento)',
    umbral_minimo_grupo: UMBRAL_GRUPO,
    ciudades,
    paises
  };
}

// ============================================================================
// 5. CRUD TRANSACCIONAL DE INTERACCIONES (TiDB PRIMERO -> REDIS MULTI/EXEC + PUBSUB)
// ============================================================================
async function listarInteracciones({ limite = 30, tema = '', canal = '', tipo = '', q = '' } = {}) {
  const lim = Math.min(100, Math.max(1, Number(limite) || 30));

  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const filtros = [];
    const params = [];

    if (tema) {
      filtros.push('t.nombre = ?');
      params.push(tema.toLowerCase());
    }
    if (canal) {
      filtros.push('c.nombre = ?');
      params.push(canal.toLowerCase());
    }
    if (tipo) {
      filtros.push('i.tipo = ?');
      params.push(tipo.toLowerCase());
    }
    if (q) {
      filtros.push('(i.id_interaccion LIKE ? OR u.alias LIKE ? OR t.nombre LIKE ?)');
      const patron = `%${q}%`;
      params.push(patron, patron, patron);
    }

    const whereSql = filtros.length ? `WHERE ${filtros.join(' AND ')}` : '';
    const [filas] = await pool.query(
      `SELECT i.id_interaccion, i.id_usuario, u.alias, c.nombre AS canal, t.nombre AS tema,
              i.fecha_hora, i.tipo, i.longitud_texto, i.sentimiento, i.idioma,
              i.dispositivo, i.reacciones_recibidas
       FROM interaccion i
       INNER JOIN usuario u ON u.id_usuario = i.id_usuario
       INNER JOIN canal c ON c.id_canal = i.id_canal
       INNER JOIN tema t ON t.id_tema = i.id_tema
       ${whereSql}
       ORDER BY i.fecha_hora DESC, i.id_interaccion DESC
       LIMIT ?`,
      [...params, lim]
    );

    return { total_mostrado: filas.length, interacciones: filas };
  }

  const m = inicializarMemoriaLocal();
  let arr = Array.from(m.interacciones.values()).map((it) => {
    const u = m.usuarios.get(it.id_usuario);
    return {
      id_interaccion: it.id_interaccion,
      id_usuario: it.id_usuario,
      alias: u ? u.alias : it.id_usuario,
      canal: it.canal,
      tema: it.tema,
      fecha_hora: it.fecha_hora,
      tipo: it.tipo,
      longitud_texto: it.texto ? String(it.texto).length : null,
      sentimiento: Number(it.sentimiento),
      idioma: it.idioma,
      dispositivo: it.dispositivo,
      reacciones_recibidas: Number(it.reacciones_recibidas),
      etiquetas: it.etiquetas || []
    };
  });

  if (tema) arr = arr.filter((x) => x.tema === tema.toLowerCase());
  if (canal) arr = arr.filter((x) => x.canal === canal.toLowerCase());
  if (tipo) arr = arr.filter((x) => x.tipo === tipo.toLowerCase());
  if (q) {
    const ql = q.toLowerCase();
    arr = arr.filter(
      (x) =>
        x.id_interaccion.toLowerCase().includes(ql) ||
        x.alias.toLowerCase().includes(ql) ||
        x.tema.toLowerCase().includes(ql)
    );
  }

  arr.sort((a, b) => String(b.fecha_hora).localeCompare(String(a.fecha_hora)));
  const recorte = arr.slice(0, lim);
  return { total_mostrado: recorte.length, interacciones: recorte };
}

async function obtenerOCrearIdCatalogo(conn, tabla, colId, nombre) {
  const limpio = String(nombre).trim().toLowerCase();
  await conn.execute(`INSERT IGNORE INTO ${tabla} (nombre) VALUES (?)`, [limpio]);
  const [filas] = await conn.execute(`SELECT ${colId} AS id FROM ${tabla} WHERE nombre = ? LIMIT 1`, [limpio]);
  return filas[0].id;
}

async function generarSiguienteIdInteraccion(conn) {
  const [filas] = await conn.execute(
    `SELECT id_interaccion
     FROM interaccion
     WHERE id_interaccion LIKE 'I9%'
     ORDER BY id_interaccion DESC
     LIMIT 1
     FOR UPDATE`
  );
  if (!filas[0]) return 'I9000001';
  const num = parseInt(String(filas[0].id_interaccion).slice(1), 10) || 9000000;
  return 'I' + String(num + 1).padStart(7, '0');
}

async function crearInteraccion(datos) {
  const fechaSql = datos.fecha_hora
    ? new Date(datos.fecha_hora).toISOString().slice(0, 19).replace('T', ' ')
    : ahoraSqlUTC();
  const textoFinal = datos.tipo === 'reaccion' ? null : datos.texto;
  const sentimientoNum = Number(Number(datos.sentimiento).toFixed(2));
  const canalNorm = datos.canal.trim().toLowerCase();
  const temaNorm = datos.tema.trim().toLowerCase();
  const dispNorm = datos.dispositivo.trim().toLowerCase();
  const idiomaNorm = (datos.idioma || 'es').trim().toLowerCase();
  const etiquetasNorm = Array.from(
    new Set((datos.etiquetas || []).map((e) => e.trim().toLowerCase()).filter(Boolean))
  );

  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const conn = await pool.getConnection();
    let idInteraccion = datos.id_interaccion || null;
    let aliasUsuario = datos.id_usuario;

    try {
      await conn.beginTransaction();

      if (!idInteraccion) {
        idInteraccion = await generarSiguienteIdInteraccion(conn);
      }

      const idCanal = await obtenerOCrearIdCatalogo(conn, 'canal', 'id_canal', canalNorm);
      const idTema = await obtenerOCrearIdCatalogo(conn, 'tema', 'id_tema', temaNorm);

      await conn.execute(
        `INSERT INTO interaccion (
           id_interaccion, id_usuario, id_canal, id_tema, fecha_hora,
           tipo, texto, sentimiento, idioma, dispositivo, reacciones_recibidas
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          idInteraccion,
          datos.id_usuario,
          idCanal,
          idTema,
          fechaSql,
          datos.tipo,
          textoFinal,
          sentimientoNum,
          idiomaNorm,
          dispNorm,
          datos.reacciones_recibidas || 0
        ]
      );

      for (const et of etiquetasNorm) {
        const idEt = await obtenerOCrearIdCatalogo(conn, 'etiqueta', 'id_etiqueta', et);
        await conn.execute(
          'INSERT IGNORE INTO interaccion_etiqueta (id_interaccion, id_etiqueta) VALUES (?, ?)',
          [idInteraccion, idEt]
        );
      }

      const [[uRow]] = await conn.execute('SELECT alias FROM usuario WHERE id_usuario = ? LIMIT 1', [datos.id_usuario]);
      if (uRow) aliasUsuario = uRow.alias;

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      if (err && (err.errno === 1452 || String(err.code) === 'ER_NO_REFERENCED_ROW_2')) {
        const errorFk = new Error(
          `El usuario ${datos.id_usuario} no existe en el padrón oficial (rechazo de llave foránea en TiDB).`
        );
        errorFk.statusCode = 409;
        throw errorFk;
      }
      if (err && (err.errno === 1062 || String(err.code) === 'ER_DUP_ENTRY')) {
        const errorDup = new Error(`La interacción ${idInteraccion} ya existe en TiDB.`);
        errorDup.statusCode = 409;
        throw errorDup;
      }
      throw err;
    } finally {
      conn.release();
    }

    // SOLO tras COMMIT exitoso en TiDB -> pipeline MULTI/EXEC + PUBLISH en Upstash Redis
    try {
      const redis = obtenerRedisCmd();
      const clase = clasificarSentimiento(sentimientoNum);
      const celda = celdaDiaHoraUTC(fechaSql);
      const evento = {
        evento: 'creada',
        id_interaccion: idInteraccion,
        alias: aliasUsuario,
        canal: canalNorm,
        tema: temaNorm,
        tipo: datos.tipo,
        sentimiento: sentimientoNum,
        fecha_hora: fechaSql
      };

      const pipe = redis.multi();
      pipe.hincrby('kpi:totales', 'total', 1);
      pipe.hincrbyfloat('kpi:totales', 'suma_sentimiento', sentimientoNum);
      pipe.hincrby('kpi:totales', clase, 1);
      pipe.zincrby('zset:temas', 1, temaNorm);
      pipe.hincrby('heat:dia:hora', celda, 1);
      pipe.publish('interacciones', JSON.stringify(evento));
      await pipe.exec();
    } catch (errRedis) {
      console.error('[Redis] Falló actualización post-COMMIT; ejecutar reconstrucción:', errRedis.message);
    }

    return {
      id_interaccion: idInteraccion,
      id_usuario: datos.id_usuario,
      alias: aliasUsuario,
      canal: canalNorm,
      tema: temaNorm,
      tipo: datos.tipo,
      sentimiento: sentimientoNum,
      idioma: idiomaNorm,
      dispositivo: dispNorm,
      reacciones_recibidas: datos.reacciones_recibidas || 0,
      etiquetas: etiquetasNorm,
      fecha_hora: fechaSql
    };
  }

  // Modo local (respeta exactamente la misma llave foránea y regla Redis)
  const m = inicializarMemoriaLocal();
  const usuarioExiste = m.usuarios.get(datos.id_usuario);
  if (!usuarioExiste) {
    const errorFk = new Error(
      `El usuario ${datos.id_usuario} no existe en el padrón oficial (rechazo de llave foránea).`
    );
    errorFk.statusCode = 409;
    throw errorFk;
  }

  let idInter = datos.id_interaccion;
  if (!idInter) {
    m.secuenciaPost += 1;
    idInter = 'I' + String(m.secuenciaPost).padStart(7, '0');
  } else if (m.interacciones.has(idInter)) {
    const errorDup = new Error(`La interacción ${idInter} ya existe.`);
    errorDup.statusCode = 409;
    throw errorDup;
  }

  const nueva = {
    id_interaccion: idInter,
    id_usuario: datos.id_usuario,
    canal: canalNorm,
    tema: temaNorm,
    fecha_hora: fechaSql,
    tipo: datos.tipo,
    texto: textoFinal,
    sentimiento: sentimientoNum,
    idioma: idiomaNorm,
    dispositivo: dispNorm,
    reacciones_recibidas: datos.reacciones_recibidas || 0,
    etiquetas: etiquetasNorm
  };

  m.interacciones.set(idInter, nueva);
  recalcularRedisMemoria();

  const evento = {
    evento: 'creada',
    id_interaccion: idInter,
    alias: usuarioExiste.alias,
    canal: canalNorm,
    tema: temaNorm,
    tipo: datos.tipo,
    sentimiento: sentimientoNum,
    fecha_hora: fechaSql
  };
  busEventosLocal.emit('interacciones', evento);

  return { ...nueva, alias: usuarioExiste.alias };
}

async function modificarInteraccion(idInteraccion, cambios) {
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const conn = await pool.getConnection();
    let previa = null;
    let actualizada = null;

    try {
      await conn.beginTransaction();

      const [filasPrev] = await conn.execute(
        `SELECT i.id_interaccion, i.id_usuario, u.alias, c.nombre AS canal, t.nombre AS tema,
                i.fecha_hora, i.tipo, i.texto, i.sentimiento, i.idioma,
                i.dispositivo, i.reacciones_recibidas
         FROM interaccion i
         INNER JOIN usuario u ON u.id_usuario = i.id_usuario
         INNER JOIN canal c ON c.id_canal = i.id_canal
         INNER JOIN tema t ON t.id_tema = i.id_tema
         WHERE i.id_interaccion = ?
         FOR UPDATE`,
        [idInteraccion]
      );

      if (!filasPrev[0]) {
        const err404 = new Error(`No existe la interacción ${idInteraccion}.`);
        err404.statusCode = 404;
        throw err404;
      }
      previa = filasPrev[0];

      const nuevoTipo = cambios.tipo || previa.tipo;
      const nuevoTexto =
        nuevoTipo === 'reaccion'
          ? null
          : cambios.texto !== undefined
            ? cambios.texto
            : previa.texto;

      if (nuevoTipo !== 'reaccion' && (!nuevoTexto || !String(nuevoTexto).trim())) {
        const errVal = new Error('El texto solo puede quedar vacío cuando el tipo es "reaccion".');
        errVal.statusCode = 400;
        throw errVal;
      }

      const nuevoCanal = (cambios.canal || previa.canal).trim().toLowerCase();
      const nuevoTema = (cambios.tema || previa.tema).trim().toLowerCase();
      const nuevoSent =
        cambios.sentimiento !== undefined
          ? Number(Number(cambios.sentimiento).toFixed(2))
          : Number(previa.sentimiento);
      const nuevoDisp = (cambios.dispositivo || previa.dispositivo).trim().toLowerCase();
      const nuevasReac =
        cambios.reacciones_recibidas !== undefined
          ? Number(cambios.reacciones_recibidas)
          : Number(previa.reacciones_recibidas);

      const idCanal = await obtenerOCrearIdCatalogo(conn, 'canal', 'id_canal', nuevoCanal);
      const idTema = await obtenerOCrearIdCatalogo(conn, 'tema', 'id_tema', nuevoTema);

      await conn.execute(
        `UPDATE interaccion
         SET id_canal = ?, id_tema = ?, tipo = ?, texto = ?,
             sentimiento = ?, dispositivo = ?, reacciones_recibidas = ?
         WHERE id_interaccion = ?`,
        [idCanal, idTema, nuevoTipo, nuevoTexto, nuevoSent, nuevoDisp, nuevasReac, idInteraccion]
      );

      if (Array.isArray(cambios.etiquetas)) {
        await conn.execute('DELETE FROM interaccion_etiqueta WHERE id_interaccion = ?', [idInteraccion]);
        const unicas = Array.from(new Set(cambios.etiquetas.map((e) => e.trim().toLowerCase()).filter(Boolean)));
        for (const et of unicas) {
          const idEt = await obtenerOCrearIdCatalogo(conn, 'etiqueta', 'id_etiqueta', et);
          await conn.execute(
            'INSERT IGNORE INTO interaccion_etiqueta (id_interaccion, id_etiqueta) VALUES (?, ?)',
            [idInteraccion, idEt]
          );
        }
      }

      await conn.commit();

      actualizada = {
        id_interaccion: idInteraccion,
        id_usuario: previa.id_usuario,
        alias: previa.alias,
        canal: nuevoCanal,
        tema: nuevoTema,
        tipo: nuevoTipo,
        sentimiento: nuevoSent,
        dispositivo: nuevoDisp,
        reacciones_recibidas: nuevasReac,
        fecha_hora: previa.fecha_hora
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    // Ajustar diferencias exactas en Redis con pipeline MULTI/EXEC + PUBLISH
    try {
      const redis = obtenerRedisCmd();
      const deltaSent = Number((actualizada.sentimiento - Number(previa.sentimiento)).toFixed(4));
      const claseAntes = clasificarSentimiento(previa.sentimiento);
      const claseDespues = clasificarSentimiento(actualizada.sentimiento);

      const evento = {
        evento: 'modificada',
        id_interaccion: idInteraccion,
        alias: actualizada.alias,
        canal: actualizada.canal,
        tema: actualizada.tema,
        tipo: actualizada.tipo,
        sentimiento: actualizada.sentimiento,
        fecha_hora: actualizada.fecha_hora
      };

      const pipe = redis.multi();
      if (deltaSent !== 0) {
        pipe.hincrbyfloat('kpi:totales', 'suma_sentimiento', deltaSent);
      }
      if (claseAntes !== claseDespues) {
        pipe.hincrby('kpi:totales', claseAntes, -1);
        pipe.hincrby('kpi:totales', claseDespues, 1);
      }
      if (previa.tema !== actualizada.tema) {
        pipe.zincrby('zset:temas', -1, previa.tema);
        pipe.zincrby('zset:temas', 1, actualizada.tema);
      }
      pipe.publish('interacciones', JSON.stringify(evento));
      await pipe.exec();
    } catch (errRedis) {
      console.error('[Redis] Falló actualización PUT post-COMMIT:', errRedis.message);
    }

    return actualizada;
  }

  // Modo local
  const m = inicializarMemoriaLocal();
  const prev = m.interacciones.get(idInteraccion);
  if (!prev) {
    const err404 = new Error(`No existe la interacción ${idInteraccion}.`);
    err404.statusCode = 404;
    throw err404;
  }

  const nuevoTipo = cambios.tipo || prev.tipo;
  const nuevoTexto =
    nuevoTipo === 'reaccion'
      ? null
      : cambios.texto !== undefined
        ? cambios.texto
        : prev.texto;

  if (nuevoTipo !== 'reaccion' && (!nuevoTexto || !String(nuevoTexto).trim())) {
    const errVal = new Error('El texto solo puede quedar vacío cuando el tipo es "reaccion".');
    errVal.statusCode = 400;
    throw errVal;
  }

  const nuevoReg = {
    ...prev,
    canal: cambios.canal ? cambios.canal.trim().toLowerCase() : prev.canal,
    tema: cambios.tema ? cambios.tema.trim().toLowerCase() : prev.tema,
    tipo: nuevoTipo,
    texto: nuevoTexto,
    sentimiento:
      cambios.sentimiento !== undefined
        ? Number(Number(cambios.sentimiento).toFixed(2))
        : prev.sentimiento,
    dispositivo: cambios.dispositivo ? cambios.dispositivo.trim().toLowerCase() : prev.dispositivo,
    reacciones_recibidas:
      cambios.reacciones_recibidas !== undefined
        ? Number(cambios.reacciones_recibidas)
        : prev.reacciones_recibidas,
    etiquetas: Array.isArray(cambios.etiquetas)
      ? Array.from(new Set(cambios.etiquetas.map((e) => e.trim().toLowerCase()).filter(Boolean)))
      : prev.etiquetas
  };

  m.interacciones.set(idInteraccion, nuevoReg);
  recalcularRedisMemoria();

  const u = m.usuarios.get(nuevoReg.id_usuario);
  const alias = u ? u.alias : nuevoReg.id_usuario;
  const evento = {
    evento: 'modificada',
    id_interaccion: idInteraccion,
    alias,
    canal: nuevoReg.canal,
    tema: nuevoReg.tema,
    tipo: nuevoReg.tipo,
    sentimiento: nuevoReg.sentimiento,
    fecha_hora: nuevoReg.fecha_hora
  };
  busEventosLocal.emit('interacciones', evento);

  return { ...nuevoReg, alias };
}

async function eliminarInteraccion(idInteraccion) {
  if (config.modoNube) {
    const pool = obtenerPoolTiDB();
    const conn = await pool.getConnection();
    let eliminada = null;

    try {
      await conn.beginTransaction();

      const [filas] = await conn.execute(
        `SELECT i.id_interaccion, i.id_usuario, u.alias, c.nombre AS canal, t.nombre AS tema,
                i.fecha_hora, i.tipo, i.sentimiento
         FROM interaccion i
         INNER JOIN usuario u ON u.id_usuario = i.id_usuario
         INNER JOIN canal c ON c.id_canal = i.id_canal
         INNER JOIN tema t ON t.id_tema = i.id_tema
         WHERE i.id_interaccion = ?
         FOR UPDATE`,
        [idInteraccion]
      );

      if (!filas[0]) {
        const err404 = new Error(`No existe la interacción ${idInteraccion}.`);
        err404.statusCode = 404;
        throw err404;
      }
      eliminada = filas[0];

      await conn.execute('DELETE FROM interaccion WHERE id_interaccion = ?', [idInteraccion]);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    // Restar de los contadores en Redis con MULTI/EXEC + PUBLISH
    try {
      const redis = obtenerRedisCmd();
      const sent = Number(eliminada.sentimiento) || 0;
      const clase = clasificarSentimiento(sent);
      const celda = celdaDiaHoraUTC(eliminada.fecha_hora);
      const evento = {
        evento: 'eliminada',
        id_interaccion: idInteraccion,
        alias: eliminada.alias,
        canal: eliminada.canal,
        tema: eliminada.tema,
        tipo: eliminada.tipo,
        sentimiento: sent,
        fecha_hora: eliminada.fecha_hora
      };

      const pipe = redis.multi();
      pipe.hincrby('kpi:totales', 'total', -1);
      pipe.hincrbyfloat('kpi:totales', 'suma_sentimiento', -sent);
      pipe.hincrby('kpi:totales', clase, -1);
      pipe.zincrby('zset:temas', -1, eliminada.tema);
      pipe.hincrby('heat:dia:hora', celda, -1);
      pipe.publish('interacciones', JSON.stringify(evento));
      await pipe.exec();
    } catch (errRedis) {
      console.error('[Redis] Falló actualización DELETE post-COMMIT:', errRedis.message);
    }

    return {
      eliminada: true,
      id_interaccion: idInteraccion,
      tema_anterior: eliminada.tema,
      sentimiento_anterior: Number(eliminada.sentimiento)
    };
  }

  // Modo local
  const m = inicializarMemoriaLocal();
  const prev = m.interacciones.get(idInteraccion);
  if (!prev) {
    const err404 = new Error(`No existe la interacción ${idInteraccion}.`);
    err404.statusCode = 404;
    throw err404;
  }
  const u = m.usuarios.get(prev.id_usuario);
  m.interacciones.delete(idInteraccion);
  recalcularRedisMemoria();

  const evento = {
    evento: 'eliminada',
    id_interaccion: idInteraccion,
    alias: u ? u.alias : prev.id_usuario,
    canal: prev.canal,
    tema: prev.tema,
    tipo: prev.tipo,
    sentimiento: prev.sentimiento,
    fecha_hora: prev.fecha_hora
  };
  busEventosLocal.emit('interacciones', evento);

  return {
    eliminada: true,
    id_interaccion: idInteraccion,
    tema_anterior: prev.tema,
    sentimiento_anterior: prev.sentimiento
  };
}

module.exports = {
  busEventosLocal,
  clasificarSentimiento,
  buscarAdministrador,
  buscarAdministradorPorId,
  revocarTokenJti,
  estaRevocadoJti,
  obtenerEstadoSalud,
  obtenerMetricasEnVivo,
  reconstruirRedisDesdeTiDB,
  obtenerResumenHistorico,
  obtenerDemografia,
  obtenerActividadHistorica,
  obtenerRetencionYLideres,
  obtenerGeografiaSegura,
  listarInteracciones,
  crearInteraccion,
  modificarInteraccion,
  eliminarInteraccion
};
