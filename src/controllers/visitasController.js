const db = require('../config/db');
const { registrarAuditoria } = require('../utils/auditoria');

const obtenerVisitas = async (req, res) => {
  try {
    const edificioId = req.usuario?.edificio_id || null;
    let query = 'SELECT * FROM visitas_personal WHERE 1=1';
    const params = [];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' ORDER BY id DESC';
    const resultado = await db.query(query, params);
    res.json(resultado.rows);
  } catch (error) {
    console.error('Error al obtener visitas:', error);
    res.status(500).json({ error: 'Error al consultar la base de datos' });
  }
};

const registrarVisita = async (req, res) => {
  const {
    tipo,
    apartamento,
    tipo_doc,
    documento,
    nombre,
    primer_nombre,
    segundo_nombre,
    primer_apellido,
    segundo_apellido,
    detalles,
    rol,
    autorizacion,
    foto
  } = req.body;

  if (!tipo || !apartamento || !documento || !nombre) {
    return res.status(400).json({ error: 'Campos requeridos faltantes (tipo, apartamento, documento, nombre)' });
  }

  try {
    const edificioId = req.usuario?.edificio_id || 1;
    const registradoPor = req.usuario?.email || 'Sistema';

    const query = `
      INSERT INTO visitas_personal (
        tipo, apartamento, tipo_doc, documento, nombre,
        primer_nombre, segundo_nombre, primer_apellido, segundo_apellido,
        detalles, rol, autorizacion, estado, hora_entrada, registrado_por, foto, edificio_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'En Torre', NOW(), $13, $14, $15)
      RETURNING *;
    `;

    const values = [
      tipo,
      apartamento,
      tipo_doc || 'CC',
      documento,
      nombre,
      primer_nombre || null,
      segundo_nombre || null,
      primer_apellido || null,
      segundo_apellido || null,
      detalles || null,
      tipo === 'empleado' ? (rol || null) : null,
      tipo === 'visitante' ? (autorizacion || 'Autorizado') : null,
      registradoPor,
      foto || null,
      edificioId
    ];

    const resultado = await db.query(query, values);
    const registroCreado = resultado.rows[0];

    await registrarAuditoria({
      edificio_id: edificioId,
      usuario: req.usuario,
      accion: 'VISITA_REGISTRAR_INGRESO',
      modulo: 'visitas',
      entidad_id: registroCreado.id,
      detalle: `${tipo === 'empleado' ? 'Empleado' : 'Visitante'} '${nombre}' (Doc: ${documento}) ingresó a ${apartamento}${tipo === 'visitante' ? ` [${autorizacion || 'Autorizado'}]` : ''}`
    });

    res.status(201).json({ mensaje: 'Registro exitoso', registro: registroCreado });
  } catch (error) {
    console.error('Error al registrar visita:', error);
    res.status(500).json({ error: 'Error interno al guardar en la base de datos' });
  }
};

const marcarSalida = async (req, res) => {
  const { id } = req.params;
  const edificioId = req.usuario?.edificio_id || null;

  try {
    let query = `
      UPDATE visitas_personal
      SET estado = 'Retirado', hora_salida = NOW()
      WHERE id = $1
    `;
    const params = [id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' RETURNING *;';

    const resultado = await db.query(query, params);

    if (resultado.rows.length === 0) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }

    const registroActualizado = resultado.rows[0];

    await registrarAuditoria({
      edificio_id: registroActualizado.edificio_id || edificioId || 1,
      usuario: req.usuario,
      accion: 'VISITA_REGISTRAR_SALIDA',
      modulo: 'visitas',
      entidad_id: registroActualizado.id,
      detalle: `Salida registrada para '${registroActualizado.nombre}' (Doc: ${registroActualizado.documento}) en ${registroActualizado.apartamento}`
    });

    res.json({ mensaje: 'Salida registrada correctamente', registro: registroActualizado });
  } catch (error) {
    console.error('Error al registrar salida:', error);
    res.status(500).json({ error: 'Error al actualizar la salida' });
  }
};

const actualizarAutorizacion = async (req, res) => {
  const { id } = req.params;
  const { autorizacion } = req.body;
  const edificioId = req.usuario?.edificio_id || null;

  if (!['Autorizado', 'Pendiente', 'Rechazado'].includes(autorizacion)) {
    return res.status(400).json({ error: 'Estado de autorización no válido' });
  }

  try {
    let query = `
      UPDATE visitas_personal
      SET autorizacion = $1
      WHERE id = $2
    `;
    const params = [autorizacion, id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' RETURNING *;';

    const resultado = await db.query(query, params);

    if (resultado.rows.length === 0) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }

    const registroActualizado = resultado.rows[0];

    await registrarAuditoria({
      edificio_id: registroActualizado.edificio_id || edificioId || 1,
      usuario: req.usuario,
      accion: 'VISITA_ACTUALIZAR_AUTORIZACION',
      modulo: 'visitas',
      entidad_id: registroActualizado.id,
      detalle: `Autorización de '${registroActualizado.nombre}' (${registroActualizado.apartamento}) actualizada a '${autorizacion}'`
    });

    res.json({ mensaje: 'Estado de autorización actualizado', registro: registroActualizado });
  } catch (error) {
    console.error('Error al actualizar autorización:', error);
    res.status(500).json({ error: 'Error en la base de datos' });
  }
};

module.exports = {
  obtenerVisitas,
  registrarVisita,
  marcarSalida,
  actualizarAutorizacion
};