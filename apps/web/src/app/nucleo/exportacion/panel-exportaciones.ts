import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { conteo } from '../conteo';
import { ExportacionesService, type TrabajoExportacion } from './exportaciones.service';

/**
 * Panel flotante (abajo a la derecha, no modal) con las exportaciones en curso: qué se exporta,
 * barra de avance, filas leídas de cuántas, tiempo restante y cancelar; al terminar, descargar de
 * nuevo o cerrar. Va una vez en la raíz de la aplicación, así sigue visible al cambiar de pantalla.
 */
@Component({
  selector: 'erp-panel-exportaciones',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (t of servicio.trabajos(); track t.id) {
      <section
        class="trabajo"
        [attr.data-estado]="t.estado"
        role="status"
        aria-live="polite"
        [attr.aria-label]="'Exportación de ' + t.titulo"
      >
        <div class="cabeza">
          <div class="icono" [class.animado]="enCurso(t)" aria-hidden="true">
            <mat-icon>{{ icono(t) }}</mat-icon>
          </div>
          <div class="textos">
            <strong>{{ encabezado(t) }}</strong>
            <span class="titulo">{{ t.titulo }}</span>
          </div>
          @if (enCurso(t)) {
            <button
              mat-icon-button
              type="button"
              (click)="servicio.detener(t.id)"
              matTooltip="Cancelar la exportación"
              aria-label="Cancelar la exportación"
            >
              <mat-icon>stop_circle</mat-icon>
            </button>
          } @else {
            <button
              mat-icon-button
              type="button"
              (click)="servicio.quitar(t.id)"
              matTooltip="Cerrar"
              aria-label="Cerrar"
            >
              <mat-icon>close</mat-icon>
            </button>
          }
        </div>
        @if (enCurso(t)) {
          <mat-progress-bar
            [mode]="t.total === null || t.estado === 'armando' ? 'indeterminate' : 'determinate'"
            [value]="porcentaje(t)"
          />
        }
        <div class="pie">
          <span class="detalle" [title]="detalle(t)">{{ detalle(t) }}</span>
          @if (t.estado === 'listo') {
            <button
              mat-button
              type="button"
              (click)="servicio.descargar(t.id)"
              matTooltip="Descargar el archivo de nuevo"
            >
              <mat-icon>download</mat-icon> Descargar
            </button>
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host {
      position: fixed;
      right: 1rem;
      bottom: 1rem;
      z-index: 1100;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      width: min(24rem, calc(100vw - 2rem));
      pointer-events: none;
    }
    .trabajo {
      --acento: var(--mat-sys-primary);
      pointer-events: auto;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem 0.75rem 0.6rem;
      background: var(--mat-sys-surface-container-lowest, var(--mat-sys-surface));
      border: 1px solid var(--mat-sys-outline-variant);
      border-left: 4px solid var(--acento);
      box-shadow: var(--mat-sys-level3);
      animation: entrar 0.2s ease-out;
    }
    .trabajo[data-estado='listo'] {
      --acento: var(--erp-exito, #1b7f3b);
    }
    .trabajo[data-estado='error'] {
      --acento: var(--erp-negativo, #dc2626);
    }
    .trabajo[data-estado='cancelado'] {
      --acento: var(--mat-sys-outline);
    }
    .cabeza {
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    .icono {
      position: relative;
      display: grid;
      place-items: center;
      width: 2.5rem;
      height: 2.5rem;
      flex: none;
      color: var(--acento);
      background: color-mix(in srgb, var(--acento) 12%, transparent);
    }
    /* Halo que late mientras se exporta. */
    .icono.animado::after {
      content: '';
      position: absolute;
      inset: 0;
      border: 2px solid var(--acento);
      animation: latido 1.4s ease-out infinite;
    }
    .icono.animado mat-icon {
      animation: subir 1.4s ease-in-out infinite;
    }
    .textos {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1;
    }
    .textos strong {
      font: var(--mat-sys-title-small);
    }
    .titulo {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pie {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      min-height: 1.5rem;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
      font-variant-numeric: tabular-nums;
    }
    .detalle {
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pie button {
      flex: none;
    }
    mat-progress-bar {
      --mat-progress-bar-active-indicator-color: var(--acento);
    }
    @keyframes latido {
      from {
        opacity: 0.8;
        transform: scale(1);
      }
      to {
        opacity: 0;
        transform: scale(1.35);
      }
    }
    @keyframes subir {
      0%,
      100% {
        transform: translateY(1px);
      }
      50% {
        transform: translateY(-2px);
      }
    }
    @keyframes entrar {
      from {
        opacity: 0;
        transform: translateY(0.5rem);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .icono.animado::after,
      .icono.animado mat-icon,
      .trabajo {
        animation: none;
      }
    }
  `,
})
export class PanelExportaciones {
  protected readonly servicio = inject(ExportacionesService);

  protected enCurso(t: TrabajoExportacion): boolean {
    return t.estado === 'leyendo' || t.estado === 'armando';
  }

  protected icono(t: TrabajoExportacion): string {
    if (t.estado === 'listo') return 'task_alt';
    if (t.estado === 'error') return 'error';
    if (t.estado === 'cancelado') return 'block';
    return t.formato === 'excel' ? 'table_view' : 'description';
  }

  protected encabezado(t: TrabajoExportacion): string {
    const a = t.formato === 'excel' ? 'Excel' : 'CSV';
    switch (t.estado) {
      case 'leyendo':
        return `Exportando a ${a}…`;
      case 'armando':
        return `Armando el archivo ${a}…`;
      case 'listo':
        return 'Exportación lista';
      case 'cancelado':
        return 'Exportación cancelada';
      case 'error':
        return 'No se pudo exportar';
    }
  }

  protected porcentaje(t: TrabajoExportacion): number {
    return t.total ? Math.min(100, (t.procesadas / t.total) * 100) : 0;
  }

  protected detalle(t: TrabajoExportacion): string {
    if (t.estado === 'error') return t.error ?? 'Intente de nuevo.';
    if (t.estado === 'listo') return `${conteo(t.procesadas, 'fila', 'filas')} · ${t.archivo}`;
    if (t.estado === 'cancelado') return conteo(t.procesadas, 'fila leída', 'filas leídas');
    if (t.estado === 'armando') return `${conteo(t.procesadas, 'fila', 'filas')} leídas`;
    if (t.total === null) return 'Leyendo las primeras filas…';
    const pct = Math.floor(this.porcentaje(t));
    return `${conteo(t.procesadas, 'fila', 'filas').replace(/ filas?$/, '')} de ${conteo(t.total, 'fila', 'filas')} · ${pct} %${this.restante(t)}`;
  }

  /** « · quedan ~2 min» según el ritmo hasta ahora. */
  private restante(t: TrabajoExportacion): string {
    if (!t.total || t.procesadas === 0 || t.procesadas >= t.total) return '';
    const ms = ((Date.now() - t.inicio) / t.procesadas) * (t.total - t.procesadas);
    if (ms < 5_000) return '';
    const min = Math.round(ms / 60_000);
    return min < 1 ? ` · quedan ~${Math.ceil(ms / 1000)} s` : ` · quedan ~${min} min`;
  }
}
