const verificarRol = (rolesPermitidos) => {
  const permitidosNormalizados = (rolesPermitidos || []).map((r) => String(r).toLowerCase());

  return (req, res, next) => {
    const rolUsuario = String(req.usuario?.rol || '').toLowerCase();

    if (!req.usuario || !permitidosNormalizados.includes(rolUsuario)) {
      return res.status(403).json({
        mensaje: 'Acceso denegado: No tienes los permisos suficientes para esta acción.'
      });
    }

    next();
  };
};

module.exports = verificarRol;