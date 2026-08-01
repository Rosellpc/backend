# Backend de Reservas Andina

## 1) Instalar dependencias

```bash
cd backend
npm install
```

## 2) Configurar entorno

```bash
copy .env.example .env
```

Edita `.env` con tus credenciales SMTP, Twilio y panel admin.

## 3) Ejecutar

```bash
npm start
```

Abre `http://localhost:3000`.

## Endpoints

- `GET /health`
- `GET /api/reservas` (admin auth)
- `POST /api/reservas` (publico)
- `DELETE /api/reservas/:id` (admin auth)

## Seguridad (Paso 2)

- `helmet` activo para cabeceras de seguridad.
- Rate limit general y rate limit estricto para escritura en reservas.
- Validacion y sanitizacion de campos de entrada (incluye fecha, hora y telefono).

## Persistencia (Paso 3 - SQLite)

- Persistencia principal en `backend/data/reservas.sqlite`.
- Al primer arranque, si la tabla esta vacia, se migra automaticamente `backend/data/reservas.json`.
- La API se mantiene igual.

## Panel admin (Paso 4 - Auth basica)

- `POST /api/reservas` sigue publico (crear reserva).
- `GET /api/reservas` y `DELETE /api/reservas/:id` requieren Basic Auth.
- Variables necesarias:
  - `ADMIN_USER`
  - `ADMIN_PASSWORD`
  - `ADMIN_REALM` (opcional)

