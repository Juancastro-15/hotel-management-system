const PDFDocument = require('pdfkit');
const db = require('../config/db');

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

    const queryAcompanantes = `
      SELECT * FROM acompanantes WHERE reserva_id = $1 ORDER BY id ASC
    `;
    const resultadoAcompanantes = await db.query(queryAcompanantes, [reserva_id]);
    const acompanantes = resultadoAcompanantes.rows;

    const formatFecha = (fecha) => {
      if (!fecha) return 'N/A';
      if (typeof fecha === 'string') return fecha.split('T')[0];
      if (fecha instanceof Date) return fecha.toISOString().split('T')[0];
      try {
        return new Date(fecha).toISOString().split('T')[0];
      } catch (e) {
        return String(fecha);
      }
    };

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

module.exports = { generarComprobantePDF };