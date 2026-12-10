const db = require('../config/db');

const verificarHabitacionEnEdificio = async (habitacionId, edificioId) => {
  if (!habitacionId) return false;
  const res = await db.query(
    'SELECT id FROM habitaciones WHERE id = $1 AND edificio_id = $2',
    [habitacionId, edificioId]
  );
  return res.rows.length > 0;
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
      `SELECT id, codigo_manilla, estado, edificio_id
       FROM manillas
       WHERE codigo_manilla = $1 AND edificio_id = $2
       LIMIT 1`,
      [codigo, edificioId]
    );

    if (resultado.rows.length === 0) {
      return res.json({
        valido: false,
        existe: false,
        estado_validacion: 'no_existe',
        estado: null,
        mensaje: `La manilla #${codigo} no existe en el inventario de este edificio.`
      });
    }

    const manilla = resultado.rows[0];
    const estadoNorm = String(manilla.estado || '').toLowerCase().trim();
    const estaLibre = estadoNorm === 'libre';

    return res.json({
      valido: estaLibre,
      existe: true,
      estado_validacion: estaLibre ? 'libre' : 'asignada',
      estado: manilla.estado,
      manilla,
      mensaje: estaLibre
        ? `Manilla #${codigo} disponible y lista para asignar.`
        : `Manilla #${codigo} no disponible (estado actual: ${manilla.estado}).`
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
    const resultado = await db.query(
      `INSERT INTO manillas (codigo_manilla, estado, edificio_id) VALUES ($1, 'libre', $2) RETURNING *`,
      [codigo_manilla, edificioId]
    );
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
          `INSERT INTO manillas (codigo_manilla, estado, edificio_id)
           VALUES ($1, 'libre', $2)
           ON CONFLICT (codigo_manilla, edificio_id) DO NOTHING`,
          [codigo_manilla, edificioId]
        );
      } catch (conflictErr) {
        if (conflictErr.code === '42P10') {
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
    res.json(resultado.rows);
  } catch (err) {
    console.error('Error al obtener manillas:', err);
    res.status(500).json({ error: 'Error al obtener las manillas' });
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
  obtenerManillas
};