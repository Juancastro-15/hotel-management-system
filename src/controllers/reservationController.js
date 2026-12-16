const db = require('../config/db');
const { registrarAuditoria } = require('../utils/auditoria');
const { esManillaDisponible, actualizarEstadoManillaSeguro } = require('./inventarioController');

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

const calcularNoches = (fechaEntrada, fechaSalida) => {
  const strEntrada = typeof fechaEntrada === 'string'
    ? fechaEntrada.split('T')[0]
    : new Date(fechaEntrada).toISOString().split('T')[0];
  const strSalida = typeof fechaSalida === 'string'
    ? fechaSalida.split('T')[0]
    : new Date(fechaSalida).toISOString().split('T')[0];

  const msEntrada = Date.parse(`${strEntrada}T00:00:00Z`);
  const msSalida = Date.parse(`${strSalida}T00:00:00Z`);
  if (Number.isNaN(msEntrada) || Number.isNaN(msSalida) || msSalida <= msEntrada) {
    return 0;
  }
  return Math.round((msSalida - msEntrada) / (1000 * 60 * 60 * 24));
};

const obtenerReservas = async (req, res) => {
  try {
    const { estado, cliente_id, habitacion_id, page = 1, limit = 10 } = req.query;
    const edificioId = req.usuario?.edificio_id || null;
    const rol = String(req.usuario?.rol || '').toLowerCase();
    const emailUsuario = String(req.usuario?.email || '').trim().toLowerCase();
    const hoyBogota = obtenerFechaBogota();
    const { porLlegar, checkout } = normalizarFiltroHoy(req.query);

    const paginaNum = Math.max(parseInt(page, 10) || 1, 1);
    const limiteNum = Math.max(parseInt(limit, 10) || 10, 1);
    const offset = (paginaNum - 1) * limiteNum;

    const aplicarFiltros = (paramsArr) => {
      let clause = ' WHERE 1=1';

      if (edificioId) {
        paramsArr.push(edificioId);
        clause += ` AND r.edificio_id = $${paramsArr.length}`;
      }

      if (estado) {
        paramsArr.push(estado);
        clause += ` AND r.estado = $${paramsArr.length}`;
      }

      if (cliente_id) {
        paramsArr.push(cliente_id);
        clause += ` AND r.cliente_id = $${paramsArr.length}`;
      }

      if (habitacion_id) {
        paramsArr.push(habitacion_id);
        clause += ` AND r.habitacion_id = $${paramsArr.length}`;
      }

      if (rol === 'propietario' && emailUsuario) {
        paramsArr.push(emailUsuario);
        clause += ` AND LOWER(COALESCE(h.email_propietario, '')) = $${paramsArr.length}`;
      }

      if (porLlegar && !checkout) {
        paramsArr.push(hoyBogota);
        clause += ` AND (r.fecha_entrada AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date`;
      } else if (checkout && !porLlegar) {
        paramsArr.push(hoyBogota);
        clause += ` AND (r.fecha_salida AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date`;
      } else if (porLlegar && checkout) {
        paramsArr.push(hoyBogota);
        clause += ` AND (
          (r.fecha_entrada AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date
          OR (r.fecha_salida AT TIME ZONE 'America/Bogota')::date = $${paramsArr.length}::date
        )`;
      }

      return clause;
    };

    const params = [];
    let query = `
      SELECT r.id, r.numero_orden_edificio, r.fecha_entrada, r.fecha_salida, r.estado, r.total, r.created_at,
             r.boleta, r.vehiculo, r.placa, r.observaciones,
             r.manilla_titular, r.tipo_documento_titular, r.foto_titular, r.edificio_id,
             u.id AS usuario_id, u.nombre AS usuario_nombre,
             c.id AS cliente_id, c.nombre AS cliente_nombre, c.documento AS cliente_documento,
             c.telefono AS cliente_telefono, c.pais AS cliente_pais,
             h.id AS habitacion_id, h.numero AS habitacion_numero, h.tipo AS habitacion_tipo, h.precio_noche,
             h.email_propietario, h.nombres_propietario, h.apellidos_propietario,
             (1 + COALESCE(ac.total_acompanantes, 0))::int AS total_ocupantes
      FROM reservas r
      LEFT JOIN usuarios u ON r.usuario_id = u.id
      LEFT JOIN clientes c ON r.cliente_id = c.id
      LEFT JOIN habitaciones h ON r.habitacion_id = h.id
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS total_acompanantes
        FROM acompanantes a
        WHERE a.reserva_id = r.id
      ) ac ON TRUE
    `;

    query += aplicarFiltros(params);
    query += ` ORDER BY r.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limiteNum, offset);

    const resultado = await db.query(query, params);

    const countParams = [];
    const countQuery = `
      SELECT COUNT(*)
      FROM reservas r
      LEFT JOIN habitaciones h ON r.habitacion_id = h.id
    ` + aplicarFiltros(countParams);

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

    const diffDays = calcularNoches(fecha_entrada, fecha_salida);
    if (diffDays <= 0) {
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

    const acompanantesLista = Array.isArray(huespedes_detalle) ? huespedes_detalle : [];
    const totalOcupantes = 1 + acompanantesLista.length;
    const capacidadSugerida = habitacion.capacidad ?? habitacion.capacidad_maxima ?? null;
    const excedeCupo = capacidadSugerida !== null && !Number.isNaN(Number(capacidadSugerida)) &&
      totalOcupantes > Number(capacidadSugerida);

    const manillaTitularLimpia = String(manilla_titular || '').trim();
    if (manillaTitularLimpia) {
      const mRes = await client.query(
        `SELECT * FROM manillas WHERE LOWER(TRIM(codigo_manilla)) = LOWER(TRIM($1)) AND edificio_id = $2 LIMIT 1 FOR UPDATE`,
        [manillaTitularLimpia, edificioFinalId]
      );
      if (mRes.rows.length > 0 && !esManillaDisponible(mRes.rows[0])) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `La manilla titular #${manillaTitularLimpia} no está disponible (estado: ${mRes.rows[0].estado}, no reutilizable).`
        });
      }
    }

    for (const acomp of acompanantesLista) {
      const codAcomp = String(acomp.manilla || acomp.codigo_manilla || '').trim();
      if (codAcomp) {
        const mAcompRes = await client.query(
          `SELECT * FROM manillas WHERE LOWER(TRIM(codigo_manilla)) = LOWER(TRIM($1)) AND edificio_id = $2 LIMIT 1 FOR UPDATE`,
          [codAcomp, edificioFinalId]
        );
        if (mAcompRes.rows.length > 0 && !esManillaDisponible(mAcompRes.rows[0])) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: `La manilla #${codAcomp} del acompañante no está disponible (estado: ${mAcompRes.rows[0].estado}, no reutilizable).`
          });
        }
      }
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
        observaciones || '', manillaTitularLimpia, tipo_documento_titular || 'CC', foto_titular || '',
        edificioFinalId, numeroOrdenEdificio
      ]
    );

    const reservaCreada = nuevaReserva.rows[0];

    if (manillaTitularLimpia) {
      await actualizarEstadoManillaSeguro(client, {
        codigo: manillaTitularLimpia,
        estado: 'asignada',
        reutilizable: false,
        motivo: `Asignada a reserva #${numeroOrdenEdificio}`,
        edificioId: edificioFinalId
      });
    }

    if (acompanantesLista.length > 0) {
      for (const acomp of acompanantesLista) {
        await client.query(
          `INSERT INTO acompanantes (reserva_id, nombres, apellidos, tipo_documento, documento, codigo_manilla, edad, pais, ciudad, foto)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            reservaCreada.id,
            acomp.nombres || acomp.nombre || '',
            acomp.apellidos || '',
            acomp.tipo_documento || 'CC',
            acomp.documento || '',
            acomp.manilla || acomp.codigo_manilla || '',
            acomp.edad || null,
            acomp.pais || 'COLOMBIA',
            acomp.ciudad || '',
            acomp.foto || ''
          ]
        );

        const codigoManillaAcomp = String(acomp.manilla || acomp.codigo_manilla || '').trim();
        if (codigoManillaAcomp) {
          await actualizarEstadoManillaSeguro(client, {
            codigo: codigoManillaAcomp,
            estado: 'asignada',
            reutilizable: false,
            motivo: `Asignada a acompañante en reserva #${numeroOrdenEdificio}`,
            edificioId: edificioFinalId
          });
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

    const advertenciaCupo = excedeCupo
      ? `Alerta de cupo: ${totalOcupantes} ocupantes registrados para una capacidad sugerida de ${capacidadSugerida} en el apto ${habitacion.numero}.`
      : null;

    await registrarAuditoria({
      client,
      edificio_id: edificioFinalId,
      usuario: req.usuario,
      accion: 'CHECKIN_CREAR_RESERVA',
      modulo: 'reservas',
      entidad_id: reservaCreada.id,
      detalle: `Reserva #${numeroOrdenEdificio} (ID ${reservaCreada.id}) - Apto ${habitacion.numero} - Ocupantes: ${totalOcupantes}${capacidadSugerida ? `/${capacidadSugerida}` : ''} - Boleta #${boletaLimpia} - Manilla titular #${manillaTitularLimpia || 'N/A'}`
    });

    await client.query('COMMIT');

    res.status(201).json({
      mensaje: '¡Check-In oficial completado con éxito, boleta validada y ocupantes registrados!',
      noches: diffDays,
      ocupantes_actuales: totalOcupantes,
      capacidad_sugerida: capacidadSugerida,
      excede_cupo: excedeCupo,
      advertencia_cupo: advertenciaCupo,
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

const aplicarCambioEstadoReserva = async (req, res, estadoForzado = null) => {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    const { id } = req.params;
    const estado = estadoForzado || req.body?.estado;
    const edificioId = req.usuario?.edificio_id || null;

    if (!estado) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Debes indicar el estado de la reserva.' });
    }

    let query = 'UPDATE reservas SET estado = $1 WHERE id = $2';
    const params = [estado, id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }
    query += ' RETURNING *';

    const resultado = await client.query(query, params);

    if (resultado.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Reserva no encontrada.' });
    }

    const reservaActualizada = resultado.rows[0];
    const habitacionId = reservaActualizada.habitacion_id;
    const edificioReserva = reservaActualizada.edificio_id || edificioId;

    if (estado === 'cancelada' || estado === 'finalizada') {
      if (edificioReserva) {
        await client.query('UPDATE habitaciones SET estado = $1 WHERE id = $2 AND edificio_id = $3', [
          'Disponible',
          habitacionId,
          edificioReserva
        ]);
      } else {
        await client.query('UPDATE habitaciones SET estado = $1 WHERE id = $2', ['Disponible', habitacionId]);
      }

      const acompManillas = await client.query(
        `SELECT codigo_manilla FROM acompanantes WHERE reserva_id = $1 AND COALESCE(codigo_manilla, '') <> ''`,
        [reservaActualizada.id]
      );
      const codigosManillas = [
        reservaActualizada.manilla_titular,
        ...acompManillas.rows.map(r => r.codigo_manilla)
      ].filter(Boolean);

      // Nunca vuelven a 'libre': quedan como 'usada' y no reutilizables
      for (const cod of codigosManillas) {
        await actualizarEstadoManillaSeguro(client, {
          codigo: cod,
          estado: 'usada',
          reutilizable: false,
          motivo: `Estancia ${estado} (reserva #${reservaActualizada.id})`,
          edificioId: edificioReserva
        });
      }

      if (estado === 'cancelada' && reservaActualizada.boleta) {
        if (edificioReserva) {
          await client.query(
            `UPDATE boletas SET usada = FALSE WHERE numero_boleta = $1 AND habitacion_id = $2 AND edificio_id = $3`,
            [reservaActualizada.boleta, habitacionId, edificioReserva]
          );
        } else {
          await client.query(
            `UPDATE boletas SET usada = FALSE WHERE numero_boleta = $1 AND habitacion_id = $2`,
            [reservaActualizada.boleta, habitacionId]
          );
        }
      }
    } else if (estado === 'ocupada' || estado === 'confirmada') {
      if (edificioReserva) {
        await client.query('UPDATE habitaciones SET estado = $1 WHERE id = $2 AND edificio_id = $3', [
          'Ocupada',
          habitacionId,
          edificioReserva
        ]);
      } else {
        await client.query('UPDATE habitaciones SET estado = $1 WHERE id = $2', ['Ocupada', habitacionId]);
      }
    }

    await registrarAuditoria({
      client,
      edificio_id: edificioReserva,
      usuario: req.usuario,
      accion: `RESERVA_ESTADO_${String(estado || '').toUpperCase()}`,
      modulo: 'reservas',
      entidad_id: reservaActualizada.id,
      detalle: `Reserva ID ${reservaActualizada.id} (Apto ID ${habitacionId}) cambió a estado '${estado}'`
    });

    await client.query('COMMIT');

    res.json({
      mensaje: `¡Reserva actualizada a estado '${estado}' con éxito!`,
      reserva: reservaActualizada
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error al actualizar reserva:', error);
    res.status(500).json({ error: 'Error interno al actualizar la reserva.' });
  } finally {
    client.release();
  }
};

const actualizarEstadoReserva = async (req, res) => aplicarCambioEstadoReserva(req, res, null);

const finalizarReservaCheckOut = async (req, res) => aplicarCambioEstadoReserva(req, res, 'finalizada');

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
  const { nombres, apellidos, tipo_documento, documento, manilla, codigo_manilla, edad, pais, ciudad, foto } = req.body;
  const codigoManillaLimpio = String(manilla || codigo_manilla || '').trim();
  const edificioId = req.usuario?.edificio_id || null;

  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    const reservaRes = edificioId
      ? await client.query('SELECT id, habitacion_id, edificio_id FROM reservas WHERE id = $1 AND edificio_id = $2', [reserva_id, edificioId])
      : await client.query('SELECT id, habitacion_id, edificio_id FROM reservas WHERE id = $1', [reserva_id]);

    if (reservaRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Reserva no encontrada en este edificio.' });
    }

    const reservaInfo = reservaRes.rows[0];
    const edificioFinalId = reservaInfo.edificio_id || edificioId;

    if (codigoManillaLimpio && edificioFinalId) {
      const manillaRes = await client.query(
        `SELECT * FROM manillas WHERE LOWER(TRIM(codigo_manilla)) = LOWER(TRIM($1)) AND edificio_id = $2 LIMIT 1 FOR UPDATE`,
        [codigoManillaLimpio, edificioFinalId]
      );
      if (manillaRes.rows.length > 0 && !esManillaDisponible(manillaRes.rows[0])) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `La manilla #${codigoManillaLimpio} no está disponible (estado: ${manillaRes.rows[0].estado}, no reutilizable).`
        });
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
      codigoManillaLimpio,
      edad || null,
      pais || 'COLOMBIA',
      ciudad || '',
      foto || ''
    ];

    const resultado = await client.query(query, values);

    if (codigoManillaLimpio) {
      await actualizarEstadoManillaSeguro(client, {
        codigo: codigoManillaLimpio,
        estado: 'asignada',
        reutilizable: false,
        motivo: `Asignada a acompañante en reserva #${reserva_id}`,
        edificioId: edificioFinalId
      });
    }

    const conteoOcupantesRes = await client.query(
      `SELECT (1 + COUNT(*))::int AS ocupantes_actuales FROM acompanantes WHERE reserva_id = $1`,
      [reserva_id]
    );
    const ocupantesActuales = conteoOcupantesRes.rows[0]?.ocupantes_actuales || 1;

    let capacidadSugerida = null;
    if (reservaInfo.habitacion_id) {
      const habRes = await client.query('SELECT * FROM habitaciones WHERE id = $1', [reservaInfo.habitacion_id]);
      if (habRes.rows[0]) {
        capacidadSugerida = habRes.rows[0].capacidad ?? habRes.rows[0].capacidad_maxima ?? null;
      }
    }

    const excedeCupo = capacidadSugerida !== null && !Number.isNaN(Number(capacidadSugerida)) &&
      ocupantesActuales > Number(capacidadSugerida);

    await registrarAuditoria({
      client,
      edificio_id: edificioFinalId,
      usuario: req.usuario,
      accion: 'AGREGAR_ACOMPANANTE',
      modulo: 'reservas',
      entidad_id: parseInt(reserva_id, 10) || null,
      detalle: `Acompañante '${`${nombres || ''} ${apellidos || ''}`.trim()}' (Doc: ${documento || 'N/A'}) agregado a reserva ID ${reserva_id}${codigoManillaLimpio ? ` con manilla #${codigoManillaLimpio}` : ''}`
    });

    await client.query('COMMIT');

    res.status(201).json({
      mensaje: 'Acompañante agregado y manilla actualizada exitosamente',
      ocupantes_actuales: ocupantesActuales,
      capacidad_sugerida: capacidadSugerida,
      excede_cupo: excedeCupo,
      advertencia_cupo: excedeCupo
        ? `Alerta de cupo: ahora hay ${ocupantesActuales} ocupantes (capacidad sugerida: ${capacidadSugerida}).`
        : null,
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
  finalizarReservaCheckOut,
  obtenerAcompanantesReserva,
  agregarAcompananteReserva
};