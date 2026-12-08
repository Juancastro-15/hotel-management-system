const db = require('../config/db');

const verificarHabitacionEnEdificio = async (habitacionId, edificioId) => {
  if (!habitacionId) return false;
  const res = await db.query(
    'SELECT id FROM habitaciones WHERE id = $1 AND edificio_id = $2',
    [habitacionId, edificioId]
  );
  return res.rows.length > 0;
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

    let insertadas = 0;

    for (let i = inicioNum; i <= finNum; i++) {
      const numero_boleta = String(i);
      let result;
      try {
        result = await db.query(
          `INSERT INTO boletas (numero_boleta, habitacion_id, usada, edificio_id)
           VALUES ($1, $2, false, $3)
           ON CONFLICT (numero_boleta, edificio_id) DO NOTHING`,
          [numero_boleta, habitacion_id, edificioId]
        );
      } catch (conflictErr) {
        if (conflictErr.code === '42P10') {
          result = await db.query(
            `INSERT INTO boletas (numero_boleta, habitacion_id, usada, edificio_id)
             VALUES ($1, $2, false, $3)
             ON CONFLICT (numero_boleta) DO NOTHING`,
            [numero_boleta, habitacion_id, edificioId]
          );
        } else {
          throw conflictErr;
        }
      }
      insertadas += result.rowCount || 0;
    }

    res.json({
      mensaje: `Proceso completado: ${insertadas} boleta(s) creadas (${inicio} al ${fin}).`,
      insertadas
    });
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
  crearBoleta,
  registrarBoletasMasivas,
  obtenerBoletas,
  crearManilla,
  registrarManillasMasivas,
  obtenerManillas
};