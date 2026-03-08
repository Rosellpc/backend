import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promises as fs } from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const port = Number(process.env.PORT || 3000);
const dataFile = path.join(__dirname, 'data', 'reservas.json');
const dbFile = path.join(__dirname, 'data', 'reservas.sqlite');
const staticRoot = path.resolve(__dirname, '..');
let db = null;
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_REALM = process.env.ADMIN_REALM || 'Reservas Admin';

app.set('trust proxy', 1);

app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
}));

app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false
}));

const apiLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 80,
    standardHeaders: true,
    legacyHeaders: false
});

const reservaWriteLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: 'Demasiadas solicitudes. Intenta nuevamente en unos minutos.' }
});

app.use('/api', apiLimiter);
app.use(express.json({ limit: '250kb', strict: true }));
app.use(express.static(staticRoot));

const sanitizeText = (value, maxLen = 160) => String(value ?? '')
    .trim()
    .replace(/[<>`$]/g, '')
    .slice(0, maxLen);

const sanitizeNotes = (value) => sanitizeText(value, 500);
const sanitizePhone = (value) => String(value ?? '').replace(/[^\d+\s-]/g, '').trim();
const isValidDate = (dateStr) => /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
const isValidTime = (timeStr) => /^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr);
const isFutureOrToday = (dateStr) => {
    const date = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(date.getTime())) {
        return false;
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return date >= today;
};

const validarReserva = (body) => {
    const errores = [];
    const telefonoRegex = /^[+\d][\d\s-]{7,}$/;

    if (!body || typeof body !== 'object') {
        return ['Payload invalido.'];
    }

    if (!body.id || sanitizeText(body.id, 64).length < 5) {
        errores.push('id invalido');
    }
    if (!body.nombre || sanitizeText(body.nombre, 120).length < 3) {
        errores.push('nombre invalido');
    }
    if (!telefonoRegex.test(sanitizePhone(body.telefono))) {
        errores.push('telefono invalido');
    }

    const personas = Number(body.personas);
    if (!Number.isInteger(personas) || personas < 1 || personas > 20) {
        errores.push('personas invalido');
    }

    const fecha = sanitizeText(body.fecha, 20);
    if (!fecha || !isValidDate(fecha)) {
        errores.push('fecha invalida');
    }
    if (fecha && !isFutureOrToday(fecha)) {
        errores.push('fecha en el pasado');
    }

    const hora = sanitizeText(body.hora, 10);
    if (!hora || !isValidTime(hora)) {
        errores.push('hora invalida');
    }

    return errores;
};

const readReservasFromJson = async () => {
    try {
        const raw = await fs.readFile(dataFile, 'utf8');
        const sanitized = raw.replace(/^\uFEFF/, '').trim() || '[]';
        const parsed = JSON.parse(sanitized);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        if (error.code === 'ENOENT') {
            return [];
        }
        throw error;
    }
};

const initDb = async () => {
    await fs.mkdir(path.dirname(dbFile), { recursive: true });
    db = await open({
        filename: dbFile,
        driver: sqlite3.Database
    });

    await db.exec(`
        PRAGMA journal_mode = DELETE;
        CREATE TABLE IF NOT EXISTS reservas (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            telefono TEXT NOT NULL,
            personas INTEGER NOT NULL,
            fecha TEXT NOT NULL,
            hora TEXT NOT NULL,
            notas TEXT,
            createdAt INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_reservas_fecha_hora ON reservas (fecha, hora);
    `);

    await migrateJsonToDbIfNeeded();
};

const migrateJsonToDbIfNeeded = async () => {
    const row = await db.get('SELECT COUNT(*) as total FROM reservas');
    if ((row?.total ?? 0) > 0) {
        return;
    }

    const reservasJson = await readReservasFromJson();
    if (!reservasJson.length) {
        return;
    }

    await db.exec('BEGIN TRANSACTION');
    try {
        const stmt = await db.prepare(`
            INSERT OR IGNORE INTO reservas (
                id, nombre, telefono, personas, fecha, hora, notas, createdAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const reserva of reservasJson) {
            await stmt.run(
                sanitizeText(reserva.id, 64),
                sanitizeText(reserva.nombre, 120),
                sanitizePhone(reserva.telefono),
                Number(reserva.personas),
                sanitizeText(reserva.fecha, 20),
                sanitizeText(reserva.hora, 10),
                sanitizeNotes(reserva.notas),
                Number(reserva.createdAt || Date.now())
            );
        }

        await stmt.finalize();
        await db.exec('COMMIT');
        console.log(`[andina-backend] Migradas ${reservasJson.length} reservas desde reservas.json a SQLite`);
    } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
    }
};

const listReservas = async () => {
    return db.all(`
        SELECT id, nombre, telefono, personas, fecha, hora, notas, createdAt
        FROM reservas
        ORDER BY datetime(fecha || 'T' || hora) ASC, createdAt ASC
    `);
};

