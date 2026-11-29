const express = require('express');
const router = express.Router();
const { z } = require('zod');
const { verificarJWT, verificarRol } = require('../middleware/auth');
const { validar } = require('../middleware/validar');
const { limitadorEscritura } = require('../middleware/limitador');
const {
  listarInteracciones,
  crearInteraccion,
  modificarInteraccion,
  eliminarInteraccion
} = require('../services/almacenHibrido');

router.use(verificarJWT);

const TIPOS_PERMITIDOS = ['mensaje', 'comentario', 'reaccion', 'respuesta_encuesta', 'rsvp_evento'];

const crearSchema = z
  .object({
    id_interaccion: z
      .string()
      .trim()
      .regex(/^I\d{7}$/, 'id_interaccion debe tener el formato I0000000')
      .optional(),
    id_usuario: z
      .string()
      .trim()
      .regex(/^U\d{6}$/, 'id_usuario debe tener el formato U000000 (ej. U000001)'),
    canal: z.string().trim().min(2).max(30),
    tema: z.string().trim().min(2).max(40),
    tipo: z.enum(TIPOS_PERMITIDOS),
    texto: z.string().trim().max(500).nullable().optional(),
    sentimiento: z.number().min(-1).max(1),
    idioma: z.string().trim().length(2).default('es').optional(),
    dispositivo: z.string().trim().min(2).max(20).default('web'),
    reacciones_recibidas: z.number().int().min(0).max(30000).default(0).optional(),
    etiquetas: z.array(z.string().trim().min(1).max(30)).max(7).optional(),
    fecha_hora: z.string().datetime().optional()
  })
  .refine((d) => d.tipo === 'reaccion' || (d.texto && d.texto.trim().length > 0), {
    message: 'El campo texto solo puede quedar vacío cuando el tipo es "reaccion"',
    path: ['texto']
  });

const actualizarSchema = z
  .object({
    canal: z.string().trim().min(2).max(30).optional(),
    tema: z.string().trim().min(2).max(40).optional(),
    tipo: z.enum(TIPOS_PERMITIDOS).optional(),
    texto: z.string().trim().max(500).nullable().optional(),
    sentimiento: z.number().min(-1).max(1).optional(),
    dispositivo: z.string().trim().min(2).max(20).optional(),
    reacciones_recibidas: z.number().int().min(0).max(30000).optional(),
    etiquetas: z.array(z.string().trim().min(1).max(30)).max(7).optional()
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'Debe enviar al menos un campo a modificar'
  });

const paramIdSchema = z.object({
  id: z.string().trim().regex(/^I\d{7}$/, 'Identificador de interacción inválido')
});

// Endpoint #11: GET /api/interacciones (TiDB SQL: listado filtrable sin datos privados)
router.get('/', async (req, res, next) => {
  try {
    const data = await listarInteracciones({
      limite: req.query.limite,
      tema: req.query.tema,
      canal: req.query.canal,
      tipo: req.query.tipo,
      q: req.query.q
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Endpoint #12: POST /api/interacciones (TiDB transaccional -> Redis MULTI/EXEC + PUBLISH)
router.post(
  '/',
  verificarRol(['admin', 'docente']),
  limitadorEscritura,
  validar(crearSchema),
  async (req, res, next) => {
    try {
      const creada = await crearInteraccion(req.body);
      res.status(201).json({
        mensaje: 'Interacción guardada en TiDB y difundida en tiempo real por Redis',
        interaccion: creada
      });
    } catch (err) {
      next(err);
    }
  }
);

// Endpoint #13: PUT /api/interacciones/:id (TiDB transaccional -> ajuste diferencial en Redis)
router.put(
  '/:id',
  verificarRol(['admin', 'docente']),
  limitadorEscritura,
  validar(paramIdSchema, 'params'),
  validar(actualizarSchema),
  async (req, res, next) => {
    try {
      const actualizada = await modificarInteraccion(req.params.id, req.body);
      res.json({
        mensaje: 'Interacción modificada en TiDB y contadores actualizados en Redis',
        interaccion: actualizada
      });
    } catch (err) {
      next(err);
    }
  }
);

// Endpoint #14: DELETE /api/interacciones/:id (TiDB transaccional -> resta en Redis)
router.delete(
  '/:id',
  verificarRol(['admin', 'docente']),
  limitadorEscritura,
  validar(paramIdSchema, 'params'),
  async (req, res, next) => {
    try {
      const resultado = await eliminarInteraccion(req.params.id);
      res.json({
        mensaje: 'Interacción eliminada de TiDB y descontada de Redis',
        ...resultado
      });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
