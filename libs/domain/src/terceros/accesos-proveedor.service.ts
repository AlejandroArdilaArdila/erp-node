import { timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { descifrarDolibarr, verificarHashDolibarr } from '@erp/dolibarr';
import { AppConfig, phpTrim } from '@erp/shared';
import { AccesosProveedorRepositorio } from './accesos-proveedor.repositorio.js';

/** Respuesta [status HTTP, cuerpo] de los servicios del portal de proveedores. */
export interface RespuestaProveedor {
  status: number;
  cuerpo: Record<string, unknown>;
}

function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Atributo de los mensajes de Laravel. */
function validarCampo(nombre: string, valor: unknown): string[] {
  if (
    valor === undefined ||
    valor === null ||
    (typeof valor === 'string' && valor.trim() === '') ||
    (Array.isArray(valor) && valor.length === 0)
  ) {
    return [`The ${nombre} field is required.`];
  }
  if (typeof valor !== 'string') return [`The ${nombre} field must be a string.`];
  if (Array.from(valor).length > 255) {
    return [`The ${nombre} field must not be greater than 255 characters.`];
  }
  return [];
}

/**
 * Accesos de contactos de proveedor al portal (IntegrosoneService de apipos):
 * login con correo y clave, y validación de la DOLAPIKEY de un proveedor.
 */
@Injectable()
export class AccesosProveedorService {
  constructor(
    private readonly accesos: AccesosProveedorRepositorio,
    private readonly config: AppConfig,
  ) {}

  /**
   * POST /custom/integrosone/proveedores/login (loginProveedor de apipos):
   * entra con el primer acceso habilitado de ese correo cuya clave verifica y
   * devuelve la APIKEY descifrada con los datos del contacto y del proveedor.
   */
  async login(entrada: Record<string, unknown>): Promise<RespuestaProveedor> {
    const errores: Record<string, string[]> = {};
    for (const campo of ['email', 'password']) {
      const mensajes = validarCampo(campo, entrada[campo]);
      if (mensajes.length > 0) errores[campo] = mensajes;
    }
    if (Object.keys(errores).length > 0) {
      return { status: 422, cuerpo: { message: 'Parámetros inválidos.', errors: errores } };
    }

    const correo = phpTrim(entrada.email as string);
    const clave = entrada.password as string;
    let acceso = null;
    for (const a of await this.accesos.habilitados({ correo })) {
      if (await verificarHashDolibarr(clave, a.passCrypted ?? '')) {
        acceso = a;
        break;
      }
    }
    if (!acceso) return { status: 401, cuerpo: { error: 'CREDENCIALES INVALIDAS' } };

    const apiKey = descifrarDolibarr(acceso.apiKey ?? '', this.config.dolibarrInstanceKey);
    if (apiKey === null || apiKey === '') {
      return { status: 403, cuerpo: { error: 'USUARIO NO TIENE API_KEY CONFIGURADA' } };
    }
    return {
      status: 200,
      cuerpo: {
        APIKEY: apiKey,
        acceso_id: acceso.id,
        debe_cambiar_clave: Boolean(acceso.debeCambiarClave),
        contacto: {
          id: acceso.idContacto,
          nombres: acceso.nombres,
          apellidos: acceso.apellidos,
          email: acceso.email,
        },
        proveedor: { id: acceso.idProveedor, nit: acceso.nit, razon_social: acceso.razonSocial },
      },
    };
  }

  /**
   * La DOLAPIKEY es la de un acceso habilitado de ese proveedor (o de
   * cualquier proveedor si no se indica). La api_key va cifrada, así que se
   * descifran los accesos habilitados y se compara en tiempo constante.
   */
  async apiKeyValida(apiKey: string | null | undefined, idProveedor?: number): Promise<boolean> {
    const clave = typeof apiKey === 'string' ? phpTrim(apiKey) : '';
    if (clave === '') return false;
    const accesos = await this.accesos.habilitados(
      idProveedor === undefined ? {} : { idProveedor },
    );
    return accesos.some((a) => {
      const guardada = descifrarDolibarr(a.apiKey ?? '', this.config.dolibarrInstanceKey);
      return guardada !== null && guardada !== '' && iguales(guardada, clave);
    });
  }

  /**
   * Validación común de las rutas `/proveedores/{id}/…`: null si la
   * DOLAPIKEY es de un acceso habilitado de ese proveedor; si no, el 401 de apipos.
   */
  async exigirApiKey(
    apiKey: string | null | undefined,
    idProveedor: number,
  ): Promise<RespuestaProveedor | null> {
    if (typeof apiKey !== 'string' || phpTrim(apiKey) === '') {
      return { status: 401, cuerpo: { error: 'FALTA DOLAPIKEY' } };
    }
    if (!(await this.apiKeyValida(apiKey, idProveedor))) {
      return { status: 401, cuerpo: { error: 'DOLAPIKEY INVALIDA PARA ESTE PROVEEDOR' } };
    }
    return null;
  }
}
