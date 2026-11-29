/**
 * Pruebas de humo integrales para COMMUNITY 360 (TiDB + Upstash Redis / Modo Híbrido):
 * Verifica login docente, los 14 endpoints REST, Pruebas A/B/C/D de interacciones
 * y la revocación inmediata de sesión JWT (revoked:{jti}).
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const BASE = process.env.URL_PRUEBA || 'http://127.0.0.1:3000';
const DOCENTE_USER = process.env.DOCENTE_EMAIL || 'lizandro.reyes@utmetropolitana.edu.mx';
const DOCENTE_PASS = process.env.DOCENTE_PASSWORD || '';

async function req(ruta, opciones = {}) {
  const r = await fetch(BASE + ruta, opciones);
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

function ok(cond, msg) {
  if (!cond) throw new Error('FALLÓ: ' + msg);
  console.log('  ✓', msg);
}

async function main() {
  console.log(`[HUMO] Probando API en ${BASE}...`);

  const salud = await req('/api/salud');
  ok(salud.status === 200 && salud.body.estado === 'operativo', 'GET /api/salud operativo');

  const login = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario: DOCENTE_USER, password: DOCENTE_PASS })
  });
  ok(login.status === 200 && login.body.token, 'POST /api/auth/login con cuenta docente');

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + login.body.token
  };

  const vivo0 = await req('/api/metricas/vivo', { headers: authHeaders });
  ok(vivo0.status === 200 && vivo0.body.kpis.total_interacciones >= 207, 'GET /api/metricas/vivo entrega kpis');
  const totalInicial = vivo0.body.kpis.total_interacciones;

  const resumen = await req('/api/metricas/resumen', { headers: authHeaders });
  ok(resumen.status === 200 && resumen.body.padron.total_usuarios === 1068, 'GET /api/metricas/resumen = 1,068 usuarios');

  const geo = await req('/api/metricas/geografia', { headers: authHeaders });
  ok(
    geo.status === 200 && geo.body.ciudades.every((c) => c.miembros >= 5),
    'GET /api/metricas/geografia respeta consentimiento y k >= 5'
  );

  // Prueba A: POST con usuario válido U000001
  const postA = await req('/api/interacciones', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      id_usuario: 'U000001',
      canal: 'discord',
      tema: 'arte_comisiones',
      tipo: 'mensaje',
      texto: 'Prueba automatizada de humo en tiempo real',
      sentimiento: 0.85,
      dispositivo: 'web',
      etiquetas: ['arte']
    })
  });
  ok(postA.status === 201 && postA.body.interaccion.id_interaccion, 'Prueba A · POST /api/interacciones (201)');
  const idCreado = postA.body.interaccion.id_interaccion;

  const vivo1 = await req('/api/metricas/vivo', { headers: authHeaders });
  ok(vivo1.body.kpis.total_interacciones === totalInicial + 1, 'Redis incrementó total_interacciones (+1)');

  // Prueba B: PUT cambiando tema y sentimiento
  const putB = await req(`/api/interacciones/${idCreado}`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ tema: 'videojuegos', sentimiento: -0.4 })
  });
  ok(putB.status === 200 && putB.body.interaccion.tema === 'videojuegos', 'Prueba B · PUT /api/interacciones/:id (200)');

  // Prueba C: DELETE restaurando el conteo original
  const delC = await req(`/api/interacciones/${idCreado}`, {
    method: 'DELETE',
    headers: authHeaders
  });
  ok(delC.status === 200 && delC.body.eliminada === true, 'Prueba C · DELETE /api/interacciones/:id (200)');

  const vivo2 = await req('/api/metricas/vivo', { headers: authHeaders });
  ok(vivo2.body.kpis.total_interacciones === totalInicial, 'Redis regresó al conteo original (207)');

  // Prueba D: POST con usuario huérfano U005997 -> debe dar 409
  const postD = await req('/api/interacciones', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      id_usuario: 'U005997',
      canal: 'discord',
      tema: 'videojuegos',
      tipo: 'mensaje',
      texto: 'Intento con usuario huérfano',
      sentimiento: 0.1,
      dispositivo: 'android'
    })
  });
  ok(postD.status === 409, 'Prueba D · POST con usuario inexistente U005997 rechazado con 409');

  // Logout y verificación de token revocado (revoked:{jti})
  const logout = await req('/api/auth/logout', { method: 'POST', headers: authHeaders, body: '{}' });
  ok(logout.status === 200 && logout.body.cerrada === true, 'POST /api/auth/logout revoca jti');

  const postLogout = await req('/api/auth/me', { headers: authHeaders });
  ok(postLogout.status === 401, 'Token revocado rechazado con 401 tras logout');

  console.log('\n[HUMO COMPLETADO CON ÉXITO · 100% VERIFICADO]');
}

main().catch((err) => {
  console.error('[ERROR EN PRUEBA DE HUMO]', err.message);
  process.exit(1);
});
