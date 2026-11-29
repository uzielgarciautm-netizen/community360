# Guía Paso a Paso (Nivel Súper Fácil, desde Cero): Configurar TiDB Cloud + Upstash Redis + Render

Esta guía te lleva **de la mano, clic por clic, sin saltarse nada**, para crear tus dos bases de datos gratuitas en la nube (**sin meter tarjeta de crédito**), cargar tus datos, tomar las capturas de la Fase 2 y dejar tu sistema funcionando en internet.

---

## PARTE 1 · Crear tu base SQL gratis en **TiDB Cloud Starter** (5 minutos)

> **¿Qué es TiDB?** Es tu "archivo oficial" (SQL compatible con MySQL). Aquí viven tus **9 tablas**, tus **1,068 usuarios**, las **207 interacciones válidas** y las **793 en cuarentena**.

### Paso 1. Entrar y crear cuenta
1. Abre tu navegador y entra a: **https://tidbcloud.com**
2. Haz clic en el botón **"Start for Free"** (o **"Sign Up"**).
3. Elige **"Continue with Google"** o **"Continue with GitHub"** (así no tienes que inventar otra cuenta).

### Paso 2. Crear tu clúster gratuito (Starter)
1. En cuanto entres al panel, si no se creó uno solo, haz clic en el botón azul **"Create Cluster"**.
2. Asegúrate de que esté seleccionada la tarjeta **"Starter"** (dice **$0 / Free** y no pide tarjeta).
3. En **Cluster Name**, déjalo como viene o escribe `community360`.
4. En **Cloud Provider & Region**, deja **AWS** y una región cercana a México, por ejemplo **`N. Virginia (us-east-1)`** o **`Oregon (us-west-2)`**.
5. Haz clic en **"Create"**. Espera unos **20 a 30 segundos** hasta que diga **Available / Active**.

### Paso 3. Sacar tu usuario, contraseña y dirección (¡MUY IMPORTANTE!)
1. Dentro de tu clúster recién creado, haz clic en el botón azul **"Connect"** (arriba a la derecha).
2. En la ventanita que se abre:
   - En **"Connect With"**, elige **`PyMySQL`** o **`General`**.
   - Haz clic en el botón **"Generate Password"** (Generar contraseña).
   - **¡DETENTE AQUÍ Y COPIA ESTOS 4 DATOS EN UN BLOC DE NOTAS!** (Porque la contraseña solo te la muestra una vez):
     1. **Host** (`TIDB_HOST`): se ve parecido a `gateway01.us-east-1.prod.aws.tidbcloud.com`
     2. **Port** (`TIDB_PORT`): siempre es `4000`
     3. **User** (`TIDB_USER`): lleva un prefijo raro antes del punto, por ejemplo `3aBcDeFgHiJk.root` *(cópialo completito con todo y el `.root`)*
     4. **Password** (`TIDB_PASSWORD`): la contraseña que te acabó de generar.

### Paso 4. Crear las 9 tablas con un clic en el SQL Editor
1. En el menú de la izquierda de TiDB Cloud, busca y haz clic en **"Chat2Query"** o **"SQL Editor"**.
2. En tu computadora, abre el archivo [`sql/schema_tidb.sql`](./sql/schema_tidb.sql), selecciona todo (`Ctrl + A`), cópialo (`Ctrl + C`) y pégalo en el editor de TiDB Cloud.
3. Haz clic en el botón **"Run"** (triangulito de reproducir arriba).
4. Verás que a la izquierda aparece la base **`community360`** con sus **9 tablas**:
   `administrador`, `bitacora_etl`, `canal`, `etiqueta`, `interaccion`, `interaccion_cuarentena`, `interaccion_etiqueta`, `tema`, `usuario`.

---

## PARTE 2 · Crear tu base NoSQL gratis en **Upstash Redis** (3 minutos)

> **¿Qué es Upstash Redis?** Es tu "pizarrón ultrarrápido en memoria RAM". Guarda los indicadores en vivo (`kpi:totales`, `zset:temas`, `heat:dia:hora`), avisa por **Pub/Sub** cuando cambia algo en Postman y guarda los cierres de sesión (`revoked:{jti}`).

