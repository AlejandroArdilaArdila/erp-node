import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { CategoriasModule } from '@erp/domain/categorias';
import { CategoriasWebController } from './categorias-web.controller.js';

@Module({
  imports: [AuthModule, CategoriasModule],
  controllers: [CategoriasWebController],
})
export class CategoriasHttpModule {}
