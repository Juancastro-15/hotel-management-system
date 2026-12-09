const db = require('../config/db');

async function registrarAuditoria({
  client = null,
  edificio_id,
  usuario = null,
  accion,
  modulo,
  entidad_id = null,
  detalle = ''
}) {
  try {
    const runner = client || db;
    await runner.query(
      `INSERT INTO auditoria_logs (
        edificio_id, usuario_id, usuario_nombre, usuario_rol,
        accion, modulo, entidad_id, detalle
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        edificio_id || usuario?.edificio_id || 1,
        usuario?.id || null,
        usuario?.nombre || usuario?.email || 'Sistema',
        usuario?.rol || 'operador',
        accion,
        modulo,
        entidad_id,
        detalle
      ]
    );
  } catch (err) {
    console.error('Advertencia al guardar auditoría:', err.message);
  }
}

module.exports = { registrarAuditoria };