const express = require('express');
const router = express.Router();
const verificarToken = require('../middlewares/authMiddleware');
const verificarRol = require('../middlewares/roleMiddleware');
const {
  obtenerHabitaciones,
  obtenerHabitacionPorId,
  crearHabitacion,
  actualizarHabitacion,
  eliminarHabitacion
} = require('../controllers/roomController');

router.get('/', verificarToken, obtenerHabitaciones);
router.get('/:id', verificarToken, obtenerHabitacionPorId);

router.post('/', verificarToken, verificarRol(['admin', 'administrador']), crearHabitacion);
router.delete('/:id', verificarToken, verificarRol(['admin', 'administrador']), eliminarHabitacion);

router.put(
  '/:id',
  verificarToken,
  verificarRol(['admin', 'administrador', 'recepcionista', 'operador', 'propietario']),
  actualizarHabitacion
);

module.exports = router;