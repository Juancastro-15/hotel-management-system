const db = require('../config/db');
const { registrarAuditoria } = require('../utils/auditoria');

const verificarHabitacionEnEdificio = async (habitacionId, edificioId) => {
  if (!habitacionId) return false;
  const res = await db.query(
    'SELECT id FROM habitaciones WHERE id = $1 AND edificio_id = $2',
    [habitacionId, edificioId]
  );
  return res.rows.length > 0;
};

const esManillaDisponible = (manillaRow) => {
  const estadoNorm = String(manillaRow?.estado || '').toLowerCase().trim();
  const reutilizableVal = manillaRow?.reutilizable;
  const esReutilizable = reutilizableVal === undefined || reutilizableVal === null
    ? true
    : Boolean(reutilizableVal);
  return estadoNorm === 'libre' && esReutilizable;
};

const validarManilla = async (req, res) => {
  try {
    const codigo = String(req.query.codigo || req.query.codigo_manilla || '').trim();
    const edificioId = req.usuario?.edificio_id || req.query.edificio_id || 1;

    if (!codigo) {
      return res.status(400).json({
        valido: false,
        estado_validacion: 'vacio',
        mensaje: 'Ingresa un código de manilla para validar.'
      });
    }

    const resultado = await db.query(
      `SELECT *
       FROM manillas
       WHERE LOWER(TRIM(codigo_manilla)) = LOWER(TRIM($1)) AND edificio_id = $2
       LIMIT 1`,
      [codigo, edificioId]
    );

    if (resultado.rows.length === 0) {
      return res.json({
        valido: false,
        existe: false,
        estado_validacion: 'no_existe',
        estado: null,
        reutilizable: false,
        mensaje: `La manilla #${codigo} no existe en el inventario de este edificio.`
      });
    }

    const manilla = resultado.rows[0];
    const estadoNorm = String(manilla.estado || '').toLowerCase().trim();
    const disponible = esManillaDisponible(manilla);

    let estadoValidacion = 'no_disponible';
    if (disponible) {
      estadoValidacion = 'libre';
    } else if (estadoNorm === 'perdida') {
      estadoValidacion = 'perdida';
    } else if (estadoNorm === 'usada') {
      estadoValidacion = 'usada';
    } else if (estadoNorm === 'asignada' || estadoNorm === 'ocupada') {
      estadoValidacion = 'asignada';
    }

    return res.json({
      valido: disponible,
      existe: true,
      estado_validacion: estadoValidacion,
      estado: manilla.estado,
      reutilizable: disponible,
      manilla,
      mensaje: disponible
        ? `Manilla #${codigo} disponible y lista para asignar.`
        : `Manilla #${codigo} no disponible (estado actual: ${manilla.estado}, no reutilizable).`
    });
  } catch (err) {
    console.error('Error al validar manilla:', err);
    res.status(500).json({ error: 'Error interno al validar la manilla.' });
  }
};

const validarBoleta = async (req, res) => {
  try {
    const numeroBoleta = String(req.query.numero_boleta || req.query.boleta || '').trim();
    const habitacionId = req.query.habitacion_id ? parseInt(req.query.habitacion_id, 10) : null;
    const edificioId = req.usuario?.edificio_id || req.query.edificio_id || 1;

    if (!numeroBoleta) {
      return res.status(400).json({
        valido: false,
        estado_validacion: 'vacio',
        mensaje: 'Ingresa un número de boleta para validar.'
      });
    }

    const resultado = await db.query(
      `SELECT b.id, b.numero_boleta, b.habitacion_id, b.usada, b.edificio_id, h.numero AS numero_habitacion
       FROM boletas b
       LEFT JOIN habitaciones h ON b.habitacion_id = h.id
       WHERE b.numero_boleta = $1 AND b.edificio_id = $2
       LIMIT 1`,
      [numeroBoleta, edificioId]
    );

    if (resultado.rows.length === 0) {
      return res.json({
        valido: false,
        existe: false,
        estado_validacion: 'no_existe',
        mensaje: `La boleta #${numeroBoleta} no existe en este edificio.`
      });
    }

    const boleta = resultado.rows[0];

    if (habitacionId && Number(boleta.habitacion_id) !== habitacionId) {
      return res.json({
        valido: false,
        existe: true,
        corresponde_apartamento: false,
        usada: Boolean(boleta.usada),
        estado_validacion: 'apartamento_incorrecto',
        boleta,
        mensaje: `La boleta #${numeroBoleta} pertenece al apartamento #${boleta.numero_habitacion || boleta.habitacion_id}, no al seleccionado.`
      });
    }

    if (boleta.usada) {
      return res.json({
        valido: false,
        existe: true,
        corresponde_apartamento: true,
        usada: true,
        estado_validacion: 'usada',
        boleta,
        mensaje: `La boleta #${numeroBoleta} ya fue utilizada.`
      });
    }

    return res.json({
      valido: true,
      existe: true,
      corresponde_apartamento: true,
      usada: false,
      estado_validacion: 'disponible',
      boleta,
      mensaje: `Boleta #${numeroBoleta} válida y disponible para el apartamento #${boleta.numero_habitacion || boleta.habitacion_id}.`
    });
  } catch (err) {
    console.error('Error al validar boleta:', err);
    res.status(500).json({ error: 'Error interno al validar la boleta.' });
  }
};

