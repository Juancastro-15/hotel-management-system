const express = require('express');
const cors = require('cors');
require('dotenv').config();

if (!process.env.JWT_SECRET) {
  console.error('ERROR: Falta la variable de entorno JWT_SECRET.');
  process.exit(1);
}

const db = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const roomRoutes = require('./routes/roomRoutes');
const reservationRoutes = require('./routes/reservationRoutes');
const clientRoutes = require('./routes/clientRoutes');
const userRoutes = require('./routes/userRoutes');
const pdfRoutes = require('./routes/pdfRoutes');
const inventarioRoutes = require('./routes/inventarioRoutes');
const visitasRoutes = require('./routes/visitasRoutes');
const auditoriaRoutes = require('./routes/auditoriaRoutes');

const app = express();
const PORT = process.env.PORT || 4000;

// 1. Middlewares esenciales
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// 2. Rutas de la API
app.use('/api/auth', authRoutes);
app.use('/api/habitaciones', roomRoutes);
app.use('/api/reservas', reservationRoutes);
app.use('/api/clientes', clientRoutes);
app.use('/api/usuarios', userRoutes);
app.use('/api/pdf', pdfRoutes);
app.use('/api/inventario', inventarioRoutes);
app.use('/api/visitas', visitasRoutes);
app.use('/api/auditoria', auditoriaRoutes);

// Ruta de prueba inicial
app.get('/', (req, res) => {
  res.json({ mensaje: '¡API del Sistema Hotelero funcionando al 100% con Neon!' });
});

// Ruta de prueba para verificar la conexión a PostgreSQL
app.get('/test-db', async (req, res) => {
  try {
    const resultado = await db.query('SELECT NOW()');
    res.json({
      exito: true,
      mensaje: '¡Conexión exitosa a PostgreSQL en la nube!',
      horario_servidor_db: resultado.rows[0].now
    });
  } catch (error) {
    console.error('Error al conectar la BD:', error);
    res.status(500).json({
      exito: false,
      error: error.message
    });
  }
});

app.get('/api/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true, ts: Date.now() });
  } catch (e) {
    res.status(500).json({ ok: false });
  }
});

// 3. Manejo de rutas no encontradas y errores globales
app.use((req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada.' });
});

app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'El tamaño de los datos enviados (por ejemplo, fotos) supera el límite permitido de 10 MB.'
    });
  }
  console.error('Error no controlado en la API:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Error interno del servidor.'
  });
});

// 4. Arrancar servidor
app.listen(PORT, () => {
  console.log(`Servidor corriendo en el puerto ${PORT}`);
});