import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { GridModule, SortService } from '@syncfusion/ej2-angular-grids';
import { firstValueFrom } from 'rxjs';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { horaAmPm } from '../../nucleo/pestanas-ficha';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import type { EnvioDianFactura } from './facturas-api';

/**
 * Envíos de un documento a la DIAN (llx_facturacione_log_dian) en la pestaña DIAN de una ficha:
 * fecha, documento, aprobado o rechazado y la respuesta en una línea; «Detalle» abre un panel con
 * lo que respondió la DIAN (IsValid, código, mensaje, clave, archivo, reglas) y la respuesta
 * completa. `base` es la URL de la ficha (`/api/web/facturas/12`): se piden `<base>/dian/envios`.
 */
@Component({
  selector: 'erp-envios-dian',
  imports: [GridModule, MatButtonModule, MatIconModule, MatProgressBarModule, PanelLateral],
  providers: [SortService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h3>Envíos a la DIAN</h3>
    @if (envios() === null) {
      <mat-progress-bar mode="indeterminate" />
    } @else if (envios()!.length === 0) {
      <p class="vacio">Sin envíos registrados.</p>
    } @else {
      <ejs-grid
        [dataSource]="envios()!"
        locale="es"
        [allowSorting]="true"
        [allowResizing]="true"
        gridLines="Both"
        [enableHover]="true"
      >
        <e-columns>
          <e-column field="fecha" headerText="Fecha" width="160">
            <ng-template #template let-e>{{ fecha(e.fecha) }}</ng-template>
          </e-column>
          <e-column field="documento" headerText="Documento" width="190" />
          <e-column field="aprobado" headerText="Resultado" width="150">
            <ng-template #template let-e>
              <span class="chip" [attr.data-ok]="e.aprobado">{{
                e.aprobado ? 'Aprobado' : 'Rechazado'
              }}</span>
            </ng-template>
          </e-column>
          <e-column headerText="Respuesta" width="380">
            <ng-template #template let-e>{{ resumen(e) }}</ng-template>
          </e-column>
          <e-column headerText="" width="130" textAlign="Center">
            <ng-template #template let-e>
              <button mat-button type="button" (click)="ver(e.id)">
                <mat-icon>visibility</mat-icon> Detalle
              </button>
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    }
    @if (visto(); as e) {
      <erp-panel-lateral
        [titulo]="'Respuesta de la DIAN · ' + e.documento"
        [subtitulo]="fecha(e.fecha)"
        (cerrar)="visto.set(null)"
      >
        <div class="envio">
          <div class="estado" [attr.data-ok]="e.aprobado">
            <mat-icon>{{ e.aprobado ? 'verified' : 'cancel' }}</mat-icon>
            <div>
              <strong>{{ e.aprobado ? 'Documento aprobado' : 'Documento rechazado' }}</strong>
              @if (e.detalle.descripcion) {
                <span>{{ e.detalle.descripcion }}</span>
              }
            </div>
          </div>
          <dl class="info">
            @if (e.detalle.valido !== null) {
              <dt>Válido (IsValid)</dt>
              <dd>{{ e.detalle.valido ? 'Sí' : 'No' }}</dd>
            }
            @if (e.detalle.codigo) {
              <dt>Código de estado</dt>
              <dd>{{ e.detalle.codigo }}</dd>
            }
            @if (e.detalle.mensaje) {
              <dt>Mensaje</dt>
              <dd>{{ e.detalle.mensaje }}</dd>
            }
            @if (e.detalle.clave) {
              <dt>{{ clave() }}</dt>
              <dd class="codigo">{{ e.detalle.clave }}</dd>
            }
            @if (e.detalle.archivo) {
              <dt>Archivo</dt>
              <dd>{{ e.detalle.archivo }}</dd>
            }
          </dl>
          @if (e.detalle.errores.length > 0) {
            <h3>Reglas y notificaciones</h3>
            <ul class="errores">
              @for (x of e.detalle.errores; track $index) {
                <li>{{ x }}</li>
              }
            </ul>
          }
          @if (e.texto) {
            <h3>{{ e.detalle.esXml ? 'Respuesta completa (XML)' : 'Respuesta del facturador' }}</h3>
            <pre class="crudo">{{ e.detalle.esXml ? xmlLegible(e.texto) : e.texto }}</pre>
          }
        </div>
      </erp-panel-lateral>
    }
  `,
  styles: `
    h3 {
      margin: 1.25rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .chip {
      padding: 0.1rem 0.55rem;
      font-size: 0.78rem;
      font-weight: 600;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .chip[data-ok='true'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .envio {
      padding: 0.75rem 1rem;
    }
    .estado {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.75rem 1rem;
      margin-bottom: 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .estado[data-ok='true'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado div {
      display: flex;
      flex-direction: column;
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.3rem 1rem;
      margin: 0;
      font-size: 0.9rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .codigo {
      font-family: monospace;
      word-break: break-all;
    }
    .errores {
      margin: 0;
      padding-left: 1.2rem;
      font-size: 0.9rem;
    }
    .crudo {
      max-height: 24rem;
      overflow: auto;
      padding: 0.6rem;
      font-size: 0.78rem;
      white-space: pre-wrap;
      word-break: break-all;
      background: var(--mat-sys-surface-container);
    }
  `,
})
export class EnviosDian {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  /** URL de la ficha, p. ej. `/api/web/facturas/12`. */
  readonly base = input.required<string>();
  /** Nombre de la clave del documento (CUFE, CUDE, CUDS). */
  readonly clave = input('CUFE');
  /** Envíos; null mientras cargan. */
  protected readonly envios = signal<EnvioDianFactura[] | null>(null);
  protected readonly visto = signal<EnvioDianFactura | null>(null);

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      const base = this.base();
      untracked(() => void this.cargar(base));
    });
  }

  private async cargar(base: string): Promise<void> {
    this.envios.set(null);
    this.visto.set(null);
    try {
      const e = await firstValueFrom(this.http.get<EnvioDianFactura[]>(`${base}/dian/envios`));
      if (this.base() === base) this.envios.set(e);
    } catch (e) {
      this.envios.set([]);
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    }
  }

  protected async ver(id: number): Promise<void> {
    try {
      this.visto.set(
        await firstValueFrom(this.http.get<EnvioDianFactura>(`${this.base()}/dian/envios/${id}`)),
      );
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    }
  }

  /** Lo esencial de la respuesta en una línea. */
  protected resumen(e: EnvioDianFactura): string {
    const d = e.detalle;
    const partes = [d.codigo ? `[${d.codigo}]` : '', d.descripcion ?? d.mensaje ?? ''];
    if (d.errores.length > 0) partes.push(`(${d.errores.length} regla(s) o notificación(es))`);
    return partes.filter(Boolean).join(' ') || '—';
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a}${h ? ` ${horaAmPm(h)}` : ''}`;
  }

  /** XML con una etiqueta por línea y sangría, para leer la respuesta de la DIAN. */
  protected xmlLegible(xml: string): string {
    let nivel = 0;
    return xml
      .replace(/>\s*</g, '>\n<')
      .split('\n')
      .map((linea) => {
        const cierra = /^<\//.test(linea);
        const abreYCierra = /^<[^!?/][^>]*>.*<\/[^>]+>$/.test(linea) || /\/>$/.test(linea);
        if (cierra) nivel = Math.max(0, nivel - 1);
        const salida = '  '.repeat(nivel) + linea;
        if (!cierra && !abreYCierra && /^<[^!?]/.test(linea)) nivel++;
        return salida;
      })
      .join('\n');
  }
}
