const db = require('../config/db');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const registrarUsuario = async (req, res) => {
  try {
    const { nombre, email, password, rol, edificio_id } = req.body;

    const usuarioExiste = await db.query('SELECT * FROM usuarios WHERE email = $1', [email]);
    if (usuarioExiste.rows.length > 0) {
      return res.status(400).json({ error: 'El correo electrónico ya está registrado.' });
    }

    let edificioFinalId = edificio_id ? parseInt(edificio_id, 10) : null;
    if (!edificioFinalId) {
      const defEdificio = await db.query('SELECT id FROM edificios ORDER BY id ASC LIMIT 1');
      edificioFinalId = defEdificio.rows[0]?.id || null;
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const nuevoUsuario = await db.query(
      `INSERT INTO usuarios (nombre, email, password, rol, edificio_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, nombre, email, rol, edificio_id, created_at`,
      [nombre, email, hashedPassword, rol || 'recepcionista', edificioFinalId]
    );

    res.status(201).json({
      mensaje: '¡Usuario registrado con éxito!',
      usuario: nuevoUsuario.rows[0]
    });
  } catch (error) {
    console.error('Error al registrar usuario:', error);
    res.status(500).json({ error: 'Error interno del servidor al registrar.' });
  }
};

const loginUsuario = async (req, res) => {
  try {
    const { email, password } = req.body;

    const resultado = await db.query(
      `SELECT u.*, e.nombre AS edificio_nombre
       FROM usuarios u
       LEFT JOIN edificios e ON u.edificio_id = e.id
       WHERE u.email = $1`,
      [email]
    );

    if (resultado.rows.length === 0) {
      return res.status(400).json({ error: 'Credenciales inválidas (correo o contraseña incorrectos).' });
    }

    const usuario = resultado.rows[0];
    const esPasswordValido = await bcrypt.compare(password, usuario.password);
    if (!esPasswordValido) {
      return res.status(400).json({ error: 'Credenciales inválidas (correo o contraseña incorrectos).' });
    }

    const edificioId = usuario.edificio_id || 1;
    const edificioNombre = usuario.edificio_nombre || 'Torre Marina Bay';

    const token = jwt.sign(
      {
        id: usuario.id,
        email: usuario.email,
        rol: usuario.rol,
        edificio_id: edificioId,
        edificio_nombre: edificioNombre
      },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.json({
      mensaje: '¡Inicio de sesión exitoso!',
      token,
      edificio_id: edificioId,
      edificio_nombre: edificioNombre,
      usuario: {
        id: usuario.id,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: usuario.rol,
        edificio_id: edificioId,
        edificio_nombre: edificioNombre
      }
    });
  } catch (error) {
    console.error('Error al iniciar sesión:', error);
    res.status(500).json({ error: 'Error interno del servidor al iniciar sesión.' });
  }
};

module.exports = {
  registrarUsuario,
  loginUsuario
};