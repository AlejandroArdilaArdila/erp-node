import type { HttpException } from '@nestjs/common';
import type { DatosFotoLista } from './lista-materiales-reglas.js';
import type {
  LineaEdicion,
  ListaBloqueada,
  ProductoLista,
} from './listas-materiales-edicion.repositorio.js';
import { ListasMaterialesEdicionService } from './listas-materiales-edicion.service.js';

const ACTOR = { id: 7, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

/** Productos como en mercavil031126: canasta (manufacturada), materia prima y un servicio. */
const PRODUCTOS: Record<number, ProductoLista> = {
  6845: {
    id: 6845,
    ref: 'FAB-CANASTA-REG',
    nombre: 'Canasta',
    tipo: 0,
    fabricado: 1,
    idUnidad: 28,
    idPuesto: null,
  },
  6834: {
    id: 6834,
    ref: 'FAB-MP-CANASTA',
    nombre: 'Mimbre',
    tipo: 0,
    fabricado: 0,
    idUnidad: 28,
    idPuesto: null,
  },
  6856: {
    id: 6856,
    ref: 'FAB-SRV-ENSAMBLE',
    nombre: 'Ensamble',
    tipo: 1,
    fabricado: null,
    idUnidad: 32,
    idPuesto: 2,
  },
};

const foto = (ref: string, estado: number, lineas: number, version = 0): DatosFotoLista => ({
  ref,
  etiqueta: 'Canasta',
  tipo: 0,
  producto: 'FAB-CANASTA-REG - Canasta',
  cantidad: '1.00000000',
  eficiencia: '1.00000000',
  duracion: null,
  bodega: '',
  // Cada escritura del fake cambia la foto (como lo haría la base).
  descripcion: version ? `v${version}` : null,
  estado,
  notaPublica: null,
  notaPrivada: null,
  lineas: Array.from({ length: lineas }, (_, i) => ({
    id: 100 + i,
    producto: 'FAB-MP-CANASTA - Mimbre',
    cantidad: '1.00000000',
    congelada: 0,
    sinStock: 0,
    eficiencia: '1.00000000',
    unidad: 'Piece',
    sublista: '',
    idSublista: null,
    puesto: '',
    idPuesto: null,
    idUnidad: 28,
    descripcion: null,
  })),
});

interface Opciones {
  estado?: number;
  ref?: string;
  lineas?: LineaEdicion[];
  addon?: string;
  eventos?: string[];
  usos?: { lineasPadre: number; ordenes: number };
  padres?: Record<number, number[]>;
}

function crear(o: Opciones = {}) {
  const pasos: string[] = [];
  const estado = { valor: o.estado ?? 0, ref: o.ref ?? '(PROV3)', version: 0 };
  const lineas: LineaEdicion[] = o.lineas ?? [
    {
      id: 100,
      posicion: 1,
      idProducto: 6834,
      tipoProducto: 0,
      idSublista: null,
      idPuesto: null,
      idUnidad: 28,
      cantidad: '1.00000000',
      eficiencia: '1.00000000',
      congelada: 0,
      sinStock: 0,
    },
  ];
  const repositorio = {
    ejecutorLectura: () => 'DB',
    bloquear: vi.fn(async (_tx: unknown, id: number): Promise<ListaBloqueada | null> => {
      pasos.push(`bloquear:${id}`);
      return id === 3
        ? {
            id: 3,
            ref: estado.ref,
            etiqueta: 'Canasta',
            estado: estado.valor,
            idProducto: 6845,
            creado: '2026-12-10 14:04:50',
            eficiencia: '1.00000000',
          }
        : null;
    }),
    lineas: vi.fn(async () => lineas),
    producto: vi.fn(async (_e: unknown, id: number) => PRODUCTOS[id] ?? null),
    sublista: vi.fn(async (_e: unknown, id: number) =>
      id === 4 ? { id: 4, ref: 'BOM2612-0002', idProducto: 6834 } : null,
    ),
    padres: vi.fn(async (_e: unknown, ids: number[]) => ids.flatMap((i) => o.padres?.[i] ?? [])),
    unidadExiste: vi.fn(async (_e: unknown, id: number) => id === 28 || id === 32),
    puesto: vi.fn(async (_e: unknown, id: number) =>
      id === 2 ? { id: 2, activo: true } : id === 5 ? { id: 5, activo: false } : null,
    ),
    bodegaExiste: vi.fn(async (_e: unknown, id: number) => id === 6),
    maxNumeroRef: vi.fn(async () => {
      pasos.push('maxNumeroRef');
      return 6;
    }),
    refEnUso: vi.fn(async () => false),
    usos: vi.fn(async () => o.usos ?? { lineasPadre: 0, ordenes: 0 }),
    crear: vi.fn(async () => {
      pasos.push('crear');
      return 9;
    }),
    actualizar: vi.fn(async () => {
      pasos.push('actualizar');
      estado.version++;
    }),
    validar: vi.fn(async (_tx: unknown, _id: number, v: { ref: string }) => {
      pasos.push(`validar:${v.ref}`);
      estado.valor = 1;
      estado.ref = v.ref;
    }),
    cambiarEstado: vi.fn(async (_tx: unknown, _id: number, e: number) => {
      pasos.push(`estado:${e}`);
      estado.valor = e;
    }),
    insertarLinea: vi.fn(async (_tx: unknown, _id: number, _l: Record<string, unknown>) => {
      pasos.push('insertarLinea');
      estado.version++;
      return 200;
    }),
    actualizarLinea: vi.fn(async () => {
      pasos.push('actualizarLinea');
      estado.version++;
    }),
    moverLineas: vi.fn(async (_tx: unknown, m: unknown[]) => {
      if (m.length > 0) pasos.push(`mover:${m.length}`);
    }),
    eliminarLinea: vi.fn(async () => {
      pasos.push('eliminarLinea');
      estado.version++;
    }),
    clonar: vi.fn(async () => {
      pasos.push('clonar');
      return 10;
    }),
    eliminar: vi.fn(async () => {
      pasos.push('eliminar');
    }),
    registrarEvento: vi.fn(async (_tx: unknown, e: { codigo: string }) => {
      pasos.push(`evento:${e.codigo}`);
      return 500;
    }),
    registrarAuditoria: vi.fn(
      async (_tx: unknown, _a: { idEvento: number; idLista: number; cambios: string }) => {
        pasos.push('auditoria');
      },
    ),
    datosFoto: vi.fn(async (_e: unknown, id: number) =>
      id === 3 || id === 9 || id === 10
        ? foto(estado.ref, estado.valor, lineas.length, estado.version)
        : null,
    ),
  };
  const listas = { ficha: vi.fn(async (_e: number, id: number) => ({ id })) };
  const constantes = {
    valores: vi.fn(
      async () =>
        new Map([
          ['MAIN_MODULE_AGENDA', '1'],
          ['MAIN_MODULE_WORKSTATION', '1'],
          ['BOM_ADDON', o.addon ?? 'mod_bom_standard'],
          ...(o.eventos ?? ['BOM_VALIDATE', 'BOM_UNVALIDATE', 'BOM_CLOSE', 'BOM_REOPEN']).map(
            (c) => [`MAIN_AGENDA_ACTIONAUTO_${c}`, '1'] as [string, string],
          ),
        ]),
    ),
  };
  const documentos = {
    renombrarCarpeta: vi.fn(async () => {
      pasos.push('renombrarCarpeta');
    }),
    eliminarCarpeta: vi.fn(async () => {
      pasos.push('eliminarCarpeta');
    }),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (t: unknown) => unknown) => {
      pasos.push('tx');
      return fn('TX');
    }),
    ejecutarConBloqueo: vi.fn(async (nombre: string, fn: (t: unknown) => unknown) => {
      pasos.push(`candado:${nombre}`);
      return fn('TX');
    }),
  };
  const reloj = { ahora: () => new Date(2026, 11, 10, 9, 30, 0) };
  const servicio = new ListasMaterialesEdicionService(
    repositorio as never,
    listas as never,
    constantes as never,
    documentos as never,
    transacciones as never,
    reloj,
  );
  return { servicio, repositorio, documentos, pasos, estado };
}

