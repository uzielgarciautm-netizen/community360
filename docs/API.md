# Documentación de Endpoints REST y WebSockets · COMMUNITY 360

**Total de endpoints REST implementados: 14**  
**Arquitectura:** TiDB Cloud Starter (SQL 3FN, fuente de verdad) + Upstash Redis (NoSQL en memoria, tiempo real y revocación JWT).

| # | Método y Ruta | Motor Fuente | Autenticación | Propósito y Consumidor en el Dashboard |
|---|---|---|---|---|
| 1 | `GET /api/salud` | TiDB + Redis | Público | Despierta el servicio y mide estado/latencia de TiDB (`SELECT 1`) y Upstash (`PING`). |
| 2 | `POST /api/auth/login` | TiDB (`administrador`) | Público (limitado) | Autentica por `usuario` o `correo` con `bcrypt` y emite JWT HS256 con claim `jti` (8 h). |
| 3 | `POST /api/auth/logout` | Redis (`revoked:{jti}`) | Bearer JWT | Revoca inmediatamente la sesión guardando `revoked:{jti}` con TTL igual al tiempo restante del token. |
| 4 | `GET /api/auth/me` | TiDB (`administrador`) | Bearer JWT | Verifica sesión vigente al abrir o refrescar el dashboard. |
| 5 | `GET /api/metricas/vivo` | Redis (`kpi:totales`, `zset:temas`, `heat:dia:hora`) | Bearer JWT | Lectura instantánea de indicadores en vivo como carga inicial y respaldo del socket. |
| 6 | `GET /api/metricas/resumen` | TiDB (`usuario`, `bitacora_etl`, `interaccion_cuarentena`) | Bearer JWT | Alimenta anillos de retención, consentimiento y tarjetas de auditoría ETL (1,068 / 207 / 793). |
| 7 | `GET /api/metricas/demografia` | TiDB (`usuario`, `canal`, `interaccion`) | Bearer JWT | Alimenta la dona segmentada inferior y las gráficas por edad, especie, interés, plataforma y dispositivo. |
| 8 | `GET /api/metricas/actividad` | TiDB (`interaccion`, `canal`, `etiqueta`) | Bearer JWT | Alimenta el radar hexagonal de 6 canales, la ola central con pilar pico, las barras L–D y etiquetas. |
| 9 | `GET /api/metricas/retencion` | TiDB (`usuario` JOIN `canal`) | Bearer JWT | Alimenta las vistas de cohorte en riesgo y top 20 líderes/artistas activos. |
| 10 | `GET /api/metricas/geografia` | TiDB (`usuario`) | Bearer JWT | Alimenta el mapa Leaflet filtrando estrictamente `consentimiento_datos = 1` y ciudades con `COUNT(*) >= 5`. |
| 11 | `GET /api/interacciones` | TiDB (`interaccion` JOIN catálogos) | Bearer JWT | Alimenta el explorador buscable y filtrable por tema, canal, tipo o alias sin exponer ubicación privada. |
| 12 | `POST /api/interacciones` | TiDB → Redis (`MULTI/EXEC` + `PUBLISH`) | Bearer JWT | Crea una interacción (`I9000001…`). Si el usuario no existe, la FK de TiDB responde `409 Conflict`. |
| 13 | `PUT /api/interacciones/:id` | TiDB → Redis (`MULTI/EXEC` + `PUBLISH`) | Bearer JWT | Modifica tema, sentimiento o reacciones y ajusta la diferencia exacta en Redis sin recargar. |
| 14 | `DELETE /api/interacciones/:id` | TiDB → Redis (`MULTI/EXEC` + `PUBLISH`) | Bearer JWT | Elimina en TiDB (`ON DELETE CASCADE` sobre etiquetas) y descuenta de Redis en vivo. |

## Eventos WebSocket (Socket.IO autenticado con JWT + verificación `revoked:{jti}`)
- `pulso:inicial`: Enviado al conectar el cliente autenticado con el estado actual de Redis.
- `pulso:actualizado`: Emitido a todos los clientes cada vez que el canal Pub/Sub `interacciones` de Upstash Redis notifica `creada`, `modificada`, `eliminada` o `recarga_etl`.
