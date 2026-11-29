const jwt = require('jsonwebtoken');
const config = require('../config');
const { estaRevocadoJti } = require('../services/almacenHibrido');

const OPCIONES_JWT = { algorithms: ['HS256'] };

async function extraerYValidarToken(tokenCrudo) {
  if (typeof tokenCrudo !== 'string' || tokenCrudo.length < 16 || tokenCrudo.length > 2048) {
    const err = new Error('Formato de token inválido');
    err.name = 'JsonWebTokenError';
    throw err;
  }

  const decodificado = jwt.verify(tokenCrudo, config.jwtSecret, OPCIONES_JWT);
  if (
    !decodificado ||
    typeof decodificado !== 'object' ||
    !decodificado.id_admin ||
    typeof decodificado.rol !== 'string' ||
    !decodificado.jti
  ) {
    const err = new Error('Estructura de claims JWT incompleta');
    err.name = 'JsonWebTokenError';
    throw err;
  }

  // Verificar en Redis si la sesión fue cerrada explícitamente (revoked:{jti})
  const revocado = await estaRevocadoJti(decodificado.jti);
  if (revocado) {
    const err = new Error('Esta sesión ya fue cerrada');
    err.name = 'SessionRevokedError';
    throw err;
  }

  return decodificado;
}

async function verificarJWT(req, res, next) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'Acceso no autorizado. Debe incluir el token Bearer',
      detalles: []
    });
  }

  const partes = authHeader.trim().split(/\s+/);
  if (partes.length !== 2) {
    return res.status(401).json({ error: 'Formato de cabecera Authorization inválido', detalles: [] });
  }

  try {
    req.cuenta = await extraerYValidarToken(partes[1]);
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'La sesión ha expirado. Inicie sesión nuevamente', detalles: [] });
    }
    if (err.name === 'SessionRevokedError') {
      return res.status(401).json({ error: 'Sesión revocada por cierre de sesión', detalles: [] });
    }
    return res.status(401).json({ error: 'Token inválido o adulterado', detalles: [] });
  }
}

function verificarRol(rolesPermitidos = ['admin', 'docente']) {
  return (req, res, next) => {
    if (!req.cuenta || !rolesPermitidos.includes(req.cuenta.rol)) {
      return res.status(403).json({ error: 'Permisos insuficientes para realizar esta operación', detalles: [] });
    }
    next();
  };
}

async function socketAuth(socket, next) {
  const headerAuth = socket.handshake.headers?.authorization;
  const tokenHeader =
    typeof headerAuth === 'string' && headerAuth.startsWith('Bearer ')
      ? headerAuth.slice(7).trim()
      : null;
  const token = socket.handshake.auth?.token || tokenHeader;

  if (!token) {
    return next(new Error('Autenticación JWT requerida para WebSocket'));
  }

  try {
    socket.cuenta = await extraerYValidarToken(token);
    next();
  } catch (_) {
    return next(new Error('Token JWT inválido o revocado para WebSocket'));
  }
}

module.exports = { verificarJWT, verificarRol, socketAuth };
