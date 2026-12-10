const db = require('../config/db');

const obtenerAuditoriaLogs = async (req, res) => {
  try {
    const rol = String(req.usuario?.rol || '').toLowerCase();
    if (!['admin', 'administrador'].includes(rol)) {
      return res.status(403).json({
        mensaje: 'Solo los administradores pueden consultar la bitácora de auditoría.'
      });
    }

    const edificioId = req.usuario?.edificio_id || null;
    const limitNum = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);

    let query = `
      SELECT id, edificio_id, usuario_id, usuario_nombre, usuario_rol,
             accion, modulo, entidad_id, detalle, creado_en
      FROM auditoria_logs
      WHERE 1=1
    `;
    const params = [];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ` ORDER BY id DESC LIMIT $${params.length + 1}`;
    params.push(limitNum);

    const resultado = await db.query(query, params);
    res.json(resultado.rows);
  } catch (error) {
    console.error('Error al obtener bitácora de auditoría:', error);
    res.status(500).json({ error: 'Error interno al consultar la bitácora de auditoría.' });
  }
};

const obtenerReportes = async (req, res) => {
  try {
    const edificioId = req.usuario?.edificio_id || null;
    const params = [];
    const filtroEdificio = edificioId ? (params.push(edificioId), ` WHERE edificio_id = $1`) : '';

    const reservasOcupadasRes = await db.query(
      `SELECT COUNT(*)::int AS total FROM reservas${filtroEdificio ? `${filtroEdificio} AND` : ' WHERE'} estado IN ('ocupada', 'confirmada')`,
      params
    );

    const visitasRes = await db.query(
      `SELECT estado, COUNT(*)::int AS cantidad FROM visitas_personal${filtroEdificio} GROUP BY estado`,
      params
    );

    res.json({
      reservasOcupadas: reservasOcupadasRes.rows[0]?.total || 0,
      paquetesPendientes: 0,
      visitas: visitasRes.rows
    });
  } catch (error) {
    console.error('Error al obtener reportes:', error);
    res.status(500).json({ error: 'Error interno al generar los reportes.' });
  }
};

module.exports = {
  obtenerAuditoriaLogs,
  obtenerReportes
};