const crearBoleta = async (req, res) => {
  const { numero_boleta, habitacion_id } = req.body;
  const edificioId = req.usuario?.edificio_id || 1;

  try {
    const valida = await verificarHabitacionEnEdificio(habitacion_id, edificioId);
    if (!valida) {
      return res.status(400).json({ error: 'La habitación no pertenece a este edificio o no existe.' });
    }

    const resultado = await db.query(
      'INSERT INTO boletas (numero_boleta, habitacion_id, usada, edificio_id) VALUES ($1, $2, false, $3) RETURNING *',
      [numero_boleta, habitacion_id, edificioId]
    );
    res.status(201).json({ mensaje: 'Boleta registrada con éxito', boleta: resultado.rows[0] });
  } catch (err) {
    console.error('Error al crear boleta:', err);
    res.status(500).json({ error: 'Error al registrar la boleta' });
  }
};

const registrarBoletasMasivas = async (req, res) => {
  const { habitacion_id, inicio, fin } = req.body;
  const edificioId = req.usuario?.edificio_id || 1;

  try {
    const inicioNum = parseInt(inicio, 10);
    const finNum = parseInt(fin, 10);

    if (isNaN(inicioNum) || isNaN(finNum) || finNum < inicioNum) {
      return res.status(400).json({ error: 'Rango de boletas inválido' });
    }

    const valida = await verificarHabitacionEnEdificio(habitacion_id, edificioId);
    if (!valida) {
      return res.status(400).json({ error: 'La habitación seleccionada no pertenece a este edificio.' });
    }

    for (let i = inicioNum; i <= finNum; i++) {
      const numero_boleta = String(i);
      try {
        await db.query(
          `INSERT INTO boletas (numero_boleta, habitacion_id, usada, edificio_id)
           VALUES ($1, $2, false, $3)
           ON CONFLICT (numero_boleta, edificio_id) DO NOTHING`,
          [numero_boleta, habitacion_id, edificioId]
        );
      } catch (conflictErr) {
        if (conflictErr.code === '42P10') {
          await db.query(
            `INSERT INTO boletas (numero_boleta, habitacion_id, usada, edificio_id)
             VALUES ($1, $2, false, $3)
             ON CONFLICT (numero_boleta) DO NOTHING`,
            [numero_boleta, habitacion_id, edificioId]
          );
        } else {
          throw conflictErr;
        }
      }
    }

    res.json({ mensaje: `Boletas desde ${inicio} hasta ${fin} creadas con éxito.` });
  } catch (err) {
    console.error('Error al registrar boletas masivas:', err);
    res.status(500).json({ error: 'Error interno del servidor al crear boletas' });
  }
};