const errorDe = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const h = e as HttpException;
    return { status: h.getStatus(), error: (h.getResponse() as { error: string }).error };
  }
  throw new Error('no falló');
};

const CABECERA = { etiqueta: 'Canasta', idProducto: 6845, cantidad: '1', idBodega: 6 };

describe('ListasMaterialesEdicionService', () => {
  it('crear: bajo el candado, borrador con los datos limpios y auditoría sin evento', async () => {
    const { servicio, repositorio, pasos } = crear();
    expect(await servicio.crear(ACTOR, { ...CABECERA, cantidad: '2,5', duracion: 900 })).toEqual({
      id: 9,
    });
    expect(pasos).toEqual(['candado:listas-materiales', 'crear', 'auditoria']);
    expect(repositorio.crear).toHaveBeenCalledWith('TX', {
      etiqueta: 'Canasta',
      tipo: 0,
      idProducto: 6845,
      cantidad: '2.5',
      descripcion: null,
      duracion: 900,
      idBodega: 6,
      entity: 1,
      idUsuario: 7,
      ahora: '2026-12-10 09:30:00',
    });
    const a = repositorio.registrarAuditoria.mock.calls[0] as unknown as [
      unknown,
      { idEvento: number; cambios: string },
    ];
    expect(a[1].idEvento).toBe(0);
    expect(JSON.parse(a[1].cambios)).toContainEqual({
      campo: 'ref',
      etiqueta: 'Referencia',
      antes: '',
      despues: '(PROV3)',
    });
  });

  it('crear: validaciones (Corrige Dolibarr: cantidad > 0; producto manufacturado; bodega)', async () => {
    const { servicio } = crear();
    expect(await errorDe(servicio.crear(ACTOR, { ...CABECERA, cantidad: '0' }))).toEqual({
      status: 400,
      error: 'Cantidad: número mayor que 0, hasta 8 decimales.',
    });
    expect(await errorDe(servicio.crear(ACTOR, { ...CABECERA, cantidad: '-1' }))).toMatchObject({
      status: 400,
    });
    expect(await errorDe(servicio.crear(ACTOR, { ...CABECERA, etiqueta: ' ' }))).toEqual({
      status: 400,
      error: 'La etiqueta es obligatoria.',
    });
    expect(await errorDe(servicio.crear(ACTOR, { ...CABECERA, idProducto: 6834 }))).toEqual({
      status: 400,
      error: 'FAB-MP-CANASTA - Mimbre es materia prima (no manufacturado): no se puede fabricar.',
    });
    expect(await errorDe(servicio.crear(ACTOR, { ...CABECERA, idProducto: 1 }))).toEqual({
      status: 400,
      error: 'El producto a fabricar no existe.',
    });
    expect(await errorDe(servicio.crear(ACTOR, { ...CABECERA, idBodega: 99 }))).toEqual({
      status: 400,
      error: 'La bodega no existe.',
    });
    expect(await errorDe(servicio.crear(ACTOR, { ...CABECERA, nota: 'x' }))).toEqual({
      status: 400,
      error: 'Dato inválido (nota).',
    });
  });

  it('editar la cabecera: solo en borrador', async () => {
    const { servicio, pasos } = crear();
    await servicio.editar(ACTOR, 3, CABECERA);
    expect(pasos).toEqual(['tx', 'bloquear:3', 'actualizar', 'auditoria']);
    const validada = crear({ estado: 1 });
    expect(await errorDe(validada.servicio.editar(ACTOR, 3, CABECERA))).toEqual({
      status: 409,
      error: 'Solo se pueden modificar listas en borrador: vuelva la lista a borrador primero.',
    });
    expect(await errorDe(validada.servicio.editar(ACTOR, 99, CABECERA))).toEqual({
      status: 404,
      error: 'La lista de materiales no existe.',
    });
  });

  it('agregar servicio: unidad y puesto por defecto del servicio, al final', async () => {
    const { servicio, repositorio, pasos } = crear();
    await servicio.agregarLinea(ACTOR, 3, { idProducto: 6856, cantidad: '0.25' });
    expect(repositorio.insertarLinea).toHaveBeenCalledWith('TX', 3, {
      idProducto: 6856,
      idSublista: null,
      cantidad: '0.25',
      congelada: 0,
      sinStock: 0,
      eficiencia: '1',
      idUnidad: 32,
      idPuesto: 2,
      posicion: 2,
    });
    expect(pasos).toEqual(['tx', 'bloquear:3', 'insertarLinea', 'auditoria']);
    // null: sin puesto aunque el servicio tenga uno por defecto.
    await servicio.agregarLinea(ACTOR, 3, { idProducto: 6856, cantidad: '1', idPuesto: null });
    expect(repositorio.insertarLinea.mock.calls[1]?.[2]).toMatchObject({ idPuesto: null });
  });

  it('agregar línea: reglas de bom_card (producto a fabricar, puesto solo en servicios, eficiencia)', async () => {
    const { servicio } = crear();
    expect(
      await errorDe(servicio.agregarLinea(ACTOR, 3, { idProducto: 6845, cantidad: '1' })),
    ).toEqual({
      status: 400,
      error:
        'El producto FAB-CANASTA-REG es el que fabrica la lista: no puede ser también una línea.',
    });
    expect(
      await errorDe(
        servicio.agregarLinea(ACTOR, 3, { idProducto: 6834, cantidad: '1', idPuesto: 2 }),
      ),
    ).toEqual({ status: 400, error: 'Solo las líneas de servicio llevan puesto de trabajo.' });
    expect(
      await errorDe(
        servicio.agregarLinea(ACTOR, 3, { idProducto: 6856, cantidad: '1', idPuesto: 5 }),
      ),
    ).toEqual({ status: 400, error: 'El puesto de trabajo está inactivo.' });
    expect(
      await errorDe(
        servicio.agregarLinea(ACTOR, 3, { idProducto: 6834, cantidad: '1', eficiencia: '1.2' }),
      ),
    ).toEqual({ status: 400, error: 'Eficiencia: número mayor que 0 y hasta 1.' });
    expect(
      await errorDe(
        servicio.agregarLinea(ACTOR, 3, { idProducto: 6834, cantidad: '1', eficiencia: 0 }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await errorDe(
        servicio.agregarLinea(ACTOR, 3, { idProducto: 6834, cantidad: '1', idUnidad: 77 }),
      ),
    ).toEqual({ status: 400, error: 'La unidad no existe.' });
    const validada = crear({ estado: 1 });
    expect(
      await errorDe(validada.servicio.agregarLinea(ACTOR, 3, { idProducto: 6834, cantidad: '1' })),
    ).toMatchObject({ status: 409 });
  });

  it('lista hija: fabrica el producto de la línea y sin ciclos', async () => {
    const { servicio, repositorio } = crear();
    await servicio.agregarLinea(ACTOR, 3, { idProducto: 6834, cantidad: '2', idSublista: 4 });
    expect(repositorio.insertarLinea.mock.calls[0]?.[2]).toMatchObject({ idSublista: 4 });
    expect(
      await errorDe(
        servicio.agregarLinea(ACTOR, 3, { idProducto: 6856, cantidad: '1', idSublista: 4 }),
      ),
    ).toEqual({
      status: 400,
      error: 'La lista hija BOM2612-0002 no fabrica FAB-SRV-ENSAMBLE - Ensamble.',
    });
    // La 4 ya usa a la 3 como hija.
    const ciclo = crear({ padres: { 3: [4] } });
    expect(
      await errorDe(
        ciclo.servicio.agregarLinea(ACTOR, 3, { idProducto: 6834, cantidad: '1', idSublista: 4 }),
      ),
    ).toEqual({
      status: 400,
      error: 'No se puede usar la lista BOM2612-0002 como hija: ya contiene a (PROV3) (ciclo).',
    });
  });

  it('editar línea: conserva lo omitido y mueve las demás al cambiar la posición', async () => {
    const lineas: LineaEdicion[] = [1, 2, 3].map((p) => ({
      id: 100 + p,
      posicion: p,
      idProducto: 6834,
      tipoProducto: 0,
      idSublista: null,
      idPuesto: null,
      idUnidad: 28,
      cantidad: '1.00000000',
      eficiencia: '0.90000000',
      congelada: 1,
      sinStock: 0,
    }));
    const { servicio, repositorio, pasos } = crear({ lineas });
    await servicio.editarLinea(ACTOR, 3, 103, { cantidad: '4', posicion: 1 });
    expect(repositorio.actualizarLinea).toHaveBeenCalledWith('TX', 103, {
      cantidad: '4',
      congelada: 1,
      sinStock: 0,
      eficiencia: '0.9',
      idUnidad: 28,
      idPuesto: null,
      posicion: 1,
    });
    expect(repositorio.moverLineas.mock.calls[0]?.[1]).toEqual([
      { id: 101, posicion: 2 },
      { id: 102, posicion: 3 },
    ]);
    expect(pasos).toEqual(['tx', 'bloquear:3', 'mover:2', 'actualizarLinea', 'auditoria']);
    expect(await errorDe(servicio.editarLinea(ACTOR, 3, 999, { cantidad: '1' }))).toEqual({
      status: 404,
      error: 'La línea no existe en esta lista.',
    });
  });

  it('eliminar línea: solo en borrador (Corrige Dolibarr) y las siguientes suben', async () => {
    const { servicio, pasos } = crear();
    await servicio.eliminarLinea(ACTOR, 3, 100);
    expect(pasos).toEqual(['tx', 'bloquear:3', 'eliminarLinea', 'auditoria']);
    const validada = crear({ estado: 1 });
    expect(await errorDe(validada.servicio.eliminarLinea(ACTOR, 3, 100))).toMatchObject({
      status: 409,
    });
  });

  it('validar: ref BOMaamm-nnnn de la creación bajo el candado, evento, auditoría y carpeta', async () => {
    const { servicio, repositorio, documentos, pasos } = crear();
    await servicio.cambiarEstado(ACTOR, 3, 'validar');
    expect(pasos).toEqual([
      'candado:listas-materiales',
      'bloquear:3',
      'maxNumeroRef',
      'validar:BOM2612-0007',
      'evento:AC_BOM_VALIDATE',
      'auditoria',
      'renombrarCarpeta',
    ]);
    expect(repositorio.registrarEvento).toHaveBeenCalledWith('TX', {
      codigo: 'AC_BOM_VALIDATE',
      titulo: 'Lista de materiales validada',
      nota: 'Lista de materiales validada',
      idLista: 3,
      idUsuario: 7,
      entity: 1,
      ahora: '2026-12-10 09:30:00',
    });
    expect(repositorio.registrarAuditoria.mock.calls[0]?.[1]).toMatchObject({ idEvento: 500 });
    expect(documentos.renombrarCarpeta).toHaveBeenCalledWith(
      { modulo: 'bom', id: 3, subcarpeta: '(PROV3)', tipoObjeto: 'bom' },
      'BOM2612-0007',
      1,
    );
  });

  it('validar: con ref definitiva no numera; sin líneas, ya validada u otra numeración → 409', async () => {
    const conRef = crear({ ref: 'BOM2612-0001' });
    await conRef.servicio.cambiarEstado(ACTOR, 3, 'validar');
    expect(conRef.repositorio.maxNumeroRef).not.toHaveBeenCalled();
    expect(conRef.repositorio.validar.mock.calls[0]?.[2]).toMatchObject({ ref: 'BOM2612-0001' });
    expect(conRef.documentos.renombrarCarpeta).not.toHaveBeenCalled();
    expect(
      await errorDe(crear({ lineas: [] }).servicio.cambiarEstado(ACTOR, 3, 'validar')),
    ).toEqual({ status: 409, error: 'Agregue al menos una línea antes de validar.' });
    expect(await errorDe(crear({ estado: 1 }).servicio.cambiarEstado(ACTOR, 3, 'validar'))).toEqual(
      { status: 409, error: 'Solo se puede validar una lista en borrador.' },
    );
    expect(
      await errorDe(
        crear({ addon: 'mod_bom_advanced' }).servicio.cambiarEstado(ACTOR, 3, 'validar'),
      ),
    ).toMatchObject({ status: 409 });
  });

  it('borrador, desactivar y reabrir: estado, evento solo si la agenda lo registra', async () => {
    const v = crear({ estado: 1, ref: 'BOM2612-0001' });
    await v.servicio.cambiarEstado(ACTOR, 3, 'desactivar');
    expect(v.pasos).toEqual(['tx', 'bloquear:3', 'estado:9', 'evento:AC_BOM_CLOSE', 'auditoria']);
    await v.servicio.cambiarEstado(ACTOR, 3, 'reabrir');
    expect(v.repositorio.registrarEvento.mock.calls[1]?.[1]).toMatchObject({
      codigo: 'AC_BOM_REOPEN',
      titulo: 'Reabrir lista de materiales',
    });
    const sinAgenda = crear({ estado: 1, eventos: [] });
    await sinAgenda.servicio.cambiarEstado(ACTOR, 3, 'borrador');
    expect(sinAgenda.pasos).toEqual(['tx', 'bloquear:3', 'estado:0', 'auditoria']);
    // Con BOM_MODIFY en la agenda, la auditoría crea su evento "modificada".
    const modificar = crear({ estado: 1, eventos: ['BOM_MODIFY'] });
    await modificar.servicio.cambiarEstado(ACTOR, 3, 'borrador');
    expect(modificar.repositorio.registrarEvento.mock.calls[0]?.[1]).toMatchObject({
      codigo: 'AC_BOM_MODIFY',
      titulo: 'Lista de materiales (PROV3) modificada (Lista de materiales)',
    });
    expect(await errorDe(crear({ estado: 0 }).servicio.cambiarEstado(ACTOR, 3, 'reabrir'))).toEqual(
      { status: 409, error: 'Solo se puede reabrir una lista desactivada.' },
    );
  });

  it('clonar: "Copia de" bajo el candado, auditoría de la lista nueva', async () => {
    const { servicio, repositorio, pasos } = crear({ estado: 1 });
    expect(await servicio.clonar(ACTOR, 3)).toEqual({ id: 10 });
    expect(pasos).toEqual(['candado:listas-materiales', 'bloquear:3', 'clonar', 'auditoria']);
    expect(repositorio.clonar).toHaveBeenCalledWith('TX', 3, {
      etiqueta: 'Copia de Canasta',
      entity: 1,
      idUsuario: 7,
      ahora: '2026-12-10 09:30:00',
    });
    expect(repositorio.registrarAuditoria.mock.calls[0]?.[1]).toMatchObject({ idLista: 10 });
  });

  it('eliminar: permisos de bom_card, usos (Corrige Dolibarr), evento y carpeta', async () => {
    const borrador = crear({ eventos: ['BOM_DELETE'] });
    await borrador.servicio.eliminar(ACTOR, 3, { escribir: true, eliminar: false });
    expect(borrador.pasos).toEqual([
      'tx',
      'bloquear:3',
      'eliminar',
      'evento:AC_BOM_DELETE',
      'auditoria',
      'eliminarCarpeta',
    ]);
    const cambios = JSON.parse(
      (borrador.repositorio.registrarAuditoria.mock.calls[0]?.[1] as { cambios: string }).cambios,
    ) as Array<{ despues: string }>;
    expect(cambios.every((c) => c.despues === '')).toBe(true);
    const validada = crear({ estado: 1 });
    expect(
      await errorDe(validada.servicio.eliminar(ACTOR, 3, { escribir: true, eliminar: false })),
    ).toMatchObject({ status: 403 });
    await validada.servicio.eliminar(ACTOR, 3, { escribir: false, eliminar: true });
    expect(validada.repositorio.eliminar).toHaveBeenCalled();
    const usada = crear({ estado: 1, usos: { lineasPadre: 1, ordenes: 2 } });
    expect(
      await errorDe(usada.servicio.eliminar(ACTOR, 3, { escribir: true, eliminar: true })),
    ).toEqual({
      status: 409,
      error:
        'No se puede eliminar la lista (PROV3): 1 línea de otra lista la usa como lista hija y 2 órdenes de fabricación se hicieron con ella. Desactívela en su lugar.',
    });
  });
});
