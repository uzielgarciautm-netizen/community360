-- ============================================================================
-- COMMUNITY 360 · Esquema Relacional 3FN en TiDB Cloud Starter (9 tablas)
-- Autor: Uziel Alfonso García Ríos · Universidad Tecnológica Metropolitana
-- ============================================================================

CREATE DATABASE IF NOT EXISTS community360
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE community360;

-- Nota sobre restricciones CHECK en TiDB Cloud Starter:
-- En planes serverless/starter SET GLOBAL puede estar restringido; por ello
-- cada regla de negocio y privacidad también se aplica de forma estricta en
-- etl_community360.py y en la API REST, y se comprueba con verificacion.sql.
-- SET GLOBAL tidb_enable_check_constraint = ON;

-- 1. Catálogos normalizados (6 canales, 8 temas, 7 etiquetas)
CREATE TABLE IF NOT EXISTS canal (
  id_canal TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre   VARCHAR(30) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS tema (
  id_tema TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre  VARCHAR(40) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS etiqueta (
  id_etiqueta TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre      VARCHAR(30) NOT NULL UNIQUE
);

-- 2. Entidades principales (3FN)
CREATE TABLE IF NOT EXISTS usuario (
  id_usuario           CHAR(7) PRIMARY KEY,
  alias                VARCHAR(30) NOT NULL UNIQUE,
  fecha_ingreso        DATE NOT NULL,
  ultima_actividad     DATE NOT NULL,
  pais                 VARCHAR(40) NULL,
  estado               VARCHAR(60) NULL,
  ciudad               VARCHAR(60) NULL,
  latitud              DECIMAL(9,5) NULL,
  longitud             DECIMAL(9,5) NULL,
  zona_horaria         VARCHAR(40) NULL,
  rango_edad           ENUM('18-24','25-31','32-38','39+') NOT NULL,
  especie_fursona      VARCHAR(30) NOT NULL,
  interes_principal    VARCHAR(30) NOT NULL,
  id_canal             TINYINT UNSIGNED NOT NULL,
  es_artista           BOOLEAN NOT NULL,
  mensajes_30d         SMALLINT UNSIGNED NOT NULL,
  reacciones_30d       SMALLINT UNSIGNED NOT NULL,
  eventos_asistidos    SMALLINT UNSIGNED NOT NULL,
  comisiones_compradas SMALLINT UNSIGNED NOT NULL,
  sentimiento_promedio DECIMAL(4,3) NOT NULL,
  estatus              ENUM('activo','en_riesgo','inactivo') NOT NULL,
  consentimiento_datos BOOLEAN NOT NULL,
  CONSTRAINT fk_usuario_canal FOREIGN KEY (id_canal) REFERENCES canal (id_canal),
  CONSTRAINT ck_usuario_fechas CHECK (ultima_actividad >= fecha_ingreso),
  CONSTRAINT ck_usuario_sent   CHECK (sentimiento_promedio BETWEEN -1 AND 1),
  CONSTRAINT ck_usuario_lat    CHECK (latitud  IS NULL OR latitud  BETWEEN -90  AND 90),
  CONSTRAINT ck_usuario_lon    CHECK (longitud IS NULL OR longitud BETWEEN -180 AND 180),
  CONSTRAINT ck_usuario_priv   CHECK (consentimiento_datos = 1 OR (
      pais IS NULL AND estado IS NULL AND ciudad IS NULL AND
      latitud IS NULL AND longitud IS NULL AND zona_horaria IS NULL)),
  INDEX idx_usuario_estatus (estatus),
  INDEX idx_usuario_ciudad (ciudad)
);

CREATE TABLE IF NOT EXISTS interaccion (
  id_interaccion       CHAR(8) PRIMARY KEY,
  id_usuario           CHAR(7) NOT NULL,
  id_canal             TINYINT UNSIGNED NOT NULL,
  id_tema              TINYINT UNSIGNED NOT NULL,
  fecha_hora           DATETIME NOT NULL,                       -- UTC
  tipo                 ENUM('mensaje','comentario','reaccion',
                            'respuesta_encuesta','rsvp_evento') NOT NULL,
  texto                VARCHAR(500) NULL,
  longitud_texto       SMALLINT AS (CHAR_LENGTH(texto)) VIRTUAL,
  sentimiento          DECIMAL(3,2) NOT NULL,
  idioma               CHAR(2) NOT NULL DEFAULT 'es',
  dispositivo          VARCHAR(20) NOT NULL,
  reacciones_recibidas SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT fk_inter_usuario FOREIGN KEY (id_usuario) REFERENCES usuario (id_usuario),
  CONSTRAINT fk_inter_canal   FOREIGN KEY (id_canal)   REFERENCES canal (id_canal),
  CONSTRAINT fk_inter_tema    FOREIGN KEY (id_tema)    REFERENCES tema (id_tema),
  CONSTRAINT ck_inter_sent    CHECK (sentimiento BETWEEN -1 AND 1),
  CONSTRAINT ck_inter_texto   CHECK (texto IS NOT NULL OR tipo = 'reaccion'),
  INDEX idx_inter_fecha (fecha_hora),
  INDEX idx_inter_tema (id_tema),
  INDEX idx_inter_canal (id_canal),
  INDEX idx_inter_usuario (id_usuario)
);

CREATE TABLE IF NOT EXISTS interaccion_etiqueta (
  id_interaccion CHAR(8) NOT NULL,
  id_etiqueta    TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (id_interaccion, id_etiqueta),
  CONSTRAINT fk_ie_inter FOREIGN KEY (id_interaccion) REFERENCES interaccion (id_interaccion)
      ON DELETE CASCADE,
  CONSTRAINT fk_ie_etiq  FOREIGN KEY (id_etiqueta) REFERENCES etiqueta (id_etiqueta)
);

-- 3. Tablas de control, auditoría y acceso
CREATE TABLE IF NOT EXISTS bitacora_etl (
  id_corrida      INT AUTO_INCREMENT PRIMARY KEY,
  fecha_ejecucion DATETIME NOT NULL,
  recibidos       INT NOT NULL,
  aceptados       INT NOT NULL,
  transformados   INT NOT NULL,
  rechazados      INT NOT NULL,
  CONSTRAINT ck_bit CHECK (recibidos >= 0 AND aceptados >= 0
                           AND transformados >= 0 AND rechazados >= 0)
);

CREATE TABLE IF NOT EXISTS interaccion_cuarentena (
  id_cuarentena     INT AUTO_INCREMENT PRIMARY KEY,
  id_corrida        INT NOT NULL,
  registro_original JSON NOT NULL,
  motivo_rechazo    VARCHAR(120) NOT NULL,
  fecha_rechazo     DATETIME NOT NULL,
  CONSTRAINT fk_cuar_corrida FOREIGN KEY (id_corrida) REFERENCES bitacora_etl (id_corrida)
);

-- Extensión declarada en Fase 3 (sección 4.2): correo UNIQUE opcional para permitir
-- acceso tanto por nombre de usuario (lizandro.reyes) como por correo institucional.
CREATE TABLE IF NOT EXISTS administrador (
  id_admin      INT AUTO_INCREMENT PRIMARY KEY,
  usuario       VARCHAR(40)  NOT NULL UNIQUE,
  correo        VARCHAR(100) NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,      -- bcrypt (costo >= 10), nunca texto plano
  rol           VARCHAR(20)  NOT NULL,
  creado_en     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- En caso de que la tabla administrador ya se hubiera creado en Fase 2 sin correo:
ALTER TABLE administrador ADD COLUMN IF NOT EXISTS correo VARCHAR(100) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uk_admin_correo ON administrador (correo);
ALTER TABLE administrador ADD COLUMN IF NOT EXISTS creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP;
