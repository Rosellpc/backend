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

## Despliegue HTTPS + Dominio (Paso 5 - Render)

### Opcion A: Blueprint (recomendado)

1. Sube este repo a GitHub.
2. En Render: `New` -> `Blueprint` -> conecta el repo.
3. Render detecta `render.yaml` y crea el servicio `andina-reservas`.
4. En `Environment`, completa secretos (SMTP, Twilio, admin).
5. Espera deploy y verifica `https://<tu-servicio>.onrender.com/health`.

### Opcion B: Manual

1. En Render crea `Web Service` apuntando al repo.
2. Usa:
   - `Root Directory`: `backend`
   - `Build Command`: `npm install`
   - `Start Command`: `npm start`
3. Crea un disco persistente y montalo en:
   - `/opt/render/project/src/backend/data`
4. Configura las mismas variables de entorno del `.env.example`.

### Dominio personalizado + HTTPS

1. En Render: `Settings` -> `Custom Domains` -> agrega `tudominio.com` (y opcional `www.tudominio.com`).
2. Render te mostrara registros DNS (CNAME/ALIAS/A). Cargalos en tu proveedor de dominio.
3. Espera propagacion DNS.
4. Render emite SSL automaticamente (Let's Encrypt) cuando el dominio resuelve bien.
5. Fuerza HTTPS en Render (`Redirect HTTP to HTTPS`: ON).

## Variables sensibles

- Nunca subas `.env` al repo.
- Guarda secretos solo en Render `Environment`.
- Si un secreto se expone, rotalo inmediatamente (Twilio token / App password Gmail).
