import type { LineaPlantilla } from './plantillas-api';

/** Filtro de texto de las líneas (cuenta, nombre, tipo, contribuyente, rol o forma de pago). */
export function filtrarLineas(
  lineas: LineaPlantilla[],
  texto: string,
  idTipoDocumento: string,
): LineaPlantilla[] {
  const q = texto.trim().toLowerCase();
  return lineas.filter(
    (l) =>
      (idTipoDocumento === '' || String(l.idTipoDocumento) === idTipoDocumento) &&
      (q === '' ||
        [l.cuenta, l.nombreCuenta, l.tipoDocumento, l.tipoContribuyente, l.grupo, l.formaPago]
          .filter((v): v is string => !!v)
          .some((v) => v.toLowerCase().includes(q))),
  );
}
