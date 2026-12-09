const db = require('../config/db');
const { registrarAuditoria } = require('../utils/auditoria');

const obtenerReservas = async (req, res) => {
  try {
    const { estado, cliente_id, page = 1, limit = 10 } = req.query;
    const edificioId = req.usuario?.edificio_id || null;
    const paginaNum = Math.max(parseInt(page, 10) || 1, 1);
    const limiteNum = Math.max(parseInt(limit, 10) || 10, 1);
    const offset = (paginaNum - 1) * limiteNum;

    let query = `
      SELECT r.id, r.numero_orden_edificio, r.fecha_entrada, r.fecha_salida, r.estado, r.total, r.created_at,
             r.boleta, r.vehiculo, r.placa, r.observaciones,
             r.manilla_titular, r.tipo_documento_titular, r.foto_titular, r.edificio_id,
             u.id AS usuario_id, u.nombre AS usuario_nombre,
             c.id AS cliente_id, c.nombre AS cliente_nombre, c.documento AS cliente_documento,
             c.telefono AS cliente_telefono, c.pais AS cliente_pais,
             h.id AS habitacion_id, h.numero AS habitacion_numero, h.tipo AS habitacion_tipo, h.precio_noche
      FROM reservas r
      LEFT JOIN usuarios u ON r.usuario_id = u.id
      LEFT JOIN clientes c ON r.cliente_id = c.id
      LEFT JOIN habitaciones h ON r.habitacion_id = h.id
      WHERE 1=1
    `;
    const params = [];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND r.edificio_id = $${params.length}`;
    }

    if (estado) {
      params.push(estado);
      query += ` AND r.estado = $${params.length}`;
    }

    if (cliente_id) {
      params.push(cliente_id);
      query += ` AND r.cliente_id = $${params.length}`;
    }

    query += ` ORDER BY r.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limiteNum, offset);

    const resultado = await db.query(query, params);

    let countQuery = 'SELECT COUNT(*) FROM reservas WHERE 1=1';
    const countParams = [];

    if (edificioId) {
      countParams.push(edificioId);
      countQuery += ` AND edificio_id = $${countParams.length}`;
    }
    if (estado) {
      countParams.push(estado);
      countQuery += ` AND estado = $${countParams.length}`;
    }
    if (cliente_id) {
      countParams.push(cliente_id);
      countQuery += ` AND cliente_id = $${countParams.length}`;
    }

    const totalResult = await db.query(countQuery, countParams);
    const totalRegistros = parseInt(totalResult.rows[0].count, 10);

    res.json({
      total: totalRegistros,
      pagina_actual: paginaNum,
      total_paginas: Math.ceil(totalRegistros / limiteNum),
      data: resultado.rows
    });
  } catch (error) {
    console.error('Error al obtener reservas:', error);
    res.status(500).json({ error: 'Error interno al obtener las reservas.' });
  }
};

