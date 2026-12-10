const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const {
  generarComprobantePDF,
  generarReporteGerencialPDF
} = require('../controllers/pdfController');

// Obtener comprobante en PDF por id de reserva (requiere JWT)
router.get('/comprobante/:reserva_id', authMiddleware, generarComprobantePDF);

// Obtener Reporte Gerencial y Bitácora en PDF (requiere JWT)
router.get('/reporte-gerencial', authMiddleware, generarReporteGerencialPDF);

module.exports = router;