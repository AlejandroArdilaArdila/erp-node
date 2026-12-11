import { Module } from '@nestjs/common';
import { CuentasCorreoRepositorio } from './cuentas-correo.repositorio.js';
import { CuentasCorreoService } from './cuentas-correo.service.js';
import { HttpCorreo } from './proveedores/http-correo.js';
import { ProveedoresCorreo } from './proveedores/proveedores.js';

/** Dominio correo: cuentas SMTP, Microsoft 365 y Google Workspace, cola e historial de envíos. */
@Module({
  providers: [CuentasCorreoRepositorio, CuentasCorreoService, HttpCorreo, ProveedoresCorreo],
  exports: [CuentasCorreoService],
})
export class CorreoModule {}
