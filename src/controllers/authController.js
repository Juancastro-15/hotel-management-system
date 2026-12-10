const db = require('../config/db');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { registrarAuditoria } = require('../utils/auditoria');

const ROLES_PERMITIDOS_PUBLICO = ['propietario', 'recepcionista'];
const ROLES_VALIDOS = ['admin', 'administrador', 'recepcionista', 'operador', 'propietario'];

const registrarUsuario = async (req, res) => {
  try {
    const { nombre, email, password, rol, edificio_id } = req.body;

    if (!nombre || !email || !password) {
      return res.status(400).json({ error: 'Nombre, correo y contraseña son obligatorio.' });
    }

    const emailNorm = String(email).trim().toLowerCase();
    const usuarioExiste = await db.query('SELECT id FROM usuarios WHERE LOWER(email) = $1', [emailNorm]);
    if (usuarioExiste.rows.length > 0) {
      return res.status(400).json({ error: 'El correo electrónico ya está registrado.' });
    }

    // Verificar si la petición trae un token válido de administrador para permitir crear admins
    let esAdminAutenticado = false;
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      try {
        const decoded = jwt.verify(authHeader.slice(7), process.env.JWT_SECRET);
        const rolCaller = String(decoded?.rol || '').toLowerCase();
        esAdminAutenticado = ['admin', 'administrador'].includes(rolCaller);
      } catch {
        esAdminAutenticado = false;
      }
    }

    const rolSolicitado = String(rol || 'propietario').toLowerCase().trim();
    let rolFinal = 'propietario';

    if (esAdminAutenticado && ROLES_VALIDOS.includes(rolSolicitado)) {
      rolFinal = rolSolicitado;
    } else if (ROLES_PERMITIDOS_PUBLICO.includes(rolSolicitado)) {
      rolFinal = rolSolicitado;
    }

    let edificioFinalId = edificio_id ? parseInt(edificio_id, 10) : null;
    if (!edificioFinalId) {
      const defEdificio = await db.query('SELECT id FROM edificios ORDER BY id ASC LIMIT 1');
      edificioFinalId = defEdificio.rows[0]?.id || 1;
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const nuevoUsuario = await db.query(
      `INSERT INTO usuarios (nombre, email, password, rol, edificio_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, nombre, email, rol, edificio_id, created_at`,
      [nombre.trim(), emailNorm, hashedPassword, rolFinal, edificioFinalId]
    );

    const creado = nuevoUsuario.rows[0];

    await registrarAuditoria({
      edificio_id: creado.edificio_id,
      usuario: { id: creado.id, nombre: creado.nombre, email: creado.email, rol: creado.rol },
      accion: 'USUARIO_REGISTRAR',
      modulo: 'auth',
      entidad_id: creado.id,
      detalle: `Cuenta '${creado.email}' creada con rol '${creado.rol}'`
    });

    res.status(201).json({
      mensaje: '¡Usuario registrado con éxito!',
      usuario: creado
    });
  } catch (error) {
    console.error('Error al registrar usuario:', error);
    res.status(500).json({ error: 'Error interno del servidor al registrar.' });
  }
};

const loginUsuario = async (req, res) => {
  try {
    const { email, password } = req.body;
    const emailNorm = String(email || '').trim().toLowerCase();

    const resultado = await db.query(
      `SELECT u.*, e.nombre AS edificio_nombre
       FROM usuarios u
       LEFT JOIN edificios e ON u.edificio_id = e.id
       WHERE LOWER(u.email) = $1`,
      [emailNorm]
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
        nombre: usuario.nombre,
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