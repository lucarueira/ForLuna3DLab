#!/bin/sh
# Servidor local de desenvolvimento: sh dev.sh  -> http://localhost:8080  (admin: admin / DevLocal#2026x)
export FORLUNA_DATA="${FORLUNA_DATA:-$(pwd)/../forluna-data-dev}"
EXT="$(dirname "$(which php)")/ext"
PHPX="-d extension_dir=$EXT -d extension=pdo_sqlite -d extension=sqlite3 -d extension=fileinfo -d extension=gd -d extension=mbstring -d upload_max_filesize=50M -d post_max_size=50M"
php $PHPX inc/setup_admin.php admin 'DevLocal#2026x'
php $PHPX -S localhost:8080
