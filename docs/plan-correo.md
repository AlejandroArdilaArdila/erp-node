# Módulo de correo (SMTP, Microsoft 365 Graph, Google Workspace)

Decisiones del usuario (2026-12-11):

- Varias cuentas por función: cada cuenta es SMTP, Microsoft 365 (Graph) o Google Workspace
  (Gmail API); a cada tipo de documento se le asigna la cuenta desde la que sale, con una cuenta
  por defecto para los demás.
- Microsoft y Google se conectan como **aplicación de la organización**: Microsoft con
  `client_credentials` y el permiso de aplicación `Mail.Send`; Google con una cuenta de servicio
  con delegación de todo el dominio (`gmail.send`). Nadie inicia sesión y no se vence.
- Incluye plantillas por documento, historial de envíos, cola con reintentos y envío masivo.
- Documentos: facturas de venta y notas (PDF + ZIP DIAN), recibos de caja y egresos, compras y
  pedidos (orden de compra, documento soporte, pedidos, presupuestos) y nómina.

Hoy: `CorreoDolibarrService` (configuracion) envía con SMTP o sendmail usando MAIN_MAIL_*, y lo
usan 9 funciones. En mercaboy no hay correo configurado (remitente robot@domain.com, sin SMTP).

## Etapas

| Etapa | Contenido |
| --- | --- |
| CO1 | Script SQL (cuentas, uso por documento, envíos). Dominio `correo`: proveedores SMTP, Graph y Google con el mismo mensaje MIME (nodemailer). Administración → Correo: cuentas (secretos cifrados con la clave de la instancia), «Probar» (envía un correo de prueba), cuenta por defecto y cuenta por tipo de documento. |
| CO2 | Cola e historial: `CorreoService.encolar()` guarda el envío y copia los adjuntos (se reintenta con el mismo contenido); la cola envía cada 30 s con reintentos (1, 5, 30 min, 2 h; máx. 5). Pantalla Envíos (filtros, detalle, reenviar, cancelar). |
| CO3 | Plantillas por tipo de documento sobre `llx_c_email_templates` (compatible con el ERP clásico), variables por documento y vista previa. |
| CO4 | Panel común «Enviar por correo» (para, cc, cco, plantilla, adjuntos, cuenta) e integración: CO4a facturas y notas (PDF + ZIP DIAN), CO4b recibos de caja y egresos, CO4c1 órdenes de compra, pedidos y documento soporte, CO4c2 presupuestos (hecho), CO4d nómina: desprendibles y avisos de dotación (hecho). Las 9 funciones que usan `CorreoDolibarrService` pasan al módulo nuevo. |
| CO5 | Envío masivo desde los listados (un lote en la cola, con su avance): CO5a motor, panel común y facturas de venta (hecho); CO5b recibos, egresos, órdenes de compra, documento soporte, pedidos y presupuestos (hecho). |

Límites de tamaño: Graph con MIME admite unos 3 MB de adjuntos por mensaje (más requiere sesión
de carga: pendiente si hace falta); Gmail hasta 35 MB; SMTP según el servidor.
