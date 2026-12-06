#!/bin/sh
# Servidor local de desenvolvimento: sh dev.sh  -> http://localhost:8080
# Login de teste: dev@local.test + senha gerada a cada execucao (ou defina DEV_PASS=... antes). Nada de senha fixa no repositorio.
export FORLUNA_DATA="${FORLUNA_DATA:-$(pwd)/../forluna-data-dev}"
EXT="$(dirname "$(which php)")/ext"
PHPX="-d extension_dir=$EXT -d extension=pdo_sqlite -d extension=sqlite3 -d extension=fileinfo -d extension=gd -d extension=mbstring -d upload_max_filesize=50M -d post_max_size=50M"
DEV_PASS="${DEV_PASS:-$(php -r 'echo bin2hex(random_bytes(8)), "-Aa1";')}"
ADMIN_PASS="$DEV_PASS" php $PHPX inc/setup_admin.php dev@local.test
mkdir -p "$FORLUNA_DATA" && : > "$FORLUNA_DATA/disable_2fa"   # so em desenvolvimento: sem codigo por e-mail
echo "Painel: http://localhost:8080/admin/   usuario: dev@local.test   senha: $DEV_PASS"
php $PHPX -S localhost:8080
