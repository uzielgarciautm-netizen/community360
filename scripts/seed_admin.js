/**
 * Script idempotente para crear o actualizar las cuentas administrativas en TiDB:
 * 1) Asegura la tabla `administrador` (con columna `correo` de Fase 3).
 * 2) Inserta o actualiza al docente obligatorio (`lizandro.reyes` / `lizandro.reyes@utmetropolitana.edu.mx`).
 * 3) Inserta o actualiza la cuenta del alumno administrador (`uziel.garcia`).
 *
 * Lee las contraseñas EXCLUSIVAMENTE de variables de entorno (.env) y usa bcrypt (costo 10).
 */
const path = require('path');
const bcrypt = require('bcryptjs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { obtenerPoolTiDB, cerrarPoolTiDB } = require('../server/db/tidb');

const COSTO_BCRYPT = 10;

async function main() {
  const pool = obtenerPoolTiDB();
  if (!pool) {
    console.error(
      '[ERROR] Faltan credenciales de TiDB en .env (TIDB_HOST, TIDB_USER, TIDB_PASSWORD).\n' +
      'Sigue los pasos de GUIA_BASES_DE_DATOS_PASO_A_PASO.md antes de correr npm run seed.'
    );
    process.exit(1);
  }

  const claveDocente = (process.env.DOCENTE_PASSWORD || '').trim();
  const claveAdmin = (process.env.ALUMNO_ADMIN_PASSWORD || '').trim();

  if (!claveDocente) {
    console.error('[ERROR] Falta definir DOCENTE_PASSWORD en el archivo .env');
    process.exit(1);
  }
  if (!claveAdmin) {
    console.error('[ERROR] Falta definir ALUMNO_ADMIN_PASSWORD en el archivo .env');
    process.exit(1);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS administrador (
      id_admin      INT AUTO_INCREMENT PRIMARY KEY,
      usuario       VARCHAR(40)  NOT NULL UNIQUE,
      correo        VARCHAR(100) NULL UNIQUE,
      password_hash VARCHAR(100) NOT NULL,
      rol           VARCHAR(20)  NOT NULL,
      creado_en     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query('ALTER TABLE administrador ADD COLUMN IF NOT EXISTS correo VARCHAR(100) NULL');
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS uk_admin_correo ON administrador (correo)');
  await pool.query('ALTER TABLE administrador ADD COLUMN IF NOT EXISTS creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP');

  const hashDocente = await bcrypt.hash(claveDocente, COSTO_BCRYPT);
  const hashAdmin = await bcrypt.hash(claveAdmin, COSTO_BCRYPT);

  const sqlUpsert = `
    INSERT INTO administrador (usuario, correo, password_hash, rol)
    VALUES (?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      correo = VALUES(correo),
      password_hash = VALUES(password_hash),
      rol = VALUES(rol)
  `;

  const docenteUser = (process.env.DOCENTE_USER || 'lizandro.reyes').trim();
  const docenteEmail = (process.env.DOCENTE_EMAIL || 'lizandro.reyes@utmetropolitana.edu.mx').trim();

  const adminUser = (process.env.ALUMNO_ADMIN_USER || 'uziel.garcia').trim();
  const adminEmail = (process.env.ALUMNO_ADMIN_EMAIL || 'uziel.garcia@utmetropolitana.edu.mx').trim();

  await pool.execute(sqlUpsert, [docenteUser, docenteEmail, hashDocente, 'docente']);
  await pool.execute(sqlUpsert, [adminUser, adminEmail, hashAdmin, 'admin']);

  const [cuentas] = await pool.query('SELECT id_admin, usuario, correo, rol, creado_en FROM administrador ORDER BY id_admin');
  console.log('[Seed completado en TiDB Cloud Starter]');
  console.table(cuentas);

  await cerrarPoolTiDB();
}

main().catch(async (err) => {
  console.error('[Error en seed_admin]', err.message);
  await cerrarPoolTiDB();
  process.exit(1);
});
