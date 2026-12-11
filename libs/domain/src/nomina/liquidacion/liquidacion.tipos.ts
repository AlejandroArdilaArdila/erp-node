/** Tipos compartidos de la liquidación guardada. */
/** Fila de la liquidación (llx_liquidaciones_totales) con los totales que se recalculan. */
export interface TotalesLiquidacion {
  auxtransporte: string;
  salariosdevengados: string;
  salud: string;
  pensiontotal: string;
  fondosdesolidaridad: string;
  retenciones: string;
  otrasdeducciones: string;
  pagosnetos: string;
  totalhorasextras: string;
  totalhorasNocturnas: string;
  totalhorasextrasFestivas: string;
  totalhorasextrasFestivasNocturnas: string;
  totalhorasextrasNocturnas: string;
  totalhorasFestivas: string;
  totalhorasFestivasNocturnas: string;
}

/** Fila de empleado existente en el período (bloqueada). */
export interface FilaPeriodo {
  id: number;
  idUsuario: number;
  idLiquidacion: number | null;
  estado: number;
}
