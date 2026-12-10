const PDFDocument = require('pdfkit');
const db = require('../config/db');

const formatFecha = (fecha) => {
  if (!fecha) return 'N/A';
  if (typeof fecha === 'string') return fecha.split('T')[0];
  if (fecha instanceof Date) return fecha.toISOString().split('T')[0];
  try {
    return new Date(fecha).toISOString().split('T')[0];
  } catch {
    return String(fecha);
  }
};

const generarComprobantePDF = async (req, res) => {
  const { reserva_id } = req.params;
  const edificioIdUsuario = req.usuario?.edificio_id || null;

  try {
    let queryReserva = `
      SELECT r.id, r.numero_orden_edificio, r.fecha_entrada, r.fecha_salida, r.estado, r.total, r.boleta, r.created_at,
             r.vehiculo, r.placa, r.observaciones, r.edificio_id, r.manilla_titular,
             h.numero AS apto_numero, h.tipo AS habitacion_tipo,
             c.nombre AS titular_nombre, c.documento AS titular_doc, c.telefono AS titular_tel,
             c.email AS titular_email, c.pais AS titular_pais, c.ciudad AS titular_ciudad,
             e.nombre AS edificio_nombre
      FROM reservas r
      JOIN habitaciones h ON r.habitacion_id = h.id
      LEFT JOIN clientes c ON r.cliente_id = c.id
      LEFT JOIN edificios e ON COALESCE(r.edificio_id, h.edificio_id) = e.id
      WHERE r.id = $1
    `;
    const params = [reserva_id];

    if (edificioIdUsuario) {
      params.push(edificioIdUsuario);
      queryReserva += ` AND COALESCE(r.edificio_id, h.edificio_id) = $${params.length}`;
    }

    const resultadoReserva = await db.query(queryReserva, params);

    if (resultadoReserva.rows.length === 0) {
      return res.status(404).json({ error: 'Reserva no encontrada para generar el comprobante.' });
    }

    const reserva = resultadoReserva.rows[0];
    const nombreEdificio = (reserva.edificio_nombre || req.usuario?.edificio_nombre || 'EDIFICIO').toUpperCase();

    const resultadoAcompanantes = await db.query(
      'SELECT * FROM acompanantes WHERE reserva_id = $1 ORDER BY id ASC',
      [reserva_id]
    );
    const acompanantes = resultadoAcompanantes.rows;

    const fEntrada = formatFecha(reserva.fecha_entrada);
    const fSalida = formatFecha(reserva.fecha_salida);

    const doc = new PDFDocument({ margin: 30, size: 'LETTER', layout: 'landscape' });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=Comprobante_Reserva_${reserva.id}.pdf`);

    doc.pipe(res);

    const primaryColor = '#1a365d';
    const accentColor = '#2b6cb0';
    const textColor = '#2d3748';
    const borderColor = '#cbd5e0';

    doc.fontSize(14).fillColor(primaryColor).font('Helvetica-Bold').text(nombreEdificio, 30, 25);
    doc.fontSize(8.5).fillColor(accentColor).font('Helvetica').text('Cartagena - Control de Accesos y Estancias', 30, 42);

    const ordenMostrar = reserva.numero_orden_edificio ?? reserva.id;
    doc.fontSize(9).fillColor('#000').font('Helvetica-Bold')
      .text(`REGISTRO N° : ${ordenMostrar}  (ID: ${reserva.id})`, 520, 25, { width: 242, align: 'right' })
      .font('Helvetica').fontSize(8.5)
      .text(`Emisión: ${new Date().toLocaleDateString('es-CO')}`, 520, 38, { width: 242, align: 'right' });

    doc.strokeColor(borderColor).lineWidth(1).moveTo(30, 58).lineTo(762, 58).stroke();

    doc.fontSize(9).fillColor(primaryColor).font('Helvetica-Bold').text('DATOS DEL HUÉSPED TITULAR:', 30, 68);
    doc.fontSize(9).fillColor(textColor).font('Helvetica')
      .text(`Nombre: ${reserva.titular_nombre || 'No asignado'}   |   Doc: ${reserva.titular_doc || 'N/A'}   |   Tel: ${reserva.titular_tel || 'N/A'}`, 30, 81);

    const bandY = 100;
    doc.rect(30, bandY, 732, 22).fill('#e9ecef');
    doc.fillColor('#000').fontSize(8.5).font('Helvetica-Bold')
      .text(`APARTAMENTO: #${reserva.apto_numero || 'N/A'}`, 40, bandY + 7)
      .text(`BOLETA #: ${reserva.boleta || 'N/A'}`, 240, bandY + 7)
      .text(`ENTRADA: ${fEntrada}`, 420, bandY + 7)
      .text(`SALIDA: ${fSalida}`, 590, bandY + 7);

    const tableTop = bandY + 32;
    doc.rect(30, tableTop, 732, 20).fill('#00a884');
    doc.fillColor('#ffffff').fontSize(8).font('Helvetica-Bold')
      .text('DOCUMENTO', 35, tableTop + 6, { width: 90 })
      .text('MANILLA', 130, tableTop + 6, { width: 70 })
      .text('EDAD', 210, tableTop + 6, { width: 40 })
      .text('PROCEDENCIA', 260, tableTop + 6, { width: 120 })
      .text('NOMBRES Y APELLIDOS', 390, tableTop + 6, { width: 220 })
      .text('ESTADO / ROL', 620, tableTop + 6, { width: 130 });

    let rowTop = tableTop + 20;
    doc.font('Helvetica').fontSize(8).fillColor(textColor);

    const manillaTitularLabel = reserva.manilla_titular ? `#${reserva.manilla_titular}` : 'TITULAR';

    const listaOcupantes = [
      {
        documento: reserva.titular_doc || 'N/A',
        codigo_manilla: manillaTitularLabel,
        edad: '-',
        procedencia: `${reserva.titular_ciudad ? reserva.titular_ciudad + ', ' : ''}${reserva.titular_pais || 'COLOMBIA'}`,
        nombre_completo: reserva.titular_nombre || 'Titular',
        rol: 'Huésped Titular'
      },
      ...acompanantes.map(a => {
        const codManilla = a.codigo_manilla || a.manilla;
        return {
          documento: a.documento || 'N/A',
          codigo_manilla: codManilla ? `#${codManilla}` : 'N/A',
          edad: a.edad || '-',
          procedencia: `${a.ciudad ? a.ciudad + ', ' : ''}${a.pais || 'COLOMBIA'}`,
          nombre_completo: `${a.nombres || ''} ${a.apellidos || ''}`.trim(),
          rol: 'Acompañante'
        };
      })
    ];

    listaOcupantes.forEach((item, index) => {
      if (rowTop > 430) {
        doc.addPage();
        rowTop = 40;
      }
      const bg = index % 2 === 0 ? '#ffffff' : '#f8f9fa';
      doc.rect(30, rowTop, 732, 20).fillAndStroke(bg, borderColor);

      doc.fillColor(textColor);
      doc.text(item.documento, 35, rowTop + 6, { width: 90 });
      doc.fillColor(accentColor).font('Helvetica-Bold');
      doc.text(item.codigo_manilla, 130, rowTop + 6, { width: 70 });
      doc.font('Helvetica').fillColor(textColor);
      doc.text(String(item.edad), 210, rowTop + 6, { width: 40 });
      doc.text(item.procedencia, 260, rowTop + 6, { width: 120 });
      doc.text(item.nombre_completo, 390, rowTop + 6, { width: 220 });
      doc.text(item.rol, 620, rowTop + 6, { width: 130 });

      rowTop += 20;
    });

    let currentY = rowTop + 15;
    if (reserva.vehiculo === 'SI' || reserva.observaciones) {
      doc.fillColor(primaryColor).font('Helvetica-Bold').fontSize(8.5).text('INFORMACIÓN ADICIONAL:', 30, currentY);
      currentY += 12;
      doc.fontSize(8).font('Helvetica').fillColor(textColor);
      if (reserva.vehiculo === 'SI') {
        doc.text(`Vehículo registrado: SÍ (Placa: ${reserva.placa || 'Sin placa especificada'})`, 30, currentY);
        currentY += 12;
      }
      if (reserva.observaciones) {
        doc.text(`Observaciones: ${reserva.observaciones}`, 30, currentY);
        currentY += 12;
      }
    }

    const sigY = Math.max(currentY + 20, 480);

    doc.strokeColor(borderColor).lineWidth(1);
    doc.moveTo(60, sigY).lineTo(260, sigY).stroke();
    doc.moveTo(310, sigY).lineTo(510, sigY).stroke();
    doc.moveTo(560, sigY).lineTo(720, sigY).stroke();

    doc.fontSize(8).fillColor(textColor).font('Helvetica-Bold');
    doc.text('Firma del Titular / Huésped', 60, sigY + 5, { align: 'center', width: 200 });
    doc.text(`Recepción / ${nombreEdificio}`, 310, sigY + 5, { align: 'center', width: 200 });
    doc.text('Seguridad / Portería', 560, sigY + 5, { align: 'center', width: 160 });

    doc.fontSize(7.5).fillColor('#718096').text(
      `${nombreEdificio} - El ingreso no autorizado de personas sin manilla o boleta está prohibido. Conserve este comprobante.`,
      30, 555, { align: 'center', width: 732 }
    );

    doc.end();
  } catch (error) {
    console.error('Error al generar PDF oficial:', error);
    res.status(500).json({ error: 'Error interno al generar el documento PDF oficial.' });
  }
};

