# Nube de Cuánto

Django chico, solo para guardar el respaldo de la app. Un modelo, tres endpoints.

## Endpoints

| Método | Ruta | Qué hace |
|---|---|---|
| `GET` | `/api/health` | Dice si está arriba |
| `POST` | `/api/login` | `{email, password}` → `{token, updatedAt, bytes}` |
| `GET` | `/api/backup` | Trae `{data, updatedAt, bytes}` (requiere `Authorization: Token …`) |
| `PUT` | `/api/backup` | `{data}` → guarda y devuelve `{updatedAt, bytes}` |

El `data` es exactamente lo que exporta la app (el mismo JSON del respaldo local).
Un respaldo real pesa pocos KB; el tope es 10 MB (`BACKUP_MAX_BYTES`).

## Levantarlo

```bash
cp .env.example .env          # editar SECRET_KEY y ALLOWED_HOSTS
docker compose up -d --build
docker compose exec api python manage.py createsuperuser   # usuario dueño
```

El usuario se guarda con el **correo como nombre de usuario**. Para crearlo
sin ser superusuario:

```bash
docker compose exec api python manage.py shell -c \
  "from django.contrib.auth.models import User; User.objects.create_user('neomar@gggga.com','neomar@gggga.com','LA_CLAVE')"
```

## Prueba rápida

```bash
curl -s https://sync.cuanto.neoweb.lat/api/health

curl -s -X POST https://sync.cuanto.neoweb.lat/api/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"neomar@gggga.com","password":"LA_CLAVE"}'

# con el token que devolvió:
curl -s https://sync.cuanto.neoweb.lat/api/backup \
  -H "Authorization: Token EL_TOKEN"
```

## Proxy con HTTPS

Sin HTTPS no se manda la contraseña. La app exige `https://`.

```nginx
server {
    listen 443 ssl;
    server_name sync.cuanto.neoweb.lat;

    ssl_certificate     /etc/letsencrypt/live/sync.cuanto.neoweb.lat/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sync.cuanto.neoweb.lat/privkey.pem;

    client_max_body_size 12m;   # deja pasar el respaldo

    location / {
        proxy_pass http://127.0.0.1:8100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

Caddy sería una línea: `sync.cuanto.neoweb.lat { reverse_proxy 127.0.0.1:8100 }`.

## El respaldo del respaldo

El contenedor guarda la base en `./data/db.sqlite3`. El script
`scripts/backup.sh` hace una copia diaria y guarda las últimas 14:

```cron
15 3 * * * docker compose -f /ruta/a/cloud/docker-compose.yml exec -T api sh /app/scripts/backup.sh >> /var/log/cuanto-backup.log 2>&1
```

**Un respaldo en el mismo VPS no es un respaldo.** Conviene además bajarlos
fuera (otro servidor, un Storage externo, `rclone`). Si el VPS se muere, esto
se muere con él, que es exactamente lo que pasó con el teléfono.

## Seguridad

- `SECRET_KEY` larga y distinta de todo lo demás.
- `DEBUG=0` y `ALLOWED_HOSTS` con el dominio real.
- HTTPS obligatorio (el token y la contraseña viajan en cada petición).
- Un token por teléfono: si perdés uno, se revoca en el servidor con
  `Token.objects.filter(user=…).delete()`.
- `data/` y `.env` no van al repositorio (ya están en `.gitignore`).

## Esquema en la base

`api_backup`: `id`, `user_id` (uno a uno con el usuario), `data` (JSON),
`updated_at`. No hay más tablas propias.
