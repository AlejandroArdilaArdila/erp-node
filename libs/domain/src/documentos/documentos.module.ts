import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { DocumentosRepositorio } from './documentos.repositorio.js';
import { DocumentosService } from './documentos.service.js';

/** Documentos adjuntos de Dolibarr (carpeta documents + índice llx_ecm_files). */
@Module({
  imports: [ConfiguracionModule],
  providers: [DocumentosRepositorio, DocumentosService],
  exports: [DocumentosService],
})
export class DocumentosModule {}
