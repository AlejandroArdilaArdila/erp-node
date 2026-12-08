import { Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  type CambioAuditoria,
  diferencias,
  eventoAuditoria,
  type FotoPestana,
  fotoBanco,
  fotoNomina,
  PESTANAS,
  type PestanaNomina,
} from './auditoria-usuario-nomina.js';
import { AuditoriaUsuarioNominaRepositorio } from './auditoria-usuario-nomina.repositorio.js';

/**
 * Auditoría de las pestañas Perfil de Nómina y RRHH y Banco (integrosUsuarioTabsDesdeApiNomina +
 * integrosAuditoriaTabsIniciar/Registrar): la foto de antes y, al final de la misma transacción,
 * la de después y lo que cambió. Integros la registra al cerrar la petición con otra conexión; aquí
 * va dentro de la transacción, así la foto ve exactamente lo que se confirma.
 */
@Injectable()
export class AuditoriaUsuarioNominaService {
  constructor(
    private readonly repositorio: AuditoriaUsuarioNominaRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  /** La agenda registra las modificaciones de usuarios (MAIN_AGENDA_ACTIONAUTO_USER_MODIFY). */
  async agendaActiva(): Promise<boolean> {
    const v = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_USER_MODIFY',
    ]);
    return !!v.get('MAIN_MODULE_AGENDA') && !!v.get('MAIN_AGENDA_ACTIONAUTO_USER_MODIFY');
  }

  async foto(
    ej: LegacyEjecutor,
    idUsuario: number,
    pestana: PestanaNomina,
    entidad: number,
  ): Promise<FotoPestana> {
    if (pestana === 'nomina') {
      const defs = await this.repositorio.definiciones(ej, 'user', entidad);
      return fotoNomina(await this.repositorio.datosNomina(ej, idUsuario, defs), defs);
    }
    const defs = await this.repositorio.definiciones(ej, 'user_rib', entidad);
    return fotoBanco(await this.repositorio.datosBanco(ej, idUsuario, defs), defs);
  }

  /** Foto de después, cambios y su registro (con el evento, si la agenda lo pide). */
  async registrar(
    tx: LegacyEjecutor,
    a: {
      pestana: PestanaNomina;
      idUsuario: number;
      antes: FotoPestana;
      idAutor: number;
      entidad: number;
      ahora: string;
      agenda: boolean;
    },
  ): Promise<CambioAuditoria[]> {
    const despues = await this.foto(tx, a.idUsuario, a.pestana, a.entidad);
    const cambios = diferencias(a.antes, despues);
    if (cambios.length === 0) return cambios;
    let idEvento: number | null = null;
    if (a.agenda) {
      const doc = await this.repositorio.documento(tx, a.idUsuario);
      if (doc) {
        const { titulo, nota } = eventoAuditoria(doc, a.pestana, cambios, a.antes.size === 0);
        idEvento = await this.repositorio.registrarEvento(tx, {
          titulo,
          nota,
          idUsuario: a.idUsuario,
          idAutor: a.idAutor,
          ahora: a.ahora,
          entidad: a.entidad,
        });
      }
    }
    await this.repositorio.registrarCambios(tx, {
      card: PESTANAS[a.pestana].card,
      idUsuario: a.idUsuario,
      idEvento,
      idAutor: a.idAutor,
      ahora: a.ahora,
      cambios,
    });
    return cambios;
  }
}
