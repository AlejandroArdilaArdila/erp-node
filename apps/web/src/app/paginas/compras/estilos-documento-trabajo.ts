/**
 * Estilos de un documento que se crea en su pestaña junto al título de la ficha (nota crédito,
 * recepción, factura desde la orden): ocupa todo el espacio con fondo ámbar (`--erp-nota-*`), la
 * grilla toma el alto que queda y se desplaza sola, y las filas agregadas van en verde (con un
 * destello) y la que tiene el foco, en azul. Clases: `.doc` (sección), `.encabezado`, `.titulo`,
 * `.tipo`, `.totales`, `.cabecera`, `.herramientas`, `.ayuda`, `.alcance`, `.grilla`, `.pie`,
 * `.desglose`, `.acciones`, `.error`, `.cantidad` (con `.agregada` y `.mal`), `.pista` y `.accion`.
 */
export const ESTILOS_DOCUMENTO_TRABAJO = `
    /* Ocupa todo el espacio de la ficha, con fondo propio para no confundirla con la factura. */
    :host {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      background: var(--erp-nota-fondo);
      border-top: 3px solid var(--erp-nota);
    }
    .doc {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      flex: 1;
      min-height: 0;
      padding: 0.75rem 1rem;
    }
    .doc > * {
      flex-shrink: 0;
    }
    .encabezado {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1.5rem;
    }
    .titulo {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      color: var(--erp-nota);
    }
    .titulo div {
      display: flex;
      flex-direction: column;
    }
    .tipo {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .totales {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem 1.5rem;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales span {
      display: flex;
      align-items: baseline;
      gap: 0.4rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .totales strong {
      color: var(--mat-sys-on-surface);
    }
    .nota-total strong {
      font-size: 1.15rem;
      color: var(--erp-nota) !important;
    }
    .cabecera {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
      gap: 0.5rem 1rem;
      align-items: center;
    }
    .herramientas {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
    }
    .ayuda {
      margin: 0;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .alcance {
      padding: 0.15rem 0.6rem;
      font-weight: 600;
    }
    .alcance.completa {
      color: var(--erp-exito);
      background: var(--erp-exito-fondo);
    }
    .alcance.parcial {
      color: var(--erp-nota);
      background: var(--mat-sys-surface);
    }
    .alcance.vacia {
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container);
    }
    /* La grilla toma el alto que queda y se desplaza sola. */
    .doc > .grilla {
      flex: 1 1 0;
      min-height: 10rem;
    }
    .pie {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      padding-top: 0.6rem;
      border-top: 1px solid var(--erp-nota-borde);
    }
    .desglose {
      font-variant-numeric: tabular-nums;
      color: var(--mat-sys-on-surface-variant);
    }
    .desglose strong {
      color: var(--mat-sys-on-surface);
    }
    .acciones {
      display: flex;
      gap: 0.75rem;
      margin-left: auto;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .cantidad {
      width: 6rem;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
    }
    .cantidad.agregada {
      border-color: var(--erp-exito);
      font-weight: 600;
    }
    .cantidad.mal {
      border-color: var(--mat-sys-error);
    }
    .pista {
      margin-left: 0.4rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .accion {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.15rem 0.4rem;
      border: 0;
      background: transparent;
      color: var(--erp-exito);
      font: inherit;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .accion.quitar {
      color: var(--mat-sys-error);
    }
    .accion mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    /* Fila agregada al documento: verde, con un destello al agregarla. Con !important para ganarle
       al hover de Syncfusion (selector con muchos :not). */
    :host ::ng-deep .e-grid .e-row:has(input.cantidad.agregada) td.e-rowcell {
      background: var(--erp-fila-agregada) !important;
      animation: erp-fila-destello 900ms ease-out;
    }
    /* Fila con el foco (en la cantidad, sus botones o la celda): azul y una marca a la izquierda. */
    :host ::ng-deep .e-grid .e-row:focus-within td.e-rowcell {
      background: var(--erp-fila-foco) !important;
    }
    :host ::ng-deep .e-grid .e-row:has(input.cantidad.agregada):focus-within td.e-rowcell {
      background: color-mix(in srgb, #1565c0 30%, var(--erp-fila-agregada)) !important;
    }
    :host ::ng-deep .e-grid .e-row:focus-within td.e-rowcell:first-child {
      box-shadow: inset 4px 0 0 #1565c0;
    }
    @keyframes erp-fila-destello {
      from {
        background: color-mix(in srgb, #1b7f3b 50%, var(--mat-sys-surface));
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :host ::ng-deep .e-grid .e-row td.e-rowcell {
        animation: none !important;
      }
    }
`;
