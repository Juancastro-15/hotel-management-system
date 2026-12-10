const db = require('../config/db');

const obtenerClientes = async (req, res) => {
  try {
    const edificioId = req.usuario?.edificio_id || null;

    if (edificioId) {
      try {
        const resultado = await db.query(
          'SELECT * FROM clientes WHERE edificio_id = $1 ORDER BY id ASC',
          [edificioId]
        );
        return res.json(resultado.rows);
      } catch (err) {
        if (err.code !== '42703') throw err;
      }
    }

    const resultado = await db.query('SELECT * FROM clientes ORDER BY id ASC');
    res.json(resultado.rows);
  } catch (error) {
    console.error('Error al obtener clientes:', error);
    res.status(500).json({ error: 'Error interno al obtener los clientes.' });
  }
};

const crearCliente = async (req, res) => {
  try {
    const { nombre, email, telefono, documento } = req.body;
    const edificioId = req.usuario?.edificio_id || 1;
    const emailCliente = email || `cliente_${documento || Date.now()}@edificio.local`;

    try {
      const clienteExiste = await db.query(
        'SELECT * FROM clientes WHERE edificio_id = $1 AND (documento = $2 OR email = $3) LIMIT 1',
        [edificioId, documento, emailCliente]
      );

      if (clienteExiste.rows.length > 0) {
        const actualizado = await db.query(
          `UPDATE clientes
           SET nombre = COALESCE(NULLIF($1, ''), nombre),
               telefono = COALESCE(NULLIF($2, ''), telefono)
           WHERE id = $3
           RETURNING *`,
          [nombre, telefono, clienteExiste.rows[0].id]
        );
        return res.status(200).json({
          mensaje: 'Cliente existente recuperado y actualizado.',
          cliente: actualizado.rows[0],
          id: actualizado.rows[0].id
        });
      }

      const nuevoCliente = await db.query(
        `INSERT INTO clientes (nombre, email, telefono, documento, edificio_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [nombre, emailCliente, telefono, documento, edificioId]
      );

      return res.status(201).json({
        mensaje: '¡Cliente registrado con éxito!',
        cliente: nuevoCliente.rows[0],
        id: nuevoCliente.rows[0].id
      });
    } catch (err) {
      if (err.code === '23505') {
        const existente = await db.query(
          'SELECT * FROM clientes WHERE documento = $1 OR email = $2 LIMIT 1',
          [documento, emailCliente]
        );
        if (existente.rows.length > 0) {
          return res.status(200).json({
            mensaje: 'Cliente existente recuperado.',
            cliente: existente.rows[0],
            id: existente.rows[0].id
          });
        }
      }
      if (err.code !== '42703') throw err;
    }

    // Fallback si la tabla clientes aún no tiene columna edificio_id
    const clienteExiste = await db.query(
      'SELECT * FROM clientes WHERE documento = $1 OR email = $2 LIMIT 1',
      [documento, emailCliente]
    );

    if (clienteExiste.rows.length > 0) {
      return res.status(200).json({
        mensaje: 'Cliente existente recuperado.',
        cliente: clienteExiste.rows[0],
        id: clienteExiste.rows[0].id
      });
    }

    const nuevoCliente = await db.query(
      `INSERT INTO clientes (nombre, email, telefono, documento)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [nombre, emailCliente, telefono, documento]
    );

    res.status(201).json({
      mensaje: '¡Cliente registrado con éxito!',
      cliente: nuevoCliente.rows[0],
      id: nuevoCliente.rows[0].id
    });
  } catch (error) {
    console.error('Error al registrar cliente:', error);
    res.status(500).json({ error: 'Error interno al registrar el cliente.' });
  }
};

module.exports = {
  obtenerClientes,
  crearCliente
};