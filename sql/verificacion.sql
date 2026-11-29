-- ============================================================================
-- COMMUNITY 360 · Consultas de Verificación Post-Carga (Fase 2 y Fase 3)
-- Ejecutar en el SQL Editor de TiDB Cloud Starter (Base: community360)
-- ============================================================================
USE community360;

-- 1. Conteo por tabla principal (Esperado inicial: 1068, 207, 318)
SELECT 'usuario' AS tabla, COUNT(*) AS registros FROM usuario
UNION ALL SELECT 'interaccion', COUNT(*) FROM interaccion
UNION ALL SELECT 'interaccion_etiqueta', COUNT(*) FROM interaccion_etiqueta;

-- 2. Última corrida registrada en bitacora_etl
SELECT id_corrida, fecha_ejecucion, recibidos, aceptados, transformados, rechazados
FROM bitacora_etl
ORDER BY id_corrida DESC
LIMIT 5;

-- 3. Cuarentena de la última corrida (Esperado: 793 por id_usuario inexistente)
SELECT motivo_rechazo, COUNT(*) AS registros
FROM interaccion_cuarentena
WHERE id_corrida = (SELECT MAX(id_corrida) FROM bitacora_etl)
GROUP BY motivo_rechazo;

-- 4. Privacidad: debe dar exactamente 0
SELECT COUNT(*) AS sin_consentimiento_con_ubicacion
FROM usuario
WHERE consentimiento_datos = 0
  AND (pais IS NOT NULL OR estado IS NOT NULL OR ciudad IS NOT NULL
       OR latitud IS NOT NULL OR longitud IS NOT NULL OR zona_horaria IS NOT NULL);

-- 5. Distribución por tema en TiDB (debe coincidir exactamente con ZREVRANGE zset:temas 0 -1 WITHSCORES en Redis)
SELECT t.nombre AS tema, COUNT(i.id_interaccion) AS interacciones
FROM tema t
LEFT JOIN interaccion i ON i.id_tema = t.id_tema
GROUP BY t.id_tema, t.nombre
ORDER BY interacciones DESC, t.nombre ASC;

-- 6. Prueba de integridad referencial: DEBE FALLAR con el error 1452 (fk_inter_usuario)
INSERT INTO interaccion (id_interaccion, id_usuario, id_canal, id_tema, fecha_hora,
                         tipo, texto, sentimiento, dispositivo, reacciones_recibidas)
VALUES ('I9999999', 'U005997', 1, 1, UTC_TIMESTAMP(), 'mensaje', 'prueba', 0, 'movil', 0);
