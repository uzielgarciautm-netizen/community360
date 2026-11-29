const express = require('express');
const router = express.Router();
const { verificarJWT } = require('../middleware/auth');
const {
  obtenerMetricasEnVivo,
  obtenerResumenHistorico,
  obtenerDemografia,
  obtenerActividadHistorica,
  obtenerRetencionYLideres,
  obtenerGeografiaSegura
} = require('../services/almacenHibrido');

router.use(verificarJWT);

// Endpoint #5: GET /api/metricas/vivo (Upstash Redis: kpi:totales, zset:temas, heat:dia:hora)
router.get('/vivo', async (req, res, next) => {
  try {
    const data = await obtenerMetricasEnVivo();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Endpoint #6: GET /api/metricas/resumen (TiDB SQL: padrón por estatus, consentimiento y bitácora ETL)
router.get('/resumen', async (req, res, next) => {
  try {
    const data = await obtenerResumenHistorico();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Endpoint #7: GET /api/metricas/demografia (TiDB SQL: edad, especie, interés, canal y dispositivos)
router.get('/demografia', async (req, res, next) => {
  try {
    const data = await obtenerDemografia();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Endpoint #8: GET /api/metricas/actividad (TiDB SQL: serie diaria, canales, días de semana y etiquetas)
router.get('/actividad', async (req, res, next) => {
  try {
    const data = await obtenerActividadHistorica();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Endpoint #9: GET /api/metricas/retencion (TiDB SQL: cohorte en riesgo y líderes activos)
router.get('/retencion', async (req, res, next) => {
  try {
    const data = await obtenerRetencionYLideres();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Endpoint #10: GET /api/metricas/geografia (TiDB SQL: ciudades solo con consentimiento y grupos >= 5)
router.get('/geografia', async (req, res, next) => {
  try {
    const data = await obtenerGeografiaSegura();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
