import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { ConstantesService, DiccionariosService } from '@erp/domain/configuracion';
import {
  formatearFechaHora,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpEsNumerico,
  phpString,
  phpTrim,
  Reloj,
} from '@erp/shared';
import { ClientesRepositorio, type DatosTercero } from './clientes.repositorio.js';

/** Respuesta de createClientPos / updateClientPos (contrato apipos). */
export type GuardarClienteLegado =
  | { status: 1; msg: 'Cliente creado correctamente'; idClient: number }
  | { status: 1; msg: 'Cliente editado correctamente' };

/** Quién guarda (para fk_user_creat / fk_user_modif). */
export interface AutorCliente {
  id: number;
}

/** `abort(401, $mensaje)` de apipos. */
const rechazo = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/** `trim((string) $valor)`; un array era un 500 en apipos. */
function texto(valor: unknown): string {
  if (valor !== null && typeof valor === 'object') throw new Error('Array to string conversion');
  return phpTrim(phpString(valor));
}

/** Valor crudo de la entrada para una columna de texto (como lo enlaza PDO). */
function textoONulo(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'object') throw new Error('Array to string conversion');
  if (typeof valor === 'boolean') return valor ? '1' : '0';
  return phpString(valor);
}

/**
 * Tipo de documento para llx_societe.siret (en la base: 'CC', 'NIT').
 *
 * Corrige apipos: al crear, apipos convertía '2' en 'CC' y TODO lo demás en
 * 'NIT' (también 'CC'); al editar guardaba el valor tal cual (un '2' quedaba
 * como tipo de documento '2'). Aquí, en los dos casos: '2' → 'CC'; un código de
 * texto (CC, NIT, CE…) se respeta; cualquier otro valor → 'NIT'.
 */
export function tipoDocumentoDolibarr(valor: unknown): string {
  const t = texto(valor ?? '').toUpperCase();
  if (t === '2') return 'CC';
  if (/^[A-Z]{2,5}$/.test(t)) return t;
  return 'NIT';
}

