cat << 'EOF' > /d/var/oDIGO/pack-odigo.sh
#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="/d/var/oDIGO"
PROJECT_DIR="${ROOT_DIR}/project"
OUT_DIR="${ROOT_DIR}/release"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
INCLUDE_DB="${1:-}"

if [[ ! -d "$PROJECT_DIR" ]]; then
  echo "GRESKA: Nije pronadjen folder $PROJECT_DIR"
  exit 1
fi

mkdir -p "$OUT_DIR"
ARCHIVE_NAME="odigo-prod-${TIMESTAMP}.tar.gz"
ARCHIVE_PATH="${OUT_DIR}/${ARCHIVE_NAME}"

echo "Pakujem produkcijski paket iz: $PROJECT_DIR"

TAR_ARGS=(
  -czf "$ARCHIVE_PATH"
  -C "$PROJECT_DIR"
  --exclude='./node_modules'
  --exclude='./**/node_modules'
  --exclude='./.git'
  --exclude='./android'
  --exclude='./**/android'
  --exclude='./release'
  --exclude='./*.cmd'
  --exclude='./**/*.cmd'
  --exclude='./*.zip'
  --exclude='./*.tar.gz'
  --exclude='./*.log'
  --exclude='./*.test.mjs'
  --exclude='./**/*.test.mjs'
  .
)

tar "${TAR_ARGS[@]}"

if [[ "$INCLUDE_DB" == "--with-db" ]]; then
  DB_FILE="${ROOT_DIR}/odigo-mobile-local.sqlite"
  if [[ -f "$DB_FILE" ]]; then
    cp "$DB_FILE" "${OUT_DIR}/odigo-mobile-local-${TIMESTAMP}.sqlite"
    echo "Kopirana baza: ${OUT_DIR}/odigo-mobile-local-${TIMESTAMP}.sqlite"
  else
    echo "UPOZORENJE: Baza $DB_FILE nije pronadjena."
  fi
fi

echo "Gotovo! Arhiva za upload:"
ls -lh "$ARCHIVE_PATH"
EOF

chmod +x /d/var/oDIGO/pack-odigo.sh