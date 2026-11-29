const config = require('../config');
const { obtenerRedisSub } = require('../db/redis');
const { busEventosLocal, obtenerMetricasEnVivo } = require('./almacenHibrido');

let ioInstancia = null;
let suscrito = false;

async function emitirPulsoATodos(eventoDetalle) {
  if (!ioInstancia) return;
  try {
    const foto = await obtenerMetricasEnVivo();
    ioInstancia.emit('pulso:actualizado', {
      evento: eventoDetalle || { evento: 'actualizacion' },
      ...foto
    });
  } catch (err) {
    console.error('[TiempoReal] Error al emitir pulso:', err.message);
  }
}

async function inicializarTiempoReal(io) {
  ioInstancia = io;

  io.on('connection', async (socket) => {
    try {
      const inicial = await obtenerMetricasEnVivo();
      socket.emit('pulso:inicial', inicial);
    } catch (err) {
      console.error('[Socket.IO] Error enviando pulso inicial:', err.message);
    }
  });

  if (suscrito) return;
  suscrito = true;

  if (config.modoNube) {
    const sub = obtenerRedisSub();
    await sub.subscribe('interacciones');
    console.log('[Pub/Sub] Suscrito al canal "interacciones" en Upstash Redis');

    sub.on('message', (canal, mensajeCrudo) => {
      if (canal !== 'interacciones') return;
      let detalle = { evento: 'cambio' };
      try {
        detalle = JSON.parse(mensajeCrudo);
      } catch (_) {}
      emitirPulsoATodos(detalle);
    });
  } else {
    busEventosLocal.on('interacciones', (detalle) => {
      emitirPulsoATodos(detalle);
    });
  }
}

module.exports = {
  inicializarTiempoReal,
  emitirPulsoATodos
};
