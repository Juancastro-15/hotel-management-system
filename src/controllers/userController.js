const pool = require('../config/db');
const bcrypt = require('bcrypt');

// Obtener usuarios del edificio autenticado (Solo Admin)
const obtenerUsuarios = async (req, res) => {
  try {
    const edificioId = req.usuario?.edificio_id || null;
    let query = 'SELECT id, nombre, email, rol, edificio_id FROM usuarios WHERE 1=1';
    const params = [];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' ORDER BY id ASC';
    const resultado = await pool.query(query, params);
    res.json(resultado.rows);
  } catch (error) {
    console.error('Error al obtener usuarios:', error);
    res.status(500).json({ mensaje: 'Error al consultar la base de datos' });
  }
};

// Actualizar usuario / rol (restringido al edificio del admin)
const actualizarUsuario = async (req, res) => {
  const { id } = req.params;
  const { nombre, email, rol } = req.body;
  const edificioId = req.usuario?.edificio_id || null;

  try {
    let query = 'UPDATE usuarios SET nombre = $1, email = $2, rol = $3 WHERE id = $4';
    const params = [nombre, email, rol, id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' RETURNING id, nombre, email, rol, edificio_id';
    const resultado = await pool.query(query, params);

    if (resultado.rows.length === 0) {
      return res.status(404).json({ mensaje: 'Usuario no encontrado' });
    }

    res.json({ mensaje: 'Usuario actualizado con éxito', usuario: resultado.rows[0] });
  } catch (error) {
    console.error('Error al actualizar usuario:', error);
    res.status(500).json({ mensaje: 'Error interno del servidor' });
  }
};

// Eliminar usuario (restringido al edificio del admin)
const eliminarUsuario = async (req, res) => {
  const { id } = req.params;
  const edificioId = req.usuario?.edificio_id || null;

  try {
    let query = 'DELETE FROM usuarios WHERE id = $1';
    const params = [id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' RETURNING *';
    const resultado = await pool.query(query, params);

    if (resultado.rows.length === 0) {
      return res.status(404).json({ mensaje: 'Usuario no encontrado' });
    }

    res.json({ mensaje: 'Usuario eliminado correctamente' });
  } catch (error) {
    console.error('Error al eliminar usuario:', error);
    res.status(500).json({ mensaje: 'Error al eliminar el usuario' });
  }
};

// Restablecer contraseña de un usuario (restringido al edificio del admin)
const restablecerPassword = async (req, res) => {
  const { id } = req.params;
  const { nuevoPassword } = req.body;
  const edificioId = req.usuario?.edificio_id || null;

  try {
    if (!nuevoPassword || nuevoPassword.length < 6) {
      return res.status(400).json({ mensaje: 'La contraseña debe tener al menos 6 caracteres' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(nuevoPassword, salt);

    let query = 'UPDATE usuarios SET password = $1 WHERE id = $2';
    const params = [hashedPassword, id];

    if (edificioId) {
      params.push(edificioId);
      query += ` AND edificio_id = $${params.length}`;
    }

    query += ' RETURNING id, email, edificio_id';
    const resultado = await pool.query(query, params);

    if (resultado.rows.length === 0) {
      return res.status(404).json({ mensaje: 'Usuario no encontrado' });
    }

    res.json({ mensaje: '¡Contraseña restablecida con éxito!' });
  } catch (error) {
    console.error('Error al restablecer contraseña:', error);
    res.status(500).json({ mensaje: 'Error interno del servidor' });
  }
};

module.exports = {
  obtenerUsuarios,
  actualizarUsuario,
  eliminarUsuario,
  restablecerPassword
};