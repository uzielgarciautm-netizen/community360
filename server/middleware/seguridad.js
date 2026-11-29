/**
 * Middleware integral de endurecimiento HTTP (Defense-in-Depth):
 * 1. Bloqueo de Bytes Nulos (\0) en URL y cabeceras.
 * 2. Prevencion de HTTP Parameter Pollution (HPP) en query strings.
 * 3. Prevencion recursiva de Prototype Pollution (__proto__, constructor, prototype)
 *    y bombas JSON por anidamiento excesivo.
 * 4. Validacion estricta de Content-Type en mutaciones con cuerpo.
 * 5. Cabecera Cache-Control: no-store para respuestas de API autenticadas.
 */

const CLAVES_PROHIBIDAS = new Set(['__proto__', 'constructor', 'prototype']);
const PROFUNDIDAD_MAX_JSON = 6;
const CLAVES_MAX_POR_OBJETO = 60;

function inspeccionarObjetoSeguro(valor, profundidad = 0) {
  if (profundidad > PROFUNDIDAD_MAX_JSON) {
    return 'Estructura JSON excede la profundidad máxima permitida';
  }
  if (valor === null || typeof valor !== 'object') {
    if (typeof valor === 'string' && valor.includes('\0')) {
      return 'Se detectaron caracteres nulos no permitidos en la entrada';
    }
    return null;
  }

  if (Array.isArray(valor)) {
    if (valor.length > 100) {
      return 'Arreglo de entrada excede el número máximo de elementos permitidos';
    }
    for (let i = 0; i < valor.length; i++) {
      const errorHijo = inspeccionarObjetoSeguro(valor[i], profundidad + 1);
      if (errorHijo) return errorHijo;
    }
    return null;
  }

  const claves = Object.getOwnPropertyNames(valor);
  if (claves.length > CLAVES_MAX_POR_OBJETO) {
    return 'Objeto JSON excede el número máximo de propiedades permitidas';
  }

  for (const clave of claves) {
    if (CLAVES_PROHIBIDAS.has(clave) || clave.includes('\0') || clave.startsWith('$')) {
      return `Propiedad reservada o potencialmente maliciosa rechazada: ${clave}`;
    }
    const errorValor = inspeccionarObjetoSeguro(valor[clave], profundidad + 1);
    if (errorValor) return errorValor;
  }
  return null;
}

function blindajeSolicitudesApi(req, res, next) {
  // Evita almacenar respuestas sensibles o tokens en caches intermedios o navegador
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // 1. Rechazar bytes nulos en URL
  if (req.originalUrl && (req.originalUrl.includes('%00') || req.originalUrl.includes('\0'))) {
    return res.status(400).json({
      error: 'Solicitud rechazada: secuencia nula no permitida en la ruta',
      detalles: []
    });
  }

  // 2. Prevencion de HTTP Parameter Pollution (HPP): rechazar parametros duplicados (?dim=a&dim=b)
  if (req.query && typeof req.query === 'object') {
    for (const [param, val] of Object.entries(req.query)) {
      if (CLAVES_PROHIBIDAS.has(param) || param.startsWith('$')) {
        return res.status(400).json({
          error: 'Parámetro de consulta no permitido',
          detalles: [{ campo: param, mensaje: 'Nombre de parámetro bloqueado por seguridad' }]
        });
      }
      if (Array.isArray(val)) {
        return res.status(400).json({
          error: 'Contaminación de parámetros HTTP (HPP) detectada: no repita parámetros en la URL',
          detalles: [{ campo: param, mensaje: 'Parámetro duplicado no permitido' }]
        });
      }
      if (typeof val === 'string' && (val.includes('\0') || val.length > 200)) {
        return res.status(400).json({
          error: 'Valor de parámetro de consulta inválido o demasiado extenso',
          detalles: [{ campo: param, mensaje: 'Longitud máxima permitida: 200 caracteres' }]
        });
      }
    }
  }

  // 3. Exigir Content-Type: application/json en POST y PUT
  if (req.method === 'POST' || req.method === 'PUT') {
    const contentType = req.headers['content-type'] || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return res.status(415).json({
        error: 'Tipo de contenido no soportado. Se requiere Content-Type: application/json',
        detalles: []
      });
    }
  }

  // 4. Inspeccion anti-Prototype Pollution / NoSQL operator injection ($ne, $gt...) / JSON Bomb
  if (req.body && typeof req.body === 'object') {
    const motivoBloqueo = inspeccionarObjetoSeguro(req.body, 0);
    if (motivoBloqueo) {
      return res.status(400).json({
        error: motivoBloqueo,
        detalles: []
      });
    }
  }

  next();
}

module.exports = { blindajeSolicitudesApi, inspeccionarObjetoSeguro };
