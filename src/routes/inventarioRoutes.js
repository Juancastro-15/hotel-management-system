const express = require('express');
const router = express.Router();
const verificarToken = require('../middlewares/authMiddleware');
const {
  validarManilla,
  validarBoleta,
  crearBoleta,
  crearManilla,
  obtenerBoletas,
  obtenerManillas,
  registrarBoletasMasivas,
  registrarManillasMasivas,
  reponerManilla
} = require('../controllers/inventarioController');

router.use(verificarToken);

// Validación visual en vivo para check-in y gestión de acompañantes
router.get('/validar-manilla', validarManilla);
router.get('/validar-boleta', validarBoleta);

router.post('/boletas', crearBoleta);
router.post('/boletas/masivo', registrarBoletasMasivas);
router.get('/boletas', obtenerBoletas);

router.post('/manillas', crearManilla);
router.post('/manillas/masivo', registrarManillasMasivas);
router.post('/manillas/reponer', reponerManilla);
router.get('/manillas', obtenerManillas);

module.exports = router;