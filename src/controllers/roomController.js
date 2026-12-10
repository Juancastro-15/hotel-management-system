const db = require('../config/db');
const { registrarAuditoria } = require('../utils/auditoria');

const obtenerFechaBogota = () => {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const y = partes.find(p => p.type === 'year')?.value;
  const m = partes.find(p => p.type === 'month')?.value;
  const d = partes.find(p => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
};

const normalizarFiltroHoy = (query) => {
  const raw = String(query.filtro_hoy || '').toLowerCase().trim();
  const porLlegar = raw === 'llegadas' || raw === 'por_llegar' || raw === 'por_llegar_hoy' ||
    ['1', 'true', 'yes', 'si'].includes(String(query.por_llegar_hoy || '').toLowerCase());
  const checkout = raw === 'salidas' || raw === 'checkout' || raw === 'checkout_hoy' ||
    ['1', 'true', 'yes', 'si'].includes(String(query.checkout_hoy || '').toLowerCase());
  return { porLlegar, checkout };
};

const obtenerHabitaciones = async (req, res) => {
  try {
    const { estado, tipo, page = 1, limit = 500, edificio_id: queryEdificioId } = req.query;
    const edificioId = req.usuario?.edificio_id || queryEdificioId || null;
    const rol = String(req.usuario?.rol || '').toLowerCase();
    const emailUsuario = String(req.usuario?.email || '').trim().toLowerCase();
    const hoyBogota = obtenerFechaBogota();
    const { porLlegar, checkout } = normalizarFiltroHoy(req.query);

    const paginaNum = Math.max(parseInt(page, 10) || 1, 1);
    const limiteNum = Math.max(parseInt(limit, 10) || 500, 1);
    const offset = (paginaNum - 1) * limiteNum;

    const buildBaseWhere = (paramsArr, alias = 'h') => {
      let where = ' WHERE 1=1';
      if (edificioId) {
        paramsArr.push(edificioId);
        where += ` AND ${alias}.edificio_id = $${paramsArr.length}`;
      }
      if (estado) {
        paramsArr.push(estado);
        where += ` AND ${alias}.estado = $${paramsArr.length}`;
      }
      if (tipo) {
        paramsArr.push(tipo);
        where += ` AND ${alias}.tipo ILIKE $${paramsArr.length}`;
      }
      if (rol === 'propietario' && emailUsuario) {
        paramsArr.push(emailUsuario);
        where += ` AND LOWER(COALESCE(${alias}.email_propietario, '')) = $${paramsArr.length}`;
      }
      if (porLlegar && !checkout) {
        paramsArr.push(hoyBogota);
        where += ` AND (
          (${alias}.fecha_ingreso IS NOT NULL AND (${alias}.fecha_ingreso AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date)
          OR EXISTS (
            SELECT 1 FROM reservas r
            WHERE r.habitacion_id = ${alias}.id
              AND (r.fecha_entrada AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date
              AND r.estado IN ('pendiente', 'confirmada', 'por llegar', 'ocupada')
          )
        )`;
      } else if (checkout && !porLlegar) {
        paramsArr.push(hoyBogota);
        where += ` AND (
          (${alias}.fecha_salida IS NOT NULL AND (${alias}.fecha_salida AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date)
          OR EXISTS (
            SELECT 1 FROM reservas r
            WHERE r.habitacion_id = ${alias}.id
              AND (r.fecha_salida AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date
              AND r.estado IN ('ocupada', 'confirmada')
          )
        )`;
      } else if (porLlegar && checkout) {
        paramsArr.push(hoyBogota);
        where += ` AND (
          (${alias}.fecha_ingreso IS NOT NULL AND (${alias}.fecha_ingreso AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date)
          OR (${alias}.fecha_salida IS NOT NULL AND (${alias}.fecha_salida AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date)
          OR EXISTS (
            SELECT 1 FROM reservas r
            WHERE r.habitacion_id = ${alias}.id
              AND (
                (r.fecha_entrada AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date
                OR (r.fecha_salida AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date
              )
              AND r.estado IN ('pendiente', 'confirmada', 'por llegar', 'ocupada')
          )
        )`;
      }
      return where;
    };

    const params = [];
    let query = `
      SELECT h.*,
        COALESCE(act.ocupantes_actuales, 0)::int AS ocupantes_actuales
      FROM habitaciones h
      LEFT JOIN LATERAL (
        SELECT (1 + COUNT(a.id))::int AS ocupantes_actuales
        FROM reservas r
        LEFT JOIN acompanantes a ON a.reserva_id = r.id
        WHERE r.habitacion_id = h.id
          AND r.estado = 'ocupada'
        GROUP BY r.id
        ORDER BY r.id DESC
        LIMIT 1
      ) act ON TRUE
    `;
    query += buildBaseWhere(params, 'h');
    query += ` ORDER BY h.id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limiteNum, offset);

    const resultado = await db.query(query, params);

    const countParams = [];
    const countQuery = `SELECT COUNT(*) FROM habitaciones h` + buildBaseWhere(countParams, 'h');
    const totalResult = await db.query(countQuery, countParams);
    const totalRegistros = parseInt(totalResult.rows[0].count, 10);

    res.json({
      total: totalRegistros,
      pagina_actual: paginaNum,
      total_paginas: Math.ceil(totalRegistros / limiteNum),
      fecha_referencia: hoyBogota,
      data: resultado.rows
    });
  } catch (error) {
    console.error('Error al obtener habitaciones:', error);
    res.status(500).json({ error: 'Error interno al obtener las habitaciones.' });
  }
};

const obtenerHabitacionPorId = async (req, res) => {
  try {
    const { id } = req.params;
    const edificioId = req.usuario?.edificio_id || null;
    const rol = String(req.usuario?.rol || '').toLowerCase();
    const emailUsuario = String(req.usuario?.email || '').trim().toLowerCase();

    let query = 'SELECT * FROM habitaciones WHERE id = $1';
    const params = [id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    if (rol === 'propietario' && emailUsuario) {
      params.push(emailUsuario);
      query += ` AND LOWER(COALESCE(email_propietario, '')) = $${params.length}`;
    }

    const resultado = await db.query(query, params);

    if (resultado.rows.length === 0) {
      return res.status(404).json({ error: 'Habitación no encontrada.' });
    }

    res.json(resultado.rows[0]);
  } catch (error) {
    console.error('Error al obtener la habitación:', error);
    res.status(500).json({ error: 'Error interno al obtener la habitación.' });
  }
};

const crearHabitacion = async (req, res) => {
  try {
    const {
      numero,
      tipo,
      precio_noche,
      estado,
      descripcion,
      capacidad,
      capacidad_maxima,
      nombres_propietario,
      apellidos_propietario,
      email_propietario,
      celular_propietario,
      edificio_id: bodyEdificioId
    } = req.body;

    const edificioId = req.usuario?.edificio_id || bodyEdificioId || 1;
    const capacidadVal = capacidad ?? capacidad_maxima ?? null;

    const habitacionExiste = await db.query(
      'SELECT * FROM habitaciones WHERE numero = $1 AND edificio_id = $2',
      [numero, edificioId]
    );
    if (habitacionExiste.rows.length > 0) {
      return res.status(400).json({ error: 'Ya existe una habitación registrada con ese número en este edificio.' });
    }

    let nuevaHabitacion;
    try {
      nuevaHabitacion = await db.query(
        `INSERT INTO habitaciones (
          numero, tipo, precio_noche, estado, descripcion, capacidad,
          nombres_propietario, apellidos_propietario, email_propietario, celular_propietario, edificio_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
        [
          numero,
          tipo,
          precio_noche,
          estado || 'Disponible',
          descripcion || null,
          capacidadVal !== null && capacidadVal !== '' ? parseInt(capacidadVal, 10) : null,
          nombres_propietario || null,
          apellidos_propietario || null,
          email_propietario || null,
          celular_propietario || null,
          edificioId
        ]
      );
    } catch (err) {
      if (err.code === '42703') {
        nuevaHabitacion = await db.query(
          `INSERT INTO habitaciones (
            numero, tipo, precio_noche, estado, descripcion,
            nombres_propietario, apellidos_propietario, email_propietario, celular_propietario, edificio_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [
            numero,
            tipo,
            precio_noche,
            estado || 'Disponible',
            descripcion || null,
            nombres_propietario || null,
            apellidos_propietario || null,
            email_propietario || null,
            celular_propietario || null,
            edificioId
          ]
        );
      } else {
        throw err;
      }
    }

    const creada = nuevaHabitacion.rows[0];

    await registrarAuditoria({
      edificio_id: creada.edificio_id || edificioId,
      usuario: req.usuario,
      accion: 'HABITACION_CREAR',
      modulo: 'habitaciones',
      entidad_id: creada.id,
      detalle: `Propiedad/Apto '${creada.numero}' (${creada.tipo || 'N/A'}) creada con estado '${creada.estado}'`
    });

    res.status(201).json({
      mensaje: '¡Propiedad creada con éxito!',
      habitacion: creada
    });
  } catch (error) {
    console.error('Error al crear habitación:', error);
    res.status(500).json({ error: 'Error interno al crear la habitación.' });
  }
};

const actualizarHabitacion = async (req, res) => {
  try {
    const { id } = req.params;
    const edificioId = req.usuario?.edificio_id || null;
    const {
      numero,
      tipo,
      precio_noche,
      estado,
      descripcion,
      capacidad,
      capacidad_maxima,
      nombres_propietario,
      apellidos_propietario,
      email_propietario,
      celular_propietario,
      proximo_huesped,
      fecha_ingreso,
      fecha_salida
    } = req.body;

    const tieneProximoHuesped = Object.prototype.hasOwnProperty.call(req.body, 'proximo_huesped');
    const tieneFechaIngreso = Object.prototype.hasOwnProperty.call(req.body, 'fecha_ingreso');
    const tieneFechaSalida = Object.prototype.hasOwnProperty.call(req.body, 'fecha_salida');
    const tieneCapacidad = Object.prototype.hasOwnProperty.call(req.body, 'capacidad') ||
      Object.prototype.hasOwnProperty.call(req.body, 'capacidad_maxima');
    const capacidadRaw = tieneCapacidad ? (capacidad ?? capacidad_maxima) : null;
    const capacidadNum = capacidadRaw !== null && capacidadRaw !== '' ? parseInt(capacidadRaw, 10) : null;

    const params = [
      numero ?? null,
      tipo ?? null,
      precio_noche ?? null,
      estado ?? null,
      descripcion ?? null,
      nombres_propietario ?? null,
      apellidos_propietario ?? null,
      email_propietario ?? null,
      celular_propietario ?? null,
      tieneProximoHuesped,
      tieneProximoHuesped ? proximo_huesped : null,
      tieneFechaIngreso,
      tieneFechaIngreso ? fecha_ingreso : null,
      tieneFechaSalida,
      tieneFechaSalida ? fecha_salida : null,
      id
    ];

    let query = `
      UPDATE habitaciones
      SET numero = COALESCE($1, numero),
          tipo = COALESCE($2, tipo),
          precio_noche = COALESCE($3, precio_noche),
          estado = COALESCE($4, estado),
          descripcion = COALESCE($5, descripcion),
          nombres_propietario = COALESCE($6, nombres_propietario),
          apellidos_propietario = COALESCE($7, apellidos_propietario),
          email_propietario = COALESCE($8, email_propietario),
          celular_propietario = COALESCE($9, celular_propietario),
          proximo_huesped = CASE WHEN $10 THEN $11 ELSE proximo_huesped END,
          fecha_ingreso = CASE WHEN $12 THEN $13 ELSE fecha_ingreso END,
          fecha_salida = CASE WHEN $14 THEN $15 ELSE fecha_salida END
      WHERE id = $16
    `;

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' RETURNING *';

    let habitacionActualizada = await db.query(query, params);

    if (tieneCapacidad && habitacionActualizada.rows.length > 0) {
      try {
        const capParams = [capacidadNum, id];
        let capQuery = 'UPDATE habitaciones SET capacidad = $1 WHERE id = $2';
        if (edificioId) {
          capParams.push(edificioId);
          capQuery += ` AND edificio_id = $${capParams.length}`;
        }
        capQuery += ' RETURNING *';
        habitacionActualizada = await db.query(capQuery, capParams);
      } catch (err) {
        if (err.code !== '42703') throw err;
      }
    }

    if (habitacionActualizada.rows.length === 0) {
      return res.status(404).json({ error: 'Habitación no encontrada para actualizar.' });
    }

    const actualizada = habitacionActualizada.rows[0];

    await registrarAuditoria({
      edificio_id: actualizada.edificio_id || edificioId || 1,
      usuario: req.usuario,
      accion: 'HABITACION_ACTUALIZAR',
      modulo: 'habitaciones',
      entidad_id: actualizada.id,
      detalle: `Apto '${actualizada.numero}' actualizado — Estado: '${actualizada.estado}'${actualizada.proximo_huesped ? ` | Próximo huésped: ${actualizada.proximo_huesped}` : ''}`
    });

    res.json({
      mensaje: '¡Propiedad actualizada con éxito!',
      habitacion: actualizada
    });
  } catch (error) {
    console.error('Error al actualizar habitación:', error);
    res.status(500).json({ error: 'Error interno al actualizar la habitación.' });
  }
};

const eliminarHabitacion = async (req, res) => {
  try {
    const { id } = req.params;
    const edificioId = req.usuario?.edificio_id || null;

    let query = 'DELETE FROM habitaciones WHERE id = $1';
    const params = [id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' RETURNING *';

    const resultado = await db.query(query, params);

    if (resultado.rows.length === 0) {
      return res.status(404).json({ error: 'Habitación no encontrada para eliminar.' });
    }

    const eliminada = resultado.rows[0];

    await registrarAuditoria({
      edificio_id: eliminada.edificio_id || edificioId || 1,
      usuario: req.usuario,
      accion: 'HABITACION_ELIMINAR',
      modulo: 'habitaciones',
      entidad_id: eliminada.id,
      detalle: `Propiedad/Apto '${eliminada.numero}' (ID ${eliminada.id}) eliminada`
    });

    res.json({ mensaje: '¡Habitación eliminada con éxito!' });
  } catch (error) {
    console.error('Error al eliminar habitación:', error);
    res.status(500).json({ error: 'Error interno al eliminar la habitación.' });
  }
};

module.exports = {
  obtenerHabitaciones,
  obtenerHabitacionPorId,
  crearHabitacion,
  actualizarHabitacion,
  eliminarHabitacion
};