### Paso 1. Entrar y crear cuenta
1. Abre tu navegador y entra a: **https://upstash.com**
2. Haz clic en **"Login"** o **"Start for Free"** (arriba a la derecha).
3. Entra con **Google** o **GitHub** (tampoco pide tarjeta).

### Paso 2. Crear la base de datos Redis
1. En la pestaña **Redis**, haz clic en el botón verde **"+ Create Database"**.
2. Llena solo esto:
   - **Name**: escribe `community360-redis`
   - **Type**: elige **Regional**
   - **Region**: elige **`us-east-1 (N. Virginia)`** (para que quede cerquita de TiDB y Render).
3. Si te muestra planes de pago abajo, elige la opción **"Free"** ($0, 500K comandos al mes) y dale a **"Create"**.

### Paso 3. Copiar la cadena `rediss://` correcta (¡CUIDADO CON ESTE DETALLE!)
1. Dentro de la página de tu base `community360-redis`, baja un poquito hasta la sección que dice **"Connect"** (no copies la sección que dice *REST API* con `https://`, porque Pub/Sub necesita conexión TCP real).
2. Haz clic en la pestañita **`Node (ioredis)`** o **`Python`** o activa el botoncito **`TLS (SSL)`**.
3. Busca la cadena que empieza exactamente con **`rediss://`** (con **doble `s`** al final de `rediss`):
   ```text
   rediss://default:AXyzTuTokenLargoAqui12345@us1-algo-12345.upstash.io:6379
   ```
4. Copia esa dirección completita en tu bloc de notas. Ese será tu **`UPSTASH_REDIS_URL`**.

---

## PARTE 3 · Llenar tu archivo `.env` en tu computadora (2 minutos)

1. Dentro de tu carpeta `community360_uziel`, busca el archivo llamado **`.env.example`**.
2. Hazle una copia en esa misma carpeta y cámbiale el nombre a **`.env`** (así solito: punto env).
3. Ábrelo y pega tus datos reales que copiaste en las Partes 1 y 2:

```env
PORT=3000
NODE_ENV=development

TIDB_HOST=gateway01.us-east-1.prod.aws.tidbcloud.com
TIDB_PORT=4000
TIDB_USER=tu_prefijo_aqui.root
TIDB_PASSWORD=tu_password_generado_en_tidb
TIDB_DB=community360

UPSTASH_REDIS_URL=rediss://default:tu_token_upstash@tu-host.upstash.io:6379

JWT_SECRET=clave_super_secreta_community360_uziel_garcia_utm_2026!
JWT_EXPIRA=8h
CORS_ORIGEN=*

DOCENTE_USER=lizandro.reyes
DOCENTE_EMAIL=lizandro.reyes@utmetropolitana.edu.mx
DOCENTE_PASSWORD=contrasena_oficial_del_docente

ALUMNO_ADMIN_USER=uziel.garcia
ALUMNO_ADMIN_EMAIL=uziel.garcia@utmetropolitana.edu.mx
ALUMNO_ADMIN_PASSWORD=tu_contrasena_segura_admin
```

4. Guarda el archivo (`Ctrl + S`).
   *(Tranquilo: el archivo `.gitignore` ya protege tu `.env` para que nunca se suba a GitHub).*

---

## PARTE 4 · Cargar tus datos limpios y crear al usuario del profesor (2 minutos)

Abre una terminal (PowerShell) dentro de `community360_uziel` y corre estos **3 comandos en orden**:

### Comando 1 · Limpiar y subir todo a TiDB y Upstash Redis
```powershell
python etl_community360.py
```
- **Qué verás en pantalla:** Te imprimirá un JSON confirmando:
  - `usuarios_cargables_tidb: 1068`
  - `interacciones_cargables_tidb: 207`
  - `interacciones_huerfanas_cuarentena: 793`
  - `filas_interaccion_etiqueta: 318`
  - `sin_consentimiento_con_ubicacion: 0`
  - Y llenará automáticamente Upstash Redis con `total = 207`!

