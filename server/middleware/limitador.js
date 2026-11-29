const rateLimit = require('express-rate-limit');

// 1. Escudo anti-rafaga (cortafuegos contra inundacion rapida de peticiones por IP)
const limitadorRafaga = rateLimit({
  windowMs: 10 * 1000, // ventana corta de 10 segundos
  max: 45, // maximo 45 peticiones en 10s por IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Tráfico inusual detectado (ráfaga excesiva). Espere unos segundos antes de reintentar.',
    detalles: []
  }
});

// 2. Limitador sostenido general para toda la API
const limitadorGeneral = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minuto
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Límite de peticiones por minuto excedido. Por favor reduzca la frecuencia.',
    detalles: []
  }
});

// 3. Limitador estricto para intentos de autenticacion por IP
const limitadorLogin = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 10, // maximo 10 intentos por IP cada 15 min
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true, // inicios de sesion legitimos no consumen cuota de bloqueo
  message: {
    error: 'Demasiados intentos fallidos de inicio de sesión desde esta red. Intente nuevamente en 15 minutos.',
    detalles: []
  }
});

// 4. Limitador dedicado para operaciones de escritura (POST / PUT / DELETE)
const limitadorEscritura = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutos
  max: 35,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Límite de operaciones de escritura alcanzado. Espere unos minutos para continuar.',
    detalles: []
  }
});

// 5. Proteccion contra fuerza bruta distribuida por cuenta (independiente de la IP)
const intentosPorCuenta = new Map();
const MAX_FALLOS_CUENTA = 5;
const VENTANA_BLOQUEO_MS = 10 * 60 * 1000; // 10 minutos
const MAX_CUENTAS_RASTREADAS = 2000;

function limpiarMapaCuentas(ahora) {
  if (intentosPorCuenta.size <= MAX_CUENTAS_RASTREADAS) return;
  for (const [clave, reg] of intentosPorCuenta.entries()) {
    if (ahora > reg.expiraEn) intentosPorCuenta.delete(clave);
  }
  if (intentosPorCuenta.size > MAX_CUENTAS_RASTREADAS) {
    const primeraClave = intentosPorCuenta.keys().next().value;
    if (primeraClave) intentosPorCuenta.delete(primeraClave);
  }
}

function verificarBloqueoCuenta(identificador) {
  const clave = String(identificador || '').trim().toLowerCase().slice(0, 120);
  if (!clave) return { bloqueada: false, segundosRestantes: 0 };

  const ahora = Date.now();
  const reg = intentosPorCuenta.get(clave);
  if (!reg) return { bloqueada: false, segundosRestantes: 0 };

  if (ahora > reg.expiraEn) {
    intentosPorCuenta.delete(clave);
    return { bloqueada: false, segundosRestantes: 0 };
  }

  if (reg.fallos >= MAX_FALLOS_CUENTA) {
    return {
      bloqueada: true,
      segundosRestantes: Math.max(1, Math.ceil((reg.expiraEn - ahora) / 1000))
    };
  }
  return { bloqueada: false, segundosRestantes: 0 };
}

function registrarFalloCuenta(identificador) {
  const clave = String(identificador || '').trim().toLowerCase().slice(0, 120);
  if (!clave) return;
  const ahora = Date.now();
  limpiarMapaCuentas(ahora);

  const actual = intentosPorCuenta.get(clave);
  if (!actual || ahora > actual.expiraEn) {
    intentosPorCuenta.set(clave, { fallos: 1, expiraEn: ahora + VENTANA_BLOQUEO_MS });
  } else {
    actual.fallos += 1;
    actual.expiraEn = ahora + VENTANA_BLOQUEO_MS;
  }
}

function limpiarFallosCuenta(identificador) {
  const clave = String(identificador || '').trim().toLowerCase().slice(0, 120);
  if (clave) intentosPorCuenta.delete(clave);
}

module.exports = {
  limitadorRafaga,
  limitadorGeneral,
  limitadorLogin,
  limitadorEscritura,
  verificarBloqueoCuenta,
  registrarFalloCuenta,
  limpiarFallosCuenta
};
