#!/bin/sh
# Copia diaria de la base. Un respaldo en el mismo servidor no es un respaldo:
# esto es el mínimo, pero conviene bajarlo también fuera del VPS.
set -e

DIR=/app/data
DEST=/app/data/dumps
KEEP=14

mkdir -p "$DEST"
FECHA=$(date +%Y%m%d-%H%M%S)

if [ -f "$DIR/db.sqlite3" ]; then
  # .backup de sqlite3 es seguro aunque la app esté escribiendo.
  sqlite3 "$DIR/db.sqlite3" ".backup '$DEST/db-$FECHA.sqlite3'"
  echo "listo $DEST/db-$FECHA.sqlite3"

  # Borra las copias viejas.
  ls -1t "$DEST"/db-*.sqlite3 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
else
  echo "no está db.sqlite3 en $DIR" >&2
  exit 1
fi
