const express = require('express');
const router = express.Router();
const verificarToken = require('../middlewares/authMiddleware');
const {
  crearBoleta,
  crearManilla,
  obtenerBoletas,
  obtenerManillas,
  registrarBoletasMasivas,
  registrarManillasMasivas
} = require('../controllers/inventarioController');

router.use(verificarToken);

router.post('/boletas', crearBoleta);
router.post('/boletas/masivo', registrarBoletasMasivas);
router.get('/boletas', obtenerBoletas);

router.post('/manillas', crearManilla);
router.post('/manillas/masivo', registrarManillasMasivas);
router.get('/manillas', obtenerManillas);

module.exports = router;