const generarReporteGerencialPDF = async (req, res) => {
  try {
    const edificioId = req.usuario?.edificio_id || null;
    const rol = String(req.usuario?.rol || '').toLowerCase();
    const esAdmin = ['admin', 'administrador'].includes(rol);

    let nombreEdificio = req.usuario?.edificio_nombre || 'Torre Residencial';
    if (edificioId) {
      const edRes = await db.query('SELECT nombre, ciudad FROM edificios WHERE id = $1', [edificioId]);
      if (edRes.rows[0]?.nombre) {
        nombreEdificio = edRes.rows[0].nombre;
      }
    }

    const paramsEd = edificioId ? [edificioId] : [];
    const whereEd = edificioId ? ' WHERE edificio_id = $1' : '';

    const [
      habitacionesRes,
      reservasOcupadasRes,
      visitasRes,
      manillasRes,
      boletasRes,
      auditoriaRes
    ] = await Promise.all([
      db.query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE LOWER(estado) = 'disponible')::int AS disponibles,
           COUNT(*) FILTER (WHERE LOWER(estado) = 'ocupada')::int AS ocupadas,
           COUNT(*) FILTER (WHERE LOWER(estado) LIKE '%reservado%' OR LOWER(estado) LIKE '%por llegar%')::int AS reservadas
         FROM habitaciones${whereEd}`,
        paramsEd
      ),
      db.query(
        `SELECT COUNT(*)::int AS total
         FROM reservas${whereEd ? `${whereEd} AND` : ' WHERE'} estado IN ('ocupada', 'confirmada')`,
        paramsEd
      ),
      db.query(
        `SELECT estado, COUNT(*)::int AS cantidad
         FROM visitas_personal${whereEd}
         GROUP BY estado`,
        paramsEd
      ),
      db.query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE LOWER(estado) = 'libre')::int AS libres,
           COUNT(*) FILTER (WHERE LOWER(estado) IN ('asignada', 'ocupada'))::int AS asignadas
         FROM manillas${whereEd}`,
        paramsEd
      ),
      db.query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE usada = FALSE)::int AS disponibles,
           COUNT(*) FILTER (WHERE usada = TRUE)::int AS usadas
         FROM boletas${whereEd}`,
        paramsEd
      ),
      esAdmin
        ? db.query(
            `SELECT id, usuario_nombre, usuario_rol, modulo, accion, detalle, creado_en
             FROM auditoria_logs${whereEd}
             ORDER BY id DESC
             LIMIT 60`,
            paramsEd
          )
        : Promise.resolve({ rows: [] })
    ]);

    const habStats = habitacionesRes.rows[0] || { total: 0, disponibles: 0, ocupadas: 0, reservadas: 0 };
    const reservasOcupadas = reservasOcupadasRes.rows[0]?.total || 0;
    const manillasStats = manillasRes.rows[0] || { total: 0, libres: 0, asignadas: 0 };
    const boletasStats = boletasRes.rows[0] || { total: 0, disponibles: 0, usadas: 0 };

    let visitasActivas = 0;
    let totalVisitas = 0;
    (visitasRes.rows || []).forEach(v => {
      const cant = parseInt(v.cantidad || 0, 10);
      totalVisitas += cant;
      if (String(v.estado || '').toLowerCase() === 'en torre') {
        visitasActivas += cant;
      }
    });

    const logs = auditoriaRes.rows || [];
    const tasaOcupacion = habStats.total > 0
      ? Math.round((habStats.ocupadas / habStats.total) * 100)
      : 0;

    const doc = new PDFDocument({
      margin: 36,
      size: 'LETTER',
      layout: 'portrait',
      bufferPages: true
    });

    const slugEdificio = nombreEdificio.replace(/[^a-zA-Z0-9]/g, '_');
    const fechaArchivo = new Date().toISOString().split('T')[0];

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=Reporte_Gerencial_${slugEdificio}_${fechaArchivo}.pdf`);

    doc.pipe(res);

    const navy = '#1a365d';
    const slate = '#334155';
    const muted = '#64748b';
    const border = '#cbd5e1';
    const lightBg = '#f8fafc';

    // Banda superior corporativa
    doc.rect(36, 32, 540, 58).fill(navy);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(15)
      .text(nombreEdificio.toUpperCase(), 50, 44, { width: 340 });
    doc.font('Helvetica').fontSize(9).fillColor('#cbd5e1')
      .text('INFORME GERENCIAL DE OPERACIÓN Y TRAZABILIDAD', 50, 64, { width: 340 });

    const fechaEmision = new Date().toLocaleString('es-CO', {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
    const generadoPor = req.usuario?.nombre || req.usuario?.email || 'Administración';

    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5)
      .text(`Emitido: ${fechaEmision}`, 390, 45, { width: 172, align: 'right' });
    doc.font('Helvetica').fontSize(8).fillColor('#e2e8f0')
      .text(`Por: ${generadoPor}`, 390, 59, { width: 172, align: 'right' })
      .text(`Ocupación actual: ${tasaOcupacion}%`, 390, 71, { width: 172, align: 'right' });

    // Sección 1: Indicadores Clave (KPIs)
    let y = 106;
    doc.fillColor(navy).font('Helvetica-Bold').fontSize(10.5)
      .text('1. RESUMEN EJECUTIVO DE OPERACIÓN', 36, y);
    y += 16;

    const kpis = [
      { label: 'RESERVAS OCUPADAS', value: String(reservasOcupadas), sub: `${habStats.ocupadas}/${habStats.total} unidades`, color: '#16a34a' },
      { label: 'UNIDADES DISPONIBLES', value: String(habStats.disponibles), sub: `${habStats.reservadas} por llegar`, color: '#d97706' },
      { label: 'VISITAS EN TORRE', value: String(visitasActivas), sub: 'Activas actualmente', color: '#2563eb' },
      { label: 'HISTÓRICO VISITAS', value: String(totalVisitas), sub: 'Ingresos acumulados', color: '#7c3aed' }
    ];

    const cardW = 128;
    const gap = 9.3;
    kpis.forEach((kpi, idx) => {
      const x = 36 + idx * (cardW + gap);
      doc.roundedRect(x, y, cardW, 56, 4).fillAndStroke('#ffffff', border);
      doc.rect(x, y, 4, 56).fill(kpi.color);
      doc.fillColor(muted).font('Helvetica-Bold').fontSize(6.8)
        .text(kpi.label, x + 10, y + 8, { width: cardW - 14 });
      doc.fillColor(kpi.color).font('Helvetica-Bold').fontSize(18)
        .text(kpi.value, x + 10, y + 20, { width: cardW - 14 });
      doc.fillColor(muted).font('Helvetica').fontSize(7)
        .text(kpi.sub, x + 10, y + 41, { width: cardW - 14 });
    });

    y += 70;

    // Sección 2: Control de Inventario Operativo (Manillas y Boletas)
    doc.fillColor(navy).font('Helvetica-Bold').fontSize(10.5)
      .text('2. ESTADO DE INVENTARIO Y CONTROL DE ACCESO', 36, y);
    y += 15;

    doc.rect(36, y, 540, 20).fill('#e2e8f0');
    doc.fillColor(slate).font('Helvetica-Bold').fontSize(8)
      .text('RECURSO OPERATIVO', 46, y + 6, { width: 180 })
      .text('DISPONIBLES / LIBRES', 235, y + 6, { width: 110, align: 'center' })
      .text('ASIGNADAS / USADAS', 355, y + 6, { width: 110, align: 'center' })
      .text('TOTAL REGISTRADO', 475, y + 6, { width: 90, align: 'center' });

    y += 20;
    const filasInventario = [
      {
        recurso: 'Manillas de Identificación',
        libres: manillasStats.libres,
        usadas: manillasStats.asignadas,
        total: manillasStats.total
      },
      {
        recurso: 'Boletas de Autorización de Ingreso',
        libres: boletasStats.disponibles,
        usadas: boletasStats.usadas,
        total: boletasStats.total
      }
    ];

    filasInventario.forEach((fila, i) => {
      const rowBg = i % 2 === 0 ? '#ffffff' : lightBg;
      doc.rect(36, y, 540, 20).fillAndStroke(rowBg, border);
      doc.fillColor(slate).font('Helvetica-Bold').fontSize(8)
        .text(fila.recurso, 46, y + 6, { width: 180 });
      doc.fillColor('#15803d').font('Helvetica-Bold')
        .text(String(fila.libres), 235, y + 6, { width: 110, align: 'center' });
      doc.fillColor('#b45309').font('Helvetica-Bold')
        .text(String(fila.usadas), 355, y + 6, { width: 110, align: 'center' });
      doc.fillColor(slate).font('Helvetica')
        .text(String(fila.total), 475, y + 6, { width: 90, align: 'center' });
      y += 20;
    });

    y += 16;

    // Sección 3: Bitácora de Auditoría del Sistema
    doc.fillColor(navy).font('Helvetica-Bold').fontSize(10.5)
      .text('3. BITÁCORA DE AUDITORÍA DEL SISTEMA (ÚLTIMOS MOVIMIENTOS)', 36, y);
    y += 15;

    const drawAuditHeader = (posY) => {
      doc.rect(36, posY, 540, 20).fill(navy);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5)
        .text('FECHA / HORA', 42, posY + 6, { width: 88 })
        .text('USUARIO', 132, posY + 6, { width: 110 })
        .text('MÓDULO', 244, posY + 6, { width: 58 })
        .text('ACCIÓN', 304, posY + 6, { width: 96 })
        .text('DETALLE DEL MOVIMIENTO', 402, posY + 6, { width: 168 });
      return posY + 20;
    };

    y = drawAuditHeader(y);

    if (!esAdmin) {
      doc.rect(36, y, 540, 24).fillAndStroke('#ffffff', border);
      doc.fillColor(muted).font('Helvetica').fontSize(8)
        .text('La bitácora detallada está reservada exclusivamente para usuarios con rol Administrador.', 44, y + 8);
      y += 24;
    } else if (logs.length === 0) {
      doc.rect(36, y, 540, 24).fillAndStroke('#ffffff', border);
      doc.fillColor(muted).font('Helvetica').fontSize(8)
        .text('No hay registros de auditoría disponibles para este edificio.', 44, y + 8);
      y += 24;
    } else {
      logs.forEach((log, idx) => {
        const fechaTxt = log.creado_en
          ? new Date(log.creado_en).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })
          : '—';
        const usuarioTxt = `${log.usuario_nombre || 'Sistema'}${log.usuario_rol ? ` (${log.usuario_rol})` : ''}`;
        const moduloTxt = log.modulo || 'general';
        const accionTxt = log.accion || 'MOVIMIENTO';
        const detalleTxt = log.detalle || '—';

        doc.font('Helvetica').fontSize(7.2);
        const detailHeight = doc.heightOfString(detalleTxt, { width: 168 });
        const userHeight = doc.heightOfString(usuarioTxt, { width: 110 });
        const rowH = Math.max(20, Math.ceil(Math.max(detailHeight, userHeight)) + 8);

        if (y + rowH > 725) {
          doc.addPage();
          y = drawAuditHeader(36);
        }

        const bg = idx % 2 === 0 ? '#ffffff' : lightBg;
        doc.rect(36, y, 540, rowH).fillAndStroke(bg, border);

        doc.fillColor(slate).font('Helvetica').fontSize(7)
          .text(fechaTxt, 42, y + 5, { width: 88 });
        doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7)
          .text(usuarioTxt, 132, y + 5, { width: 110 });
        doc.fillColor(muted).font('Helvetica').fontSize(7)
          .text(moduloTxt, 244, y + 5, { width: 58 });
        doc.fillColor('#1d4ed8').font('Helvetica-Bold').fontSize(6.8)
          .text(accionTxt, 304, y + 5, { width: 96 });
        doc.fillColor(slate).font('Helvetica').fontSize(7)
          .text(detalleTxt, 402, y + 5, { width: 168 });

        y += rowH;
      });
    }

    // Pie de página numerado en todas las hojas
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.strokeColor(border).lineWidth(0.7).moveTo(36, 742).lineTo(576, 742).stroke();
      doc.fillColor(muted).font('Helvetica').fontSize(7.5)
        .text(
          `${nombreEdificio} • Documento generado automáticamente por el Sistema de Control Operativo`,
          36,
          748,
          { width: 410 }
        )
        .text(
          `Página ${i + 1} de ${range.count}`,
          450,
          748,
          { width: 126, align: 'right' }
        );
    }

    doc.end();
  } catch (error) {
    console.error('Error al generar Reporte Gerencial PDF:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Error interno al generar el reporte gerencial en PDF.' });
    }
  }
};

module.exports = {
  generarComprobantePDF,
  generarReporteGerencialPDF
};