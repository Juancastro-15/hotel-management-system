const express = require('express');
const router = express.Router();
const verificarToken = require('../middlewares/authMiddleware');
const verificarRol = require('../middlewares/roleMiddleware');
const { obtenerAuditoriaLogs } = require('../controllers/auditoriaController');

// GET /api/auditoria?limit=100
router.get(
  '/',
  verificarToken,
  verificarRol(['admin', 'administrador']),
  obtenerAuditoriaLogs
);

module.exports = router;