### Comando 2 · Crear la cuenta del profesor (`lizandro.reyes`) y la tuya (`uziel.garcia`)
```powershell
npm run seed
```
- **Qué hace:** Guarda en la tabla `administrador` de TiDB al profesor (`lizandro.reyes` / `lizandro.reyes@utmetropolitana.edu.mx` con contraseña cifrada en bcrypt) y tu cuenta `uziel.garcia`.

### Comando 3 · Encender tu sistema en tu computadora para probarlo
```powershell
npm start
```
- Abre en tu navegador: **http://localhost:3000**
- Inicia sesión con `lizandro.reyes@utmetropolitana.edu.mx` y la contraseña definida en tu `.env` para ver tu nuevo dashboard completo en vivo.

---

## PARTE 5 · Cómo sacar las 8 capturas exactas de tu Fase 2 en 5 minutos

Con el Paso 4 listo, ya tienes todo para tus 8 figuras de la Fase 2:

1. **Figura 1 (Terminal ETL):** Toma captura de la terminal donde corriste `python etl_community360.py` mostrando el JSON final.
2. **Figura 2 (Carpeta `depurados`):** Abre la carpeta `depurados` en el Explorador de Archivos y toma captura de los 5 archivos generados.
3. **Figuras 3, 4, 5 y 6 (SQL Editor de TiDB Cloud):**
   - Abre [`sql/verificacion.sql`](./sql/verificacion.sql) y corre cada bloque en el **SQL Editor** de TiDB Cloud:
     - **Figura 3:** Resultado con `1068` usuarios, `207` interacciones y `318` etiquetas.
     - **Figura 4:** Fila de `bitacora_etl` y las `793` en cuarentena.
     - **Figura 5:** `sin_consentimiento_con_ubicacion = 0`.
     - **Figura 6:** El `INSERT` de prueba con `U005997` mostrando en rojo el **`Error 1452: Cannot add or update a child row: a foreign key constraint fails`**.
4. **Figuras 7 y 8 (Consola de Upstash Redis):**
   - En Upstash entra a la pestaña **"CLI"** (o **Data Browser**) de tu base y escribe:
     - `HGETALL kpi:totales` → **Figura 7** (verás `total` = `207`).
     - `ZREVRANGE zset:temas 0 -1 WITHSCORES` → **Figura 8** (compárala junto a la consulta 5 de TiDB).

---

## PARTE 6 · Subir a tu GitHub y desplegar en **Render** (con WebSockets reales)

> **¿Por qué Render y NO Vercel?** Porque tu `proyecto.md` exige **WebSockets persistentes + 2 conexiones TCP a Upstash Redis (Pub/Sub)**, y Render mantiene un servidor Node vivo todo el tiempo.

### Paso 1. Subir el código a tu repositorio de GitHub
Cuando ya muevas la carpeta `community360_uziel` a tu ubicación final y tengas tu cuenta `uzielgarciautm-netizen` activa en Git:
```powershell
git add .
git commit -m "feat: sistema hibrido Community 360 con TiDB Cloud, Upstash Redis y Socket.IO"
git push -u origin main
```

### Paso 2. Desplegar gratis en Render
1. Entra a **https://render.com** e inicia sesión con tu cuenta de **GitHub**.
2. Haz clic en **"+ New"** → **"Web Service"**.
3. Conecta tu repositorio **`uzielgarciautm-netizen/community360`**.
4. Configura así:
   - **Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: **`Free`** ($0)
5. Baja a **"Environment Variables"** y agrega estas variables (con los mismos valores de tu `.env`):
   - `NODE_ENV` = `production`
   - `TIDB_HOST` = *(tu host de TiDB)*
   - `TIDB_PORT` = `4000`
   - `TIDB_USER` = *(tu usuario `.root` de TiDB)*
   - `TIDB_PASSWORD` = *(tu contraseña de TiDB)*
   - `TIDB_DB` = `community360`
   - `UPSTASH_REDIS_URL` = *(tu URL `rediss://...` de Upstash)*
   - `JWT_SECRET` = *(una frase larga secreta cualquiera)*
   - `JWT_EXPIRA` = `8h`
6. Haz clic en **"Deploy Web Service"**. En ~2 minutos te dará tu enlace público `https://community360-uziel.onrender.com` listo para entrar con `lizandro.reyes` y hacer las pruebas A, B, C y D en pantalla dividida con Postman.