const crearReserva = async (req, res) => {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    const {
      cliente_id, habitacion_id, fecha_entrada, fecha_salida,
      estado: estadoReq, total: totalReq, boleta: numeroBoleta,
      vehiculo, placa, observaciones,
      manilla_titular, tipo_documento_titular, foto_titular,
      huespedes_detalle
    } = req.body;

    const usuario_id = req.usuario.id;
    const edificioId = req.usuario?.edificio_id || 1;
    const boletaLimpia = typeof numeroBoleta === 'string' ? numeroBoleta.trim() : '';

    if (!boletaLimpia) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'El número de boleta es obligatorio para autorizar el Check-In.' });
    }

    const habQuery = await client.query(
      'SELECT * FROM habitaciones WHERE id = $1 AND edificio_id = $2',
      [habitacion_id, edificioId]
    );
    if (habQuery.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'La habitación especificada no existe o no pertenece a este edificio.' });
    }
    const habitacion = habQuery.rows[0];
    const edificioFinalId = habitacion.edificio_id || edificioId;

    const boletaQuery = await client.query(
      'SELECT * FROM boletas WHERE numero_boleta = $1 AND habitacion_id = $2 AND edificio_id = $3 FOR UPDATE',
      [boletaLimpia, habitacion_id, edificioFinalId]
    );

    if (boletaQuery.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'El número de boleta ingresado no es válido o no corresponde a este apartamento.' });
    }

    const boleta = boletaQuery.rows[0];
    if (boleta.usada) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Esta boleta ya fue utilizada previamente en otro registro.' });
    }

    const clienteQuery = await client.query('SELECT * FROM clientes WHERE id = $1', [cliente_id]);
    if (clienteQuery.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'El cliente especificado no existe.' });
    }

    const start = new Date(fecha_entrada);
    const end = new Date(fecha_salida);
    const diffTime = Math.abs(end - start);
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays <= 0 || isNaN(diffDays) || start >= end) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'La fecha de salida debe ser posterior a la fecha de entrada.' });
    }

    const solapamientoQuery = `
      SELECT * FROM reservas
      WHERE habitacion_id = $1
        AND edificio_id = $2
        AND estado IN ('pendiente', 'confirmada', 'ocupada')
        AND NOT (fecha_salida <= $3 OR fecha_entrada >= $4);
    `;
    const reservasExistentes = await client.query(solapamientoQuery, [
      habitacion_id,
      edificioFinalId,
      fecha_entrada,
      fecha_salida
    ]);

    if (reservasExistentes.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'La habitación ya no se encuentra disponible para el rango de fechas seleccionado.'
      });
    }

    await client.query(
      'SELECT id FROM reservas WHERE edificio_id = $1 FOR UPDATE',
      [edificioFinalId]
    );

    const ordenQuery = await client.query(
      `SELECT COALESCE(MAX(numero_orden_edificio), 0) + 1 AS siguiente_orden
       FROM reservas
       WHERE edificio_id = $1`,
      [edificioFinalId]
    );
    const numeroOrdenEdificio = parseInt(ordenQuery.rows[0].siguiente_orden, 10);

    const precioNoche = parseFloat(habitacion.precio_noche || habitacion.precio || 0);
    const total = totalReq !== undefined && totalReq !== null && totalReq !== '' ? parseFloat(totalReq) : (diffDays * precioNoche);
    const estadoFinal = estadoReq || 'ocupada';

    const nuevaReserva = await client.query(
      `INSERT INTO reservas (
        usuario_id, cliente_id, habitacion_id, fecha_entrada, fecha_salida,
        estado, total, boleta, vehiculo, placa, observaciones,
        manilla_titular, tipo_documento_titular, foto_titular, edificio_id, numero_orden_edificio
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING *`,
      [
        usuario_id, cliente_id, habitacion_id, fecha_entrada, fecha_salida,
        estadoFinal, total, boletaLimpia, vehiculo || 'NO', placa || '',
        observaciones || '', manilla_titular || '', tipo_documento_titular || 'CC', foto_titular || '',
        edificioFinalId, numeroOrdenEdificio
      ]
    );

    const reservaCreada = nuevaReserva.rows[0];

    if (manilla_titular) {
      await client.query(
        `UPDATE manillas SET estado = 'asignada' WHERE codigo_manilla = $1 AND edificio_id = $2`,
        [manilla_titular, edificioFinalId]
      );
    }

    if (huespedes_detalle && Array.isArray(huespedes_detalle) && huespedes_detalle.length > 0) {
      for (const acomp of huespedes_detalle) {
        await client.query(
          `INSERT INTO acompanantes (reserva_id, nombres, apellidos, tipo_documento, documento, codigo_manilla, edad, pais, ciudad, foto)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            reservaCreada.id,
            acomp.nombres || acomp.nombre || '',
            acomp.apellidos || '',
            acomp.tipo_documento || 'CC',
            acomp.documento || '',
            acomp.manilla || '',
            acomp.edad || null,
            acomp.pais || 'COLOMBIA',
            acomp.ciudad || '',
            acomp.foto || ''
          ]
        );

        if (acomp.manilla) {
          await client.query(
            `UPDATE manillas SET estado = 'asignada' WHERE codigo_manilla = $1 AND edificio_id = $2`,
            [acomp.manilla, edificioFinalId]
          );
        }
      }
    }

    await client.query('UPDATE boletas SET usada = TRUE WHERE id = $1 AND edificio_id = $2', [boleta.id, edificioFinalId]);

    const estadoHabitacion = (estadoFinal === 'ocupada' || estadoFinal === 'confirmada') ? 'Ocupada' : 'Reservado / Por llegar';
    await client.query('UPDATE habitaciones SET estado = $1 WHERE id = $2 AND edificio_id = $3', [
      estadoHabitacion,
      habitacion_id,
      edificioFinalId
    ]);

    await registrarAuditoria({
      client,
      edificio_id: edificioFinalId,
      usuario: req.usuario,
      accion: 'CHECKIN_CREAR_RESERVA',
      modulo: 'reservas',
      entidad_id: reservaCreada.id,
      detalle: `Reserva #${numeroOrdenEdificio} (ID ${reservaCreada.id}) - Apto ${habitacion.numero} - Boleta #${boletaLimpia} - Manilla titular #${manilla_titular || 'N/A'}`
    });

    await client.query('COMMIT');

    res.status(201).json({
      mensaje: '¡Check-In oficial completado con éxito, boleta validada y ocupantes registrados!',
      noches: diffDays,
      reserva: reservaCreada
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error al crear reserva con boleta:', error);
    res.status(500).json({ error: 'Error interno al procesar el Check-In.' });
  } finally {
    client.release();
  }
};

const actualizarEstadoReserva = async (req, res) => {
  try {
    const { id } = req.params;
    const { estado } = req.body;
    const edificioId = req.usuario?.edificio_id || null;

    let query = 'UPDATE reservas SET estado = $1 WHERE id = $2';
    const params = [estado, id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }
    query += ' RETURNING *';

    const resultado = await db.query(query, params);

    if (resultado.rows.length === 0) {
      return res.status(404).json({ error: 'Reserva no encontrada.' });
    }

    const reservaActualizada = resultado.rows[0];
    const habitacionId = reservaActualizada.habitacion_id;
    const edificioReserva = reservaActualizada.edificio_id || edificioId;

    if (estado === 'cancelada' || estado === 'finalizada') {
      if (edificioReserva) {
        await db.query('UPDATE habitaciones SET estado = $1 WHERE id = $2 AND edificio_id = $3', [
          'Disponible',
          habitacionId,
          edificioReserva
        ]);
      } else {
        await db.query('UPDATE habitaciones SET estado = $1 WHERE id = $2', ['Disponible', habitacionId]);
      }
    } else if (estado === 'ocupada' || estado === 'confirmada') {
      if (edificioReserva) {
        await db.query('UPDATE habitaciones SET estado = $1 WHERE id = $2 AND edificio_id = $3', [
          'Ocupada',
          habitacionId,
          edificioReserva
        ]);
      } else {
        await db.query('UPDATE habitaciones SET estado = $1 WHERE id = $2', ['Ocupada', habitacionId]);
      }
    }

    await registrarAuditoria({
      edificio_id: edificioReserva,
      usuario: req.usuario,
      accion: `RESERVA_ESTADO_${String(estado || '').toUpperCase()}`,
      modulo: 'reservas',
      entidad_id: reservaActualizada.id,
      detalle: `Reserva ID ${reservaActualizada.id} (Apto ID ${habitacionId}) cambió a estado '${estado}'`
    });

    res.json({
      mensaje: `¡Reserva actualizada a estado '${estado}' con éxito!`,
      reserva: reservaActualizada
    });
  } catch (error) {
    console.error('Error al actualizar reserva:', error);
    res.status(500).json({ error: 'Error interno al actualizar la reserva.' });
  }
};

const obtenerAcompanantesReserva = async (req, res) => {
  const { reserva_id } = req.params;
  const edificioId = req.usuario?.edificio_id || null;

  try {
    if (edificioId) {
      const checkReserva = await db.query(
        'SELECT id FROM reservas WHERE id = $1 AND edificio_id = $2',
        [reserva_id, edificioId]
      );
      if (checkReserva.rows.length === 0) {
        return res.status(404).json({ error: 'Reserva no encontrada en este edificio.' });
      }
    }

    const query = `SELECT * FROM acompanantes WHERE reserva_id = $1 ORDER BY id ASC`;
    const resultado = await db.query(query, [reserva_id]);
    res.json(resultado.rows);
  } catch (error) {
    console.error('Error al obtener acompañantes:', error);
    res.status(500).json({ error: 'Error al obtener los acompañantes de la reserva.' });
  }
};

const agregarAcompananteReserva = async (req, res) => {
  const { reserva_id } = req.params;
  const { nombres, apellidos, tipo_documento, documento, manilla, edad, pais, ciudad, foto } = req.body;
  const edificioId = req.usuario?.edificio_id || null;

  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    const reservaRes = edificioId
      ? await client.query('SELECT id, edificio_id FROM reservas WHERE id = $1 AND edificio_id = $2', [reserva_id, edificioId])
      : await client.query('SELECT id, edificio_id FROM reservas WHERE id = $1', [reserva_id]);

    if (reservaRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Reserva no encontrada en este edificio.' });
    }

    const edificioFinalId = reservaRes.rows[0].edificio_id || edificioId;

    if (manilla && edificioFinalId) {
      const manillaRes = await client.query(
        `SELECT estado FROM manillas WHERE codigo_manilla = $1 AND edificio_id = $2 FOR UPDATE`,
        [manilla, edificioFinalId]
      );
      if (manillaRes.rows.length > 0 && (manillaRes.rows[0].estado || '').toLowerCase() !== 'libre') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `La manilla #${manilla} ya se encuentra asignada o no está libre.` });
      }
    }

    const query = `
      INSERT INTO acompanantes (reserva_id, nombres, apellidos, tipo_documento, documento, codigo_manilla, edad, pais, ciudad, foto)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `;
    const values = [
      reserva_id,
      nombres || '',
      apellidos || '',
      tipo_documento || 'CC',
      documento || '',
      manilla || '',
      edad || null,
      pais || 'COLOMBIA',
      ciudad || '',
      foto || ''
    ];

    const resultado = await client.query(query, values);

    if (manilla) {
      if (edificioFinalId) {
        await client.query(
          `UPDATE manillas SET estado = 'asignada' WHERE codigo_manilla = $1 AND edificio_id = $2`,
          [manilla, edificioFinalId]
        );
      } else {
        await client.query(
          `UPDATE manillas SET estado = 'asignada' WHERE codigo_manilla = $1`,
          [manilla]
        );
      }
    }

    await registrarAuditoria({
      client,
      edificio_id: edificioFinalId,
      usuario: req.usuario,
      accion: 'AGREGAR_ACOMPANANTE',
      modulo: 'reservas',
      entidad_id: parseInt(reserva_id, 10) || null,
      detalle: `Acompañante '${`${nombres || ''} ${apellidos || ''}`.trim()}' (Doc: ${documento || 'N/A'}) agregado a reserva ID ${reserva_id}${manilla ? ` con manilla #${manilla}` : ''}`
    });

    await client.query('COMMIT');

    res.status(201).json({
      mensaje: 'Acompañante agregado y manilla actualizada exitosamente',
      acompanante: resultado.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error al agregar acompañante:', error);
    res.status(500).json({ error: 'Error al registrar el acompañante en la base de datos.' });
  } finally {
    client.release();
  }
};

module.exports = {
  obtenerReservas,
  crearReserva,
  actualizarEstadoReserva,
  obtenerAcompanantesReserva,
  agregarAcompananteReserva
};