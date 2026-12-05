#!/usr/bin/env bash
# Enciende / apaga el enrutamiento de mercaboy a erp-node, por componente:
#   erp-node-enrutamiento [apipos|wss] estado|activar|desactivar
#   apipos (por omisión): /apipos/api/*            (apipos, Laravel)
#   wss:                  /wss/* y /socket.io/*    (apipos/wss, Node en :3003)
set -euo pipefail
DIR=/etc/httpd/erp-node
HOST=mercaboy-erp.waplicaciones.co

COMPONENTE=apipos
case "${1:-}" in apipos|wss) COMPONENTE=$1; shift ;; esac
REGLAS="$DIR/$COMPONENTE-a-erp-node.conf"
ENLACE="$DIR/activo/$COMPONENTE-a-erp-node.conf"
if [ "$COMPONENTE" = wss ]; then RUTAS="/wss/* y /socket.io/*"; ORIGEN="apipos/wss"; else RUTAS="/apipos/api/*"; ORIGEN="apipos"; fi

estado() { [ -L "$ENLACE" ] && echo "ACTIVO: $RUTAS va a erp-node" || echo "APAGADO: $RUTAS va a $ORIGEN"; }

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
  local curl_vhost=(curl -s --resolve "$HOST:443:127.0.0.1")
  if [ "$COMPONENTE" = wss ]; then
    local rest polling erp
    rest=$("${curl_vhost[@]}" -o /dev/null -w '%{http_code}' "https://$HOST/wss/usuarios-conectados" || true)
    polling=$("${curl_vhost[@]}" -o /dev/null -w '%{http_code}' "https://$HOST/socket.io/?EIO=4&transport=polling" || true)
    # erp-node responde con X-Request-Id; el wss original no.
    erp=$("${curl_vhost[@]}" -o /dev/null -D - "https://$HOST/wss/usuarios-conectados" | grep -ci '^x-request-id' || true)
    echo "  /wss/usuarios-conectados sin clave → $rest (esperado 401) ; /socket.io/ sin clave → $polling (esperado 403) ; atiende erp-node: $([ "$erp" -gt 0 ] && echo sí || echo no)"
    [ "$rest" = 401 ] && [ "$polling" = 403 ] || return 1
    [ "$1" = activo ] && [ "$erp" -gt 0 ] && return 0
    [ "$1" = apagado ] && [ "$erp" -eq 0 ] && return 0
    return 1
  fi
  local salud ruta
  salud=$("${curl_vhost[@]}" -o /dev/null -w '%{http_code}' "https://$HOST/apipos/api/health" || true)
  ruta=$("${curl_vhost[@]}" -o /dev/null -w '%{http_code}' -X POST "https://$HOST/apipos/api/api.php/integrospos/pos/autorizacion" || true)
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
      echo "Falló la activación: se vuelve a $ORIGEN." >&2
      rm -f "$ENLACE"; recargar || true; exit 1
    fi
    logger -t erp-node-enrutamiento "$COMPONENTE activado por ${SUDO_USER:-root}"
    estado ;;
  desactivar)
    rm -f "$ENLACE"
    recargar
    probar apagado || echo "Aviso: revisar $ORIGEN (la prueba no dio lo esperado)." >&2
    logger -t erp-node-enrutamiento "$COMPONENTE desactivado por ${SUDO_USER:-root}"
    estado ;;
  *) echo "uso: $0 [apipos|wss] estado|activar|desactivar" >&2; exit 2 ;;
esac
