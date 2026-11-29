const express = require('express');
const router = express.Router();
const { obtenerEstadoSalud } = require('../services/almacenHibrido');

// Endpoint #1: GET /api/salud (público: despierta el host y verifica TiDB + Upstash Redis)
router.get('/salud', async (req, res, next) => {
  try {
    const salud = await obtenerEstadoSalud();
    res.json(salud);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
