# COMMUNITY 360 · Arquitectura Híbrida (TiDB Cloud Starter + Upstash Redis)

**Alumno:** Uziel Alfonso García Ríos  
**Institución:** Universidad Tecnológica Metropolitana (UTM)  
**Asignatura:** Bases de Datos en la Nube  

## Resumen de la Arquitectura
- **Fuente de verdad (SQL · 3FN):** **TiDB Cloud Starter** (9 tablas normalizadas con llaves foráneas activas, transacciones ACID y conexión TLS en puerto `4000`).
- **Tiempo real y sesiones (NoSQL clave-valor):** **Upstash Redis** (`kpi:totales`, `zset:temas`, `heat:dia:hora`, canal Pub/Sub `interacciones` con doble conexión TCP y revocación de sesiones `revoked:{jti}`).
- **Backend y WebSockets:** Node.js + Express + `mysql2/promise` + `ioredis` + `Socket.IO` + `Zod` + `bcrypt` + `JWT`.
- **ETL en 9 etapas:** [`etl_community360.py`](./etl_community360.py) (`1,068` usuarios cargados, `207` interacciones válidas, `793` interacciones huérfanas en cuarentena, `318` relaciones de etiquetas y `0` fugas de ubicación sin consentimiento).

## Inicio Rápido
1. Revisa la guía paso a paso desde cero en **[`GUIA_BASES_DE_DATOS_PASO_A_PASO.md`](./GUIA_BASES_DE_DATOS_PASO_A_PASO.md)**.
2. Prueba el ETL en modo local:
   ```bash
   python etl_community360.py --sin-nube
   ```
3. Configura tu archivo `.env` a partir de `.env.example`, carga la nube y crea las cuentas administrativas:
   ```bash
   python etl_community360.py --aplicar-sql
   npm run seed
   npm start
   ```
4. Importa la colección de Postman desde [`postman/Community360_Uziel_TiDB_Redis.postman_collection.json`](./postman/Community360_Uziel_TiDB_Redis.postman_collection.json).