const insertReserva = async (reserva) => {
    await db.run(`
        INSERT INTO reservas (
            id, nombre, telefono, personas, fecha, hora, notas, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        reserva.id,
        reserva.nombre,
        reserva.telefono,
        reserva.personas,
        reserva.fecha,
        reserva.hora,
        reserva.notas,
        reserva.createdAt
    ]);
};

const deleteReservaById = async (id) => {
    const result = await db.run('DELETE FROM reservas WHERE id = ?', [id]);
    return result?.changes ?? 0;
};

const safeEqual = (a, b) => {
    const aBuf = Buffer.from(String(a));
    const bBuf = Buffer.from(String(b));
    if (aBuf.length !== bBuf.length) {
        return false;
    }
    return crypto.timingSafeEqual(aBuf, bBuf);
};

const parseBasicAuth = (headerValue) => {
    if (!headerValue || !headerValue.startsWith('Basic ')) {
        return null;
    }

    try {
        const base64 = headerValue.slice(6);
        const decoded = Buffer.from(base64, 'base64').toString('utf8');
        const separatorIndex = decoded.indexOf(':');
        if (separatorIndex < 0) {
            return null;
        }
        return {
            user: decoded.slice(0, separatorIndex),
            pass: decoded.slice(separatorIndex + 1)
        };
    } catch {
        return null;
    }
};

const requireAdminAuth = (req, res, next) => {
    if (!ADMIN_PASSWORD) {
        return res.status(503).json({
            ok: false,
            message: 'Panel admin no configurado. Define ADMIN_USER y ADMIN_PASSWORD en .env.'
        });
    }

    const parsed = parseBasicAuth(req.headers.authorization);
    const userOk = parsed ? safeEqual(parsed.user, ADMIN_USER) : false;
    const passOk = parsed ? safeEqual(parsed.pass, ADMIN_PASSWORD) : false;

    if (!userOk || !passOk) {
        res.setHeader('WWW-Authenticate', `Basic realm=\"${ADMIN_REALM}\", charset=\"UTF-8\"`);
        return res.status(401).json({ ok: false, message: 'Credenciales invalidas para panel de reservas.' });
    }

    return next();
};

const getTransporter = () => {
    const host = process.env.SMTP_HOST;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    if (!host || !user || !pass) {
        return null;
    }

    return nodemailer.createTransport({
        host,
        port: Number(process.env.SMTP_PORT || 587),
        secure: String(process.env.SMTP_SECURE || 'false') === 'true',
        auth: { user, pass }
    });
};

const enviarCorreoConfirmacion = async (reserva) => {
    const transporter = getTransporter();
    const to = process.env.EMAIL_TO;
    const from = process.env.EMAIL_FROM || process.env.SMTP_USER;

    if (!transporter || !to || !from) {
        return { ok: false, skipped: true, reason: 'Email no configurado' };
    }

    await transporter.sendMail({
        from,
        to,
        subject: `Nueva reserva: ${reserva.nombre} (${reserva.fecha} ${reserva.hora})`,
        text: [
            'Nueva reserva registrada en Andina',
            `Nombre: ${reserva.nombre}`,
            `Telefono: ${reserva.telefono}`,
            `Personas: ${reserva.personas}`,
            `Fecha: ${reserva.fecha}`,
            `Hora: ${reserva.hora}`,
            `Notas: ${reserva.notas || 'Sin notas'}`
        ].join('\n')
    });

    return { ok: true };
};

const enviarWhatsAppConfirmacion = async (reserva) => {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_WHATSAPP_FROM;
    const to = process.env.TWILIO_WHATSAPP_TO;

    if (!sid || !token || !from || !to) {
        return { ok: false, skipped: true, reason: 'WhatsApp no configurado' };
    }

    const auth = Buffer.from(`${sid}:${token}`).toString('base64');
    const params = new URLSearchParams({
        To: to,
        From: from,
        Body: [
            'Reserva confirmada en Andina',
            `Cliente: ${reserva.nombre}`,
            `Fecha: ${reserva.fecha} ${reserva.hora}`,
            `Personas: ${reserva.personas}`,
            `Telefono: ${reserva.telefono}`
        ].join('\n')
    });

    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: params
    });

    if (!response.ok) {
        const detail = await response.text();
        throw new Error(`Twilio error: ${detail}`);
    }

    return { ok: true };
};

app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'andina-backend', date: new Date().toISOString() });
});

app.get('/api/reservas', requireAdminAuth, async (_req, res) => {
    const reservas = await listReservas();
    res.json(reservas);
});

app.post('/api/reservas', reservaWriteLimiter, async (req, res) => {
    const errores = validarReserva(req.body);
    if (errores.length) {
        return res.status(400).json({ ok: false, errors: errores });
    }

    const reserva = {
        id: sanitizeText(req.body.id, 64),
        nombre: sanitizeText(req.body.nombre, 120),
        telefono: sanitizePhone(req.body.telefono),
        personas: Number(req.body.personas),
        fecha: sanitizeText(req.body.fecha, 20),
        hora: sanitizeText(req.body.hora, 10),
        notas: sanitizeNotes(req.body.notas),
        createdAt: Number(req.body.createdAt || Date.now())
    };

    await insertReserva(reserva);

    const notificaciones = { email: null, whatsapp: null };

    try {
        notificaciones.email = await enviarCorreoConfirmacion(reserva);
    } catch (error) {
        notificaciones.email = { ok: false, error: error.message };
    }

    try {
        notificaciones.whatsapp = await enviarWhatsAppConfirmacion(reserva);
    } catch (error) {
        notificaciones.whatsapp = { ok: false, error: error.message };
    }

    return res.status(201).json({ ok: true, reserva, notificaciones });
});

app.delete('/api/reservas/:id', requireAdminAuth, async (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const deleted = await deleteReservaById(id);

    if (!deleted) {
        return res.status(404).json({ ok: false, message: 'Reserva no encontrada' });
    }

    return res.json({ ok: true });
});

app.get('*', (_req, res) => {
    res.sendFile(path.join(staticRoot, 'index.html'));
});

const startServer = async () => {
    await initDb();
    app.listen(port, () => {
        console.log(`[andina-backend] http://localhost:${port}`);
        console.log(`[andina-backend] SQLite DB: ${dbFile}`);
    });
};

startServer().catch((error) => {
    console.error('[andina-backend] Error iniciando servidor', error);
    process.exit(1);
});
