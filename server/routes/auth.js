const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const config = require('../config');
const { validar } = require('../middleware/validar');
const {
  limitadorLogin,
  verificarBloqueoCuenta,
  registrarFalloCuenta,
  limpiarFallosCuenta
} = require('../middleware/limitador');
const { verificarJWT } = require('../middleware/auth');
const {
  buscarAdministrador,
  buscarAdministradorPorId,
  revocarTokenJti
} = require('../services/almacenHibrido');

const HASH_MITIGACION_TIMING = bcrypt.hashSync('Mitigacion_Timing_Community360_Uziel_2026!', 10);
const MENSAJE_CREDENCIALES_INVALIDAS = 'Credenciales inválidas. Verifique sus datos e intente nuevamente.';

const loginSchema = z.object({
  usuario: z
    .string()
    .trim()
    .min(1, 'Debe ingresar su usuario o correo electrónico')
    .max(120, 'El identificador excede la longitud máxima permitida')
    .refine((v) => !v.includes('\0'), 'Caracteres inválidos detectados'),
  password: z
    .string()
    .min(1, 'Debe ingresar su contraseña')
    .max(72, 'La contraseña excede la longitud máxima permitida (72 caracteres)')
    .refine((v) => !v.includes('\0'), 'Caracteres inválidos detectados')
});

// Endpoint #2: POST /api/auth/login (TiDB: tabla administrador; emite JWT con jti)
router.post('/login', limitadorLogin, validar(loginSchema), async (req, res, next) => {
  try {
    const { usuario, password } = req.body;
    const identificador = usuario.replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ').trim().toLowerCase();

    const estadoBloqueo = verificarBloqueoCuenta(identificador);
    if (estadoBloqueo.bloqueada) {
      res.setHeader('Retry-After', String(estadoBloqueo.segundosRestantes));
      return res.status(429).json({
        error: 'Cuenta protegida temporalmente tras múltiples intentos fallidos. Intente en unos minutos.',
        detalles: []
      });
    }

    const cuenta = await buscarAdministrador(identificador);
    const hashObjetivo = cuenta ? cuenta.password_hash : HASH_MITIGACION_TIMING;
    let coincide = await bcrypt.compare(password, hashObjetivo);

    const passwordLimpia = password.replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ').trim();
    if (!coincide && cuenta && passwordLimpia && passwordLimpia !== password) {
      coincide = await bcrypt.compare(passwordLimpia, hashObjetivo);
    }

    if (!cuenta || !coincide) {
      registrarFalloCuenta(identificador);
      return res.status(401).json({
        error: MENSAJE_CREDENCIALES_INVALIDAS,
        detalles: []
      });
    }

    limpiarFallosCuenta(identificador);

    const jti = crypto.randomUUID();
    const payload = {
      id_admin: cuenta.id_admin,
      usuario: cuenta.usuario,
      correo: cuenta.correo || null,
      rol: cuenta.rol,
      jti
    };

    const token = jwt.sign(payload, config.jwtSecret, {
      algorithm: 'HS256',
      expiresIn: config.jwtExpira
    });

    res.json({
      token,
      expira_en: config.jwtExpira,
      usuario: {
        id_admin: cuenta.id_admin,
        usuario: cuenta.usuario,
        correo: cuenta.correo || null,
        rol: cuenta.rol
      }
    });
  } catch (err) {
    next(err);
  }
});

// Endpoint #3: POST /api/auth/logout (Redis: guarda revoked:{jti} con TTL hasta el vencimiento)
router.post('/logout', verificarJWT, async (req, res, next) => {
  try {
    const ahoraSeg = Math.floor(Date.now() / 1000);
    const ttlRestante = req.cuenta.exp ? Math.max(1, req.cuenta.exp - ahoraSeg) : 8 * 3600;
    await revocarTokenJti(req.cuenta.jti, ttlRestante);
    res.json({
      cerrada: true,
      mensaje: 'Sesión cerrada y token revocado en Redis'
    });
  } catch (err) {
    next(err);
  }
});

// Endpoint #4: GET /api/auth/me (TiDB: verifica sesión activa)
router.get('/me', verificarJWT, async (req, res, next) => {
  try {
    const cuenta = await buscarAdministradorPorId(req.cuenta.id_admin);
    if (!cuenta) {
      return res.status(401).json({ error: 'Cuenta no disponible', detalles: [] });
    }
    res.json({ usuario: cuenta });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