@Injectable()
export class RegistroClientesService {
  constructor(
    private readonly clientes: ClientesRepositorio,
    private readonly constantes: ConstantesService,
    private readonly diccionarios: DiccionariosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Réplica de ClientesService::guardarCliente (apipos), para
   * POST customers/createClientPos y customers/updateClientPos (los dos hacen
   * lo mismo): con `idCliente` actualiza ese cliente; si no, crea uno nuevo
   * (lo que falte de ciudad, departamento y clasificación tributaria lo toma del
   * "Consumidor final" y lo marca `por_actualizar`). El permiso `backend/read`
   * lo exige el controlador.
   *
   * Corrige apipos (ADR 0008):
   * - al crear, el documento repetido se verifica con un candado por documento
   *   (dos cajas creando el mismo cliente a la vez lo duplicaban);
   * - al actualizar, un campo que no viene se conserva (apipos lo dejaba en
   *   NULL o 0: sin `nombreCliente` el cliente quedaba sin nombre y "no
   *   existía"); un campo que viene vacío sí se borra;
   * - `fk_user_creat` / `fk_user_modif` = usuario de la DOLAPIKEY (apipos: 1 fijo);
   * - `datec` en hora local; `tipoDocumento` igual al crear y al editar.
   */
  async guardar(
    entrada: Record<string, unknown>,
    autor: AutorCliente,
  ): Promise<GuardarClienteLegado> {
    if (Object.keys(entrada).length === 0) throw rechazo('Datos enviados de manera incorrecta.');

    const idCliente = phpEnteroDeEntrada(entrada.idCliente ?? 0);
    const ubicacion = await this.ubicacion(entrada);
    const fidelizacion = (await this.constantes.valores(['FIDELIZACION'])).get('FIDELIZACION');
    // `$valor == 1` de PHP 8: verdadero solo si el texto es numérico y vale 1.
    const fidelizacionActiva = phpEsNumerico(fidelizacion) && Number(fidelizacion) === 1;

    if (idCliente > 0) {
      await this.actualizar(idCliente, entrada, ubicacion, fidelizacionActiva, autor);
      return { status: 1, msg: 'Cliente editado correctamente' };
    }
    const id = await this.crear(entrada, ubicacion, fidelizacionActiva, autor);
    return { status: 1, msg: 'Cliente creado correctamente', idClient: id };
  }

  /** Ciudad (town = rowid, zip = código DIAN) y departamento de la entrada. */
  private async ubicacion(entrada: Record<string, unknown>) {
    const codigoCiudad = texto(entrada.codeCiudad ?? '');
    const nombreDepartamento = texto(entrada.departamento ?? '');
    const codigoDepartamento = entrada.codeDepto ?? null;

    let town: string | null = null;
    let zip: string | null = null;
    if (codigoCiudad !== '') {
      const ciudad = await this.diccionarios.ciudadPorCodigo(codigoCiudad);
      if (ciudad) {
        town = String(ciudad.id);
        zip = codigoCiudad;
      }
    }
    let fkDepartement: number | null = null;
    if (codigoDepartamento !== null && nombreDepartamento !== '') {
      fkDepartement = await this.diccionarios.departamentoPorCodigo(texto(codigoDepartamento));
    }
    return { town, zip, fkDepartement };
  }

  private async actualizar(
    id: number,
    entrada: Record<string, unknown>,
    ubicacion: { town: string | null; zip: string | null; fkDepartement: number | null },
    fidelizacionActiva: boolean,
    autor: AutorCliente,
  ): Promise<void> {
    const viene = (clave: string) => clave in entrada;
    const datos: DatosTercero = {};
    if (viene('nombreCliente')) datos.nom = textoONulo(entrada.nombreCliente);
    if (viene('documento')) datos.siren = textoONulo(entrada.documento);
    if (viene('tipoDocumento')) datos.siret = tipoDocumentoDolibarr(entrada.tipoDocumento);
    if (viene('direccion')) datos.address = textoONulo(entrada.direccion);
    if (viene('correo')) datos.email = textoONulo(entrada.correo);
    if (viene('telefono')) datos.phone = textoONulo(entrada.telefono);
    if (viene('Responsableva')) datos.tvaAssuj = phpEnteroDeEntrada(entrada.Responsableva ?? 0);
    if (viene('tipoEmpresa')) datos.fkTypent = phpEnteroDeEntrada(entrada.tipoEmpresa ?? 0);
    if (ubicacion.town) datos.town = ubicacion.town;
    if (ubicacion.zip) datos.zip = ubicacion.zip;
    if (ubicacion.fkDepartement) datos.fkDepartement = ubicacion.fkDepartement;

    await this.transacciones.ejecutar(async (tx) => {
      const actual = await this.clientes.estado(tx, id);
      if (!actual || actual.nom === null) {
        throw rechazo('No se encontró un cliente con el idCliente enviado.');
      }
      if (actual.status !== 1) throw rechazo('El cliente no está activo, no se puede actualizar.');

      await this.clientes.actualizar(tx, id, { ...datos, fkUserModif: autor.id });
      if (fidelizacionActiva && viene('aplicaPuntos')) {
        await this.clientes.actualizarAplicaPuntos(
          tx,
          id,
          phpEsFalso(entrada.aplicaPuntos) ? 0 : 1,
        );
      }
    });
  }

  private async crear(
    entrada: Record<string, unknown>,
    ubicacion: { town: string | null; zip: string | null; fkDepartement: number | null },
    fidelizacionActiva: boolean,
    autor: AutorCliente,
  ): Promise<number> {
    const documento = texto(entrada.documento ?? '');
    // GET_LOCK admite 64 caracteres: el documento va resumido.
    const huella = createHash('sha256').update(documento).digest('hex').slice(0, 24);

    return this.transacciones.ejecutarConBloqueo(`cliente-documento:${huella}`, async (tx) => {
      if (await this.clientes.existeDocumento(tx, documento)) {
        throw rechazo(`Ya existe un cliente con el número de documento ${documento}`);
      }

      const consumidorFinal = await this.clientes.consumidorFinal(tx);
      let { town, zip, fkDepartement } = ubicacion;
      let porActualizar = false;
      if (!fkDepartement && consumidorFinal?.fkDepartement) {
        fkDepartement = consumidorFinal.fkDepartement;
        porActualizar = true;
      }
      if (!town && !phpEsFalso(consumidorFinal?.town)) {
        town = consumidorFinal?.town ?? null;
        porActualizar = true;
      }
      if (!zip && !phpEsFalso(consumidorFinal?.zip)) {
        zip = consumidorFinal?.zip ?? null;
        porActualizar = true;
      }
      let clasificacion = textoONulo(entrada.clasificacionTributaria);
      if (phpEsFalso(clasificacion) && !phpEsFalso(consumidorFinal?.clasificacionTributaria)) {
        clasificacion = consumidorFinal?.clasificacionTributaria ?? null;
        porActualizar = true;
      }

      return this.clientes.insertar(
        tx,
        {
          nom: textoONulo(entrada.nombreCliente),
          siren: textoONulo(entrada.documento),
          address: textoONulo(entrada.direccion),
          email: textoONulo(entrada.correo),
          phone: textoONulo(entrada.telefono),
          siret: tipoDocumentoDolibarr(entrada.tipoDocumento),
          tvaAssuj: phpEnteroDeEntrada(entrada.Responsableva ?? 0),
          fkTypent: phpEnteroDeEntrada(entrada.tipoEmpresa ?? 0),
          ...(fkDepartement ? { fkDepartement } : {}),
          ...(town ? { town } : {}),
          ...(zip ? { zip } : {}),
          fkUserCreat: autor.id,
          datec: formatearFechaHora(this.reloj.ahora()),
        },
        {
          aplicaPuntos: fidelizacionActiva ? (phpEsFalso(entrada.aplicaPuntos) ? 0 : 1) : null,
          clasificacionTributaria: clasificacion,
          porActualizar: porActualizar ? 1 : 0,
        },
      );
    });
  }
}
