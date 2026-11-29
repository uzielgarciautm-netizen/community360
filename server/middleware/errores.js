function manejadorErrores(err, req, res, next) {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'El cuerpo de la solicitud excede el límite máximo permitido (32 KB)',
      detalles: []
    });
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      error: 'El cuerpo JSON enviado tiene un formato sintáctico inválido',
      detalles: []
    });
  }

  console.error(`[Error en ${req.method} ${req.originalUrl}]`, err?.message || 'Error desconocido');

  const codigo = err.statusCode || (err.status && Number.isInteger(err.status) ? err.status : 500);
  const estadoHttp = codigo >= 400 && codigo < 600 ? codigo : 500;

  // Nunca exponer trazas ni detalles internos de TiDB o Redis en errores 500
  const mensajeSeguro = estadoHttp >= 500
    ? (err.publicMessage || 'Error interno del servidor al procesar la solicitud')
    : (err.publicMessage || err.message || 'Solicitud inválida');

  res.status(estadoHttp).json({
    error: mensajeSeguro,
    detalles: Array.isArray(err.detalles) ? err.detalles : []
  });
}

module.exports = manejadorErrores;
