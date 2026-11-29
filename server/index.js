const path = require('path');
const http = require('http');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { Server } = require('socket.io');

const config = require('./config');
const { limitadorRafaga, limitadorGeneral } = require('./middleware/limitador');
const { blindajeSolicitudesApi } = require('./middleware/seguridad');
const { socketAuth } = require('./middleware/auth');
const manejadorErrores = require('./middleware/errores');
const { inicializarTiempoReal } = require('./services/tiempoReal');
const { cerrarPoolTiDB } = require('./db/tidb');
const { cerrarRedis } = require('./db/redis');

const rutasSalud = require('./routes/salud');
const rutasAuth = require('./routes/auth');
const rutasMetricas = require('./routes/metricas');
const rutasInteracciones = require('./routes/interacciones');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: [
          "'self'",
          'data:',
          'https://tile.openstreetmap.org',
          'https://*.tile.openstreetmap.org',
          'https://server.arcgisonline.com',
          'https://*.arcgisonline.com'
        ],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"]
      }
    }
  })
);

app.use(
  cors({
    origin: config.corsOrigen === '*' ? true : config.corsOrigen.split(',').map((s) => s.trim()),
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization']
  })
);

// Archivos estáticos y librerías locales de gráficas / mapas
const rutaPublic = path.join(__dirname, '..', 'public');
app.use(
  '/vendor/chartjs',
  express.static(path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist'))
);
app.use(
  '/vendor/leaflet',
  express.static(path.join(__dirname, '..', 'node_modules', 'leaflet', 'dist'))
);
app.use(
  '/vendor/socketio',
  express.static(path.join(__dirname, '..', 'node_modules', 'socket.io', 'client-dist'))
);
app.use(express.static(rutaPublic));

app.get('/', (req, res) => {
  res.redirect('/login.html');
});

// Cortafuegos y validación de API
app.use('/api', limitadorRafaga, limitadorGeneral);
app.use('/api', express.json({ limit: '32kb', strict: true }));
app.use('/api', blindajeSolicitudesApi);

// 14 Endpoints REST documentados
app.use('/api', rutasSalud);
app.use('/api/auth', rutasAuth);
app.use('/api/metricas', rutasMetricas);
app.use('/api/interacciones', rutasInteracciones);

app.use('/api/*', (req, res) => {
  res.status(404).json({ error: 'Endpoint REST no encontrado', detalles: [] });
});

app.use(manejadorErrores);

const servidorHttp = http.createServer(app);
const io = new Server(servidorHttp, {
  cors: {
    origin: config.corsOrigen === '*' ? true : config.corsOrigen.split(',').map((s) => s.trim()),
    methods: ['GET', 'POST']
  }
});

io.use(socketAuth);

async function arrancar() {
  await inicializarTiempoReal(io);

  servidorHttp.listen(config.puerto, () => {
    const etiquetaModo = config.modoNube
      ? 'NUBE HÍBRIDA ACTIVA (TiDB Cloud Starter + Upstash Redis)'
      : 'MODO DEMO LOCAL (Dataset depurado 1,068 / 207 — configura .env para nube)';
    console.log(`[COMMUNITY 360] Servidor escuchando en http://localhost:${config.puerto} · ${etiquetaModo}`);
  });
}

async function apagarLimpio() {
  console.log('\n[COMMUNITY 360] Cerrando conexiones de forma ordenada...');
  io.close();
  await Promise.all([cerrarPoolTiDB(), cerrarRedis()]);
  servidorHttp.close(() => process.exit(0));
}

process.on('SIGINT', apagarLimpio);
process.on('SIGTERM', apagarLimpio);

if (require.main === module) {
  arrancar().catch((err) => {
    console.error('[ERROR FATAL AL ARRANCAR]', err);
    process.exit(1);
  });
}

module.exports = { app, servidorHttp, io };
