/** Estilos comunes de las grillas de Stock (mismos que los listados de productos y terceros). */
export const ESTILOS_GRILLA = `
  :host {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    height: 100%;
    min-height: 26rem;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    background: var(--mat-sys-error-container);
    color: var(--mat-sys-on-error-container);
  }
  .contenedor-grilla {
    flex: 1;
    min-height: 0;
    transition: opacity 0.15s;
  }
  .contenedor-grilla.cargando {
    opacity: 0.6;
  }
  .contenedor-grilla ::ng-deep .e-row {
    cursor: pointer;
  }
  .estado {
    padding: 0.1rem 0.6rem;
    font-size: 0.8rem;
    white-space: nowrap;
    background: var(--mat-sys-surface-variant);
    color: var(--mat-sys-on-surface-variant);
  }
  .estado.activo {
    background: var(--mat-sys-primary-container);
    color: var(--mat-sys-on-primary-container);
  }
  .estado.alerta {
    color: #9a5b00;
    background: color-mix(in srgb, #9a5b00 14%, transparent);
  }
  .estado.peligro {
    background: var(--mat-sys-error-container);
    color: var(--mat-sys-on-error-container);
  }
  .negativo {
    color: var(--mat-sys-error);
    font-weight: 600;
  }
  .entrada {
    color: #1b7f3b;
    font-weight: 600;
  }
`;
