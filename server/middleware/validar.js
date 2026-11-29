function validar(schema, origen = 'body') {
  return (req, res, next) => {
    const data = origen === 'query' ? req.query : (origen === 'params' ? req.params : req.body);
    const resultado = schema.safeParse(data);
    if (!resultado.success) {
      const detalles = resultado.error.errors.map(err => ({
        campo: err.path.join('.'),
        mensaje: err.message
      }));
      return res.status(400).json({
        error: 'Datos de entrada invalidos segun las reglas de negocio',
        detalles
      });
    }
    if (origen === 'body') req.body = resultado.data;
    else if (origen === 'query') req.query = resultado.data;
    else if (origen === 'params') req.params = resultado.data;
    next();
  };
}

module.exports = { validar };
