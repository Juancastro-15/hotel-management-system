const express = require('express');
const router = express.Router();
const db = require('../config/db');
const verificarToken = require('../middleware/authMiddleware');
const verificarRol = require('../middleware/roleMiddleware');

router.get('/', verificarToken, verificarRol(['admin', 'administrador']), async (req, res) => {
  try {
    const edificioId = req.usuario?.edificio_id || 1;
    const { modulo, limit = 200 } = req.query;
    const limiteNum = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 500);

    const params = [edificioId];
    let query = `
      SELECT id, edificio_id, usuario_id, usuario_nombre, usuario_rol,
             accion, modulo, entidad_id, detalle, creado_en
      FROM auditoria_logs
      WHERE edificio_id = $1
    `;

    if (modulo && modulo !== 'todos') {
      params.push(modulo);
      query += ` AND modulo = $${params.length}`;
    }

    params.push(limiteNum);
    query += ` ORDER BY creado_en DESC LIMIT $${params.length}`;

    const result = await db.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error al consultar auditoría:', error);
    res.status(500).json({ error: 'Error al obtener el historial de auditoría.' });
  }
});

module.exports = router;