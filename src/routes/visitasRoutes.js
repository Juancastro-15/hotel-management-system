const express = require('express');
const router = express.Router();
const verificarToken = require('../middlewares/authMiddleware');
const {
  obtenerVisitas,
  registrarVisita,
  marcarSalida,
  actualizarAutorizacion
} = require('../controllers/visitasController');

router.use(verificarToken);

router.get('/', obtenerVisitas);
router.post('/', registrarVisita);
router.patch('/:id/salida', marcarSalida);
router.patch('/:id/autorizacion', actualizarAutorizacion);

module.exports = router;