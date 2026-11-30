#!/usr/bin/env bash
# Enciende / apaga el enrutamiento del POS de apipos a erp-node (mercaboy).
#   erp-node-enrutamiento estado | activar | desactivar
set -euo pipefail
DIR=/etc/httpd/erp-node
REGLAS="$DIR/apipos-a-erp-node.conf"
ENLACE="$DIR/activo/apipos-a-erp-node.conf"
HOST=mercaboy-erp.waplicaciones.co

estado() { [ -L "$ENLACE" ] && echo "ACTIVO: /apipos/api/* va a erp-node" || echo "APAGADO: /apipos/api/* va a apipos"; }

recargar() {
  if ! httpd -t 2>/tmp/erp-node-enrutamiento.httpd-t; then
    cat /tmp/erp-node-enrutamiento.httpd-t >&2
    return 1
  fi
  systemctl reload httpd || true
  sleep 2
  # Un reload que falla puede dejar Apache detenido (httpd -t no lo detecta): se arranca.
  if ! systemctl is-active --quiet httpd; then
    echo "Apache quedó detenido tras recargar: se vuelve a arrancar." >&2
    systemctl start httpd
    sleep 2
    return 1
  fi
}

# Prueba de humo por el mismo vhost (resuelve el host a esta máquina).
probar() {
  local salud ruta
  salud=$(curl -s -o /dev/null -w '%{http_code}' --resolve "$HOST:443:127.0.0.1" "https://$HOST/apipos/api/health" || true)
  ruta=$(curl -s -o /dev/null -w '%{http_code}' --resolve "$HOST:443:127.0.0.1" -X POST "https://$HOST/apipos/api/api.php/integrospos/pos/autorizacion" || true)
  echo "  /apipos/api/health → $salud ; pos/autorizacion sin DOLAPIKEY → $ruta (esperado 401)"
  [ "$1" = activo ] && [ "$salud" = 200 ] && [ "$ruta" = 401 ] && return 0
  [ "$1" = apagado ] && [ "$ruta" = 401 ] && return 0
  return 1
}

case "${1:-estado}" in
  estado) estado ;;
  activar)
    curl -sf -o /dev/null http://127.0.0.1:3100/api/health || { echo "erp-node no responde en 127.0.0.1:3100: no se activa." >&2; exit 1; }
    ln -sfn "$REGLAS" "$ENLACE"
    if ! recargar || ! probar activo; then
      echo "Falló la activación: se vuelve a apipos." >&2
      rm -f "$ENLACE"; recargar || true; exit 1
    fi
    logger -t erp-node-enrutamiento "activado por ${SUDO_USER:-root}"
    estado ;;
  desactivar)
    rm -f "$ENLACE"
    recargar
    probar apagado || echo "Aviso: revisar apipos (la prueba no dio 401)." >&2
    logger -t erp-node-enrutamiento "desactivado por ${SUDO_USER:-root}"
    estado ;;
  *) echo "uso: $0 estado|activar|desactivar" >&2; exit 2 ;;
esac