const obtenerBoletas = async (req, res) => {
  try {
    const edificioId = req.usuario?.edificio_id || null;
    let query = `
      SELECT b.*, h.numero as numero_habitacion
      FROM boletas b
      LEFT JOIN habitaciones h ON b.habitacion_id = h.id
      WHERE 1=1
    `;
    const params = [];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND b.edificio_id = $${params.length}`;
    }

    query += ' ORDER BY b.id DESC';
    const resultado = await db.query(query, params);
    res.json(resultado.rows);
  } catch (err) {
    console.error('Error al obtener boletas:', err);
    res.status(500).json({ error: 'Error al obtener las boletas' });
  }
};

const crearManilla = async (req, res) => {
  const { codigo_manilla } = req.body;
  const edificioId = req.usuario?.edificio_id || 1;
  try {
    let resultado;
    try {
      resultado = await db.query(
        `INSERT INTO manillas (codigo_manilla, estado, reutilizable, edificio_id)
         VALUES ($1, 'libre', TRUE, $2) RETURNING *`,
        [codigo_manilla, edificioId]
      );
    } catch (err) {
      if (err.code === '42703') {
        resultado = await db.query(
          `INSERT INTO manillas (codigo_manilla, estado, edificio_id)
           VALUES ($1, 'libre', $2) RETURNING *`,
          [codigo_manilla, edificioId]
        );
      } else {
        throw err;
      }
    }
    res.status(201).json({ mensaje: 'Manilla registrada con éxito', manilla: resultado.rows[0] });
  } catch (err) {
    console.error('Error al crear manilla:', err);
    res.status(500).json({ error: 'Error al registrar la manilla' });
  }
};

const registrarManillasMasivas = async (req, res) => {
  const { inicio, fin } = req.body;
  const edificioId = req.usuario?.edificio_id || 1;
  try {
    const inicioNum = parseInt(inicio, 10);
    const finNum = parseInt(fin, 10);

    if (isNaN(inicioNum) || isNaN(finNum) || finNum < inicioNum) {
      return res.status(400).json({ error: 'Rango de manillas inválido' });
    }

    for (let i = inicioNum; i <= finNum; i++) {
      const codigo_manilla = String(i);
      try {
        await db.query(
          `INSERT INTO manillas (codigo_manilla, estado, reutilizable, edificio_id)
           VALUES ($1, 'libre', TRUE, $2)
           ON CONFLICT (codigo_manilla, edificio_id) DO NOTHING`,
          [codigo_manilla, edificioId]
        );
      } catch (conflictErr) {
        if (conflictErr.code === '42703') {
          await db.query(
            `INSERT INTO manillas (codigo_manilla, estado, edificio_id)
             VALUES ($1, 'libre', $2)
             ON CONFLICT (codigo_manilla, edificio_id) DO NOTHING`,
            [codigo_manilla, edificioId]
          );
        } else if (conflictErr.code === '42P10') {
          await db.query(
            `INSERT INTO manillas (codigo_manilla, estado, edificio_id)
             VALUES ($1, 'libre', $2)
             ON CONFLICT (codigo_manilla) DO NOTHING`,
            [codigo_manilla, edificioId]
          );
        } else {
          throw conflictErr;
        }
      }
    }

    res.json({ mensaje: `Manillas desde ${inicio} hasta ${fin} creadas con éxito.` });
  } catch (err) {
    console.error('Error al registrar manillas masivas:', err);
    res.status(500).json({ error: 'Error interno del servidor al crear manillas' });
  }
};

const obtenerManillas = async (req, res) => {
  try {
    const edificioId = req.usuario?.edificio_id || null;
    let query = 'SELECT * FROM manillas WHERE 1=1';
    const params = [];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' ORDER BY id DESC';
    const resultado = await db.query(query, params);
    const rows = resultado.rows.map(r => ({
      ...r,
      reutilizable: r.reutilizable === undefined || r.reutilizable === null
        ? String(r.estado || '').toLowerCase().trim() === 'libre'
        : Boolean(r.reutilizable)
    }));
    res.json(rows);
  } catch (err) {
    console.error('Error al obtener manillas:', err);
    res.status(500).json({ error: 'Error al obtener las manillas' });
  }
};

const actualizarEstadoManillaSeguro = async (client, { codigo, estado, reutilizable, motivo, edificioId }) => {
  const codigoLimpio = String(codigo || '').trim();
  if (!codigoLimpio) return;

  try {
    const params = [estado, Boolean(reutilizable), motivo || null, codigoLimpio];
    let sql = `
      UPDATE manillas
      SET estado = $1::estado_manilla_enum,
          reutilizable = $2,
          motivo_estado = $3,
          actualizado_en = NOW()
      WHERE LOWER(TRIM(codigo_manilla)) = LOWER(TRIM($4))
    `;
    if (edificioId) {
      params.push(edificioId);
      sql += ` AND edificio_id = $${params.length}`;
    }
    await client.query(sql, params);
  } catch (err) {
    // Fallback si aún no existe el ENUM o alguna columna opcional
    if (err.code === '42703' || err.code === '42804' || err.code === '22P02') {
      const paramsFallback = [estado, codigoLimpio];
      let sqlFallback = `
        UPDATE manillas
        SET estado = $1
        WHERE LOWER(TRIM(codigo_manilla)) = LOWER(TRIM($2))
      `;
      if (edificioId) {
        paramsFallback.push(edificioId);
        sqlFallback += ` AND edificio_id = $${paramsFallback.length}`;
      }
      await client.query(sqlFallback, paramsFallback);
    } else {
      throw err;
    }
  }
};

const reponerManilla = async (req, res) => {
  const manillaPerdida = String(
    req.body?.manilla_perdida ?? req.body?.codigo_anterior ?? req.body?.manilla_anterior ?? ''
  ).trim();
  const manillaNueva = String(
    req.body?.manilla_nueva ?? req.body?.codigo_nuevo ?? ''
  ).trim();
  const motivo = String(req.body?.motivo || 'Manilla perdida / extraviada').trim();
  const reservaId = req.body?.reserva_id || null;
  const edificioId = req.body?.edificio_id || req.usuario?.edificio_id || 1;

  if (!manillaPerdida || !manillaNueva) {
    return res.status(400).json({
      error: 'Debes indicar el código de la manilla perdida y el código de la nueva manilla.'
    });
  }

  if (manillaPerdida.toLowerCase() === manillaNueva.toLowerCase()) {
    return res.status(400).json({
      error: 'La manilla nueva debe tener un código diferente al de la manilla perdida.'
    });
  }

  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    const { rows: rowsNueva } = await client.query(
      `SELECT *
       FROM manillas
       WHERE LOWER(TRIM(codigo_manilla)) = LOWER(TRIM($1)) AND edificio_id = $2
       LIMIT 1 FOR UPDATE`,
      [manillaNueva, edificioId]
    );

    if (!rowsNueva.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({
        error: `La manilla #${manillaNueva} no existe en el inventario de este edificio.`
      });
    }

    const nuevaRow = rowsNueva[0];
    if (!esManillaDisponible(nuevaRow)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `La manilla #${manillaNueva} no está disponible (estado actual: ${nuevaRow.estado}, no reutilizable).`
      });
    }

    // Marcar manilla anterior como perdida y no reutilizable (nunca vuelve a libre)
    await actualizarEstadoManillaSeguro(client, {
      codigo: manillaPerdida,
      estado: 'perdida',
      reutilizable: false,
      motivo,
      edificioId
    });

    // Asignar manilla nueva y marcarla como no reutilizable
    await actualizarEstadoManillaSeguro(client, {
      codigo: manillaNueva,
      estado: 'asignada',
      reutilizable: false,
      motivo: 'Asignada por reposición',
      edificioId
    });

    try {
      if (reservaId) {
        await client.query(
          `UPDATE reservas
           SET manilla_titular = $1
           WHERE id = $2 AND LOWER(TRIM(COALESCE(manilla_titular, ''))) = LOWER(TRIM($3))`,
          [manillaNueva, reservaId, manillaPerdida]
        );
      } else {
        await client.query(
          `UPDATE reservas
           SET manilla_titular = $1
           WHERE edificio_id = $2 AND LOWER(TRIM(COALESCE(manilla_titular, ''))) = LOWER(TRIM($3))`,
          [manillaNueva, edificioId, manillaPerdida]
        );
      }
    } catch {
      // Ignora si no coincide como titular
    }

    try {
      await client.query(
        `UPDATE acompanantes
         SET codigo_manilla = $1
         WHERE LOWER(TRIM(COALESCE(codigo_manilla, ''))) = LOWER(TRIM($2))`,
        [manillaNueva, manillaPerdida]
      );
    } catch {
      // Ignora si no coincide como acompañante
    }

    await registrarAuditoria({
      client,
      edificio_id: edificioId,
      usuario: req.usuario,
      accion: 'MANILLA_REPONER',
      modulo: 'inventario',
      entidad_id: reservaId ? (parseInt(reservaId, 10) || null) : nuevaRow.id,
      detalle: `Reposición de manilla: #${manillaPerdida} marcada como 'perdida' (no reutilizable) y #${manillaNueva} asignada (motivo: ${motivo})`
    });

    await client.query('COMMIT');

    return res.status(200).json({
      mensaje: `Manilla #${manillaPerdida} marcada como perdida (no reutilizable) y manilla #${manillaNueva} asignada.`,
      manilla_perdida: { codigo: manillaPerdida, estado: 'perdida', reutilizable: false },
      manilla_nueva: { codigo: manillaNueva, estado: 'asignada', reutilizable: false }
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error al reponer manilla:', err);
    return res.status(500).json({ error: 'Error interno al procesar la reposición de manilla.' });
  } finally {
    client.release();
  }
};

module.exports = {
  validarManilla,
  validarBoleta,
  crearBoleta,
  registrarBoletasMasivas,
  obtenerBoletas,
  crearManilla,
  registrarManillasMasivas,
  obtenerManillas,
  reponerManilla,
  esManillaDisponible,
  actualizarEstadoManillaSeguro
};