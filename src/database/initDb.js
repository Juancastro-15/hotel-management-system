const db = require('../config/db');

const resetAndCreateTables = async () => {
    const client = await db.getClient ? await db.getClient() : null;
    const runner = client || db;

    try {
        console.log('⏳ Eliminando tablas antiguas y recreando base de datos multi-edificio en Neon...');

        if (client) {
            await client.query('BEGIN');
        }

        await runner.query(`
            DROP TABLE IF EXISTS auditoria_logs CASCADE;
            DROP TABLE IF EXISTS acompanantes CASCADE;
            DROP TABLE IF EXISTS visitas_personal CASCADE;
            DROP TABLE IF EXISTS boletas CASCADE;
            DROP TABLE IF EXISTS manillas CASCADE;
            DROP TABLE IF EXISTS reservas CASCADE;
            DROP TABLE IF EXISTS clientes CASCADE;
            DROP TABLE IF EXISTS habitaciones CASCADE;
            DROP TABLE IF EXISTS usuarios CASCADE;
            DROP TABLE IF EXISTS edificios CASCADE;
        `);
        console.log('🗑️ Tablas antiguas eliminadas.');

        // 1. Tabla de Edificios
        await runner.query(`
            CREATE TABLE IF NOT EXISTS edificios (
                id SERIAL PRIMARY KEY,
                nombre VARCHAR(120) UNIQUE NOT NULL,
                ciudad VARCHAR(100) DEFAULT 'Cartagena',
                activo BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        await runner.query(`
            INSERT INTO edificios (nombre, ciudad) VALUES
                ('Torre Marina Bay', 'Cartagena'),
                ('Bocagrande Sky', 'Cartagena')
            ON CONFLICT (nombre) DO NOTHING;
        `);
        console.log('✔ Tabla "edificios" creada y poblada.');

        // 2. Tabla de Usuarios
        await runner.query(`
            CREATE TABLE IF NOT EXISTS usuarios (
                id SERIAL PRIMARY KEY,
                nombre VARCHAR(100) NOT NULL,
                email VARCHAR(100) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                rol VARCHAR(50) DEFAULT 'recepcionista',
                edificio_id INTEGER REFERENCES edificios(id) ON DELETE SET NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log('✔ Tabla "usuarios" creada.');

        // 3. Tabla de Habitaciones (incluye capacidad sugerida para control de cupo)
        await runner.query(`
            CREATE TABLE IF NOT EXISTS habitaciones (
                id SERIAL PRIMARY KEY,
                numero VARCHAR(20) NOT NULL,
                tipo VARCHAR(50) NOT NULL,
                precio_noche DECIMAL(10, 2) NOT NULL,
                estado VARCHAR(30) DEFAULT 'Disponible',
                descripcion TEXT,
                capacidad INTEGER DEFAULT 4,
                nombres_propietario VARCHAR(100),
                apellidos_propietario VARCHAR(100),
                email_propietario VARCHAR(120),
                celular_propietario VARCHAR(30),
                proximo_huesped VARCHAR(150),
                fecha_ingreso DATE,
                fecha_salida DATE,
                edificio_id INTEGER REFERENCES edificios(id) ON DELETE CASCADE,
                UNIQUE (numero, edificio_id)
            );
        `);
        await runner.query(`
            CREATE INDEX IF NOT EXISTS idx_habitaciones_edificio_propietario
            ON habitaciones (edificio_id, LOWER(email_propietario));
        `);
        console.log('✔ Tabla "habitaciones" creada.');

        // 4. Tabla de Clientes
        await runner.query(`
            CREATE TABLE IF NOT EXISTS clientes (
                id SERIAL PRIMARY KEY,
                nombre VARCHAR(100) NOT NULL,
                email VARCHAR(120) NOT NULL,
                telefono VARCHAR(30),
                documento VARCHAR(50) NOT NULL,
                pais VARCHAR(80) DEFAULT 'COLOMBIA',
                ciudad VARCHAR(100),
                edificio_id INTEGER REFERENCES edificios(id) ON DELETE CASCADE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log('✔ Tabla "clientes" creada.');

        // 5. Tabla de Reservas
        await runner.query(`
            CREATE TABLE IF NOT EXISTS reservas (
                id SERIAL PRIMARY KEY,
                numero_orden_edificio INTEGER,
                usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
                cliente_id INT REFERENCES clientes(id) ON DELETE SET NULL,
                habitacion_id INT REFERENCES habitaciones(id) ON DELETE CASCADE,
                edificio_id INTEGER REFERENCES edificios(id) ON DELETE CASCADE,
                fecha_entrada DATE NOT NULL,
                fecha_salida DATE NOT NULL,
                estado VARCHAR(30) DEFAULT 'pendiente',
                total DECIMAL(10, 2) NOT NULL,
                boleta VARCHAR(50),
                vehiculo VARCHAR(10) DEFAULT 'NO',
                placa VARCHAR(30),
                observaciones TEXT,
                manilla_titular VARCHAR(50),
                tipo_documento_titular VARCHAR(20) DEFAULT 'CC',
                foto_titular TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await runner.query(`
            CREATE INDEX IF NOT EXISTS idx_reservas_edificio_fechas
            ON reservas (edificio_id, habitacion_id, fecha_entrada, fecha_salida);
        `);
        console.log('✔ Tabla "reservas" creada.');

        // 6. Acompañantes
        await runner.query(`
            CREATE TABLE IF NOT EXISTS acompanantes (
                id SERIAL PRIMARY KEY,
                reserva_id INT REFERENCES reservas(id) ON DELETE CASCADE,
                nombres VARCHAR(100),
                apellidos VARCHAR(100),
                tipo_documento VARCHAR(20) DEFAULT 'CC',
                documento VARCHAR(50),
                codigo_manilla VARCHAR(50),
                edad INTEGER,
                pais VARCHAR(80) DEFAULT 'COLOMBIA',
                ciudad VARCHAR(100),
                foto TEXT
            );
        `);
        console.log('✔ Tabla "acompanantes" creada.');

        // 7. Boletas y Manillas
        await runner.query(`
            CREATE TABLE IF NOT EXISTS boletas (
                id SERIAL PRIMARY KEY,
                numero_boleta VARCHAR(50) NOT NULL,
                habitacion_id INT REFERENCES habitaciones(id) ON DELETE CASCADE,
                edificio_id INTEGER REFERENCES edificios(id) ON DELETE CASCADE,
                usada BOOLEAN DEFAULT FALSE,
                UNIQUE (numero_boleta, edificio_id)
            );
        `);

        await runner.query(`
            CREATE TABLE IF NOT EXISTS manillas (
                id SERIAL PRIMARY KEY,
                codigo_manilla VARCHAR(50) NOT NULL,
                edificio_id INTEGER REFERENCES edificios(id) ON DELETE CASCADE,
                estado VARCHAR(30) DEFAULT 'libre',
                UNIQUE (codigo_manilla, edificio_id)
            );
        `);
        console.log('✔ Tablas "boletas" y "manillas" creadas.');

        // 8. Visitas y Personal
        await runner.query(`
            CREATE TABLE IF NOT EXISTS visitas_personal (
                id SERIAL PRIMARY KEY,
                tipo VARCHAR(30) NOT NULL,
                apartamento VARCHAR(30) NOT NULL,
                tipo_doc VARCHAR(20) DEFAULT 'CC',
                documento VARCHAR(50) NOT NULL,
                nombre VARCHAR(150) NOT NULL,
                primer_nombre VARCHAR(80),
                segundo_nombre VARCHAR(80),
                primer_apellido VARCHAR(80),
                segundo_apellido VARCHAR(80),
                detalles TEXT,
                rol VARCHAR(80),
                autorizacion VARCHAR(30),
                estado VARCHAR(30) DEFAULT 'En Torre',
                hora_entrada TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                hora_salida TIMESTAMP,
                registrado_por VARCHAR(120),
                foto TEXT,
                edificio_id INTEGER REFERENCES edificios(id) ON DELETE CASCADE
            );
        `);
        console.log('✔ Tabla "visitas_personal" creada.');

        // 9. Bitácora de Auditoría
        await runner.query(`
            CREATE TABLE IF NOT EXISTS auditoria_logs (
                id SERIAL PRIMARY KEY,
                edificio_id INTEGER REFERENCES edificios(id) ON DELETE CASCADE,
                usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
                usuario_nombre VARCHAR(150),
                usuario_rol VARCHAR(80),
                accion VARCHAR(120) NOT NULL,
                modulo VARCHAR(80) NOT NULL,
                entidad_id INTEGER,
                detalle TEXT,
                creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log('✔ Tabla "auditoria_logs" creada.');

        if (client) {
            await client.query('COMMIT');
        }

        console.log('🚀 ¡Base de datos multi-edificio reiniciada e inicializada con éxito!');
        if (client) client.release();
        process.exit(0);
    } catch (error) {
        if (client) {
            try {
                await client.query('ROLLBACK');
            } catch (_) {}
            client.release();
        }
        console.error('❌ Error al reiniciar las tablas:', error);
        process.exit(1);
    }
};

resetAndCreateTables();