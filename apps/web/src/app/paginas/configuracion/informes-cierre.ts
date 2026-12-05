import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
  type WritableSignal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type Revision, RevisionCierre } from './revision-cierre';

const BASE = '/api/web/contabilidad/bloqueos';
const MONEDA = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const NUMERO = new Intl.NumberFormat('es-CO');
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const moneda = (v: string | number) => MONEDA.format(Number(v || 0)).replace(/ /g, ' ');
const numero = (v: number) => NUMERO.format(v);
/** 'AAAA-MM' → 'nov 2026'. */
const textoMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1] ?? ''} ${m.slice(0, 4)}`;
/** 'AAAA-MM-DD[ HH:mm:ss]' → 'DD/MM/AAAA[ HH:mm]'. */
function fecha(t: string | null): string {
  if (!t) return '—';
  const [d = '', h = ''] = t.split(' ');
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}${h ? ` ${h.slice(0, 5)}` : ''}`;
}
/** Mes anterior al de hoy, 'AAAA-MM'. */
function mesAnterior(): string {
  const h = new Date();
  const d = new Date(h.getFullYear(), h.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Estilos comunes de las secciones (mismo lenguaje que la pantalla de bloqueos). */
const ESTILOS = `
  :host {
    display: block;
  }
  details {
    background: var(--mat-sys-surface-container-low);
    border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
  }
  summary {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--mat-sys-on-surface-variant);
  }
  .cuerpo {
    padding: 0 1rem 0.75rem;
  }
  .ayuda {
    margin: 0 0 0.75rem;
    font-size: 0.875rem;
    color: var(--mat-sys-on-surface-variant);
  }
  .error {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--mat-sys-error);
  }
  .controles {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    align-items: center;
  }
  .controles mat-form-field {
    width: 12rem;
  }
  .desplazable {
    overflow-x: auto;
  }
  .tabla {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
    background: var(--mat-sys-surface);
  }
  .tabla th,
  .tabla td {
    padding: 0.3rem 0.5rem;
    border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    text-align: left;
    vertical-align: middle;
  }
  .tabla thead th {
    background: var(--mat-sys-surface-container-high);
  }
  .num {
    text-align: right !important;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .vacio {
    text-align: center !important;
    color: var(--mat-sys-on-surface-variant);
  }
  .excede {
    color: var(--mat-sys-error);
    font-weight: 700;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    padding: 0.1rem 0.5rem;
    font-size: 0.8rem;
    font-weight: 500;
    white-space: nowrap;
  }
  .chip.exito {
    background: var(--erp-exito-fondo);
    color: var(--erp-exito);
  }
  .chip.info {
    background: var(--erp-info-fondo);
    color: var(--erp-info);
  }
  .chip.alerta {
    background: color-mix(in srgb, #b26a00 14%, transparent);
    color: #8a5300;
  }
  .chip.error {
    background: color-mix(in srgb, var(--mat-sys-error) 10%, transparent);
    color: var(--mat-sys-error);
  }
  .chip.neutro {
    background: var(--mat-sys-surface-container-high);
    color: var(--mat-sys-on-surface-variant);
  }
  .botones {
    display: flex;
    gap: 0.5rem;
    justify-content: flex-end;
    margin-top: 0.75rem;
  }
  h4 {
    margin: 1rem 0 0.5rem;
    font-size: 0.8rem;
    font-weight: 600;
    text-transform: uppercase;
    color: var(--mat-sys-on-surface-variant);
  }
`;

/** Ejecuta una carga con indicador y mensaje de error. */
async function conCarga<T>(
  ocupado: WritableSignal<boolean>,
  error: WritableSignal<string | null>,
  f: () => Promise<T>,
): Promise<T | null> {
  ocupado.set(true);
  error.set(null);
  try {
    return await f();
  } catch (e) {
    error.set(mensajeDeError(e));
    return null;
  } finally {
    ocupado.set(false);
  }
}

interface AreaTardios {
  clave: string;
  etiqueta: string;
  historial: number[];
  promedio: number;
  sugerido: number;
  umbral: number;
  umbralConfigurado: boolean;
  actual: number;
  responsables: number[];
}
interface ResumenTardios {
  meses: string[];
  mesActual: string;
  areas: AreaTardios[];
}
interface DocumentoTardio {
  area: string;
  tipo: string;
  ref: string;
  fecha: string;
  registrado: string;
  diasDespues: number;
}

/**
 * Documentos tardíos: los de cada mes registrados después de terminado el mes, por área, con el
 * umbral que dispara el aviso al responsable el día del cierre. Se calcula al abrir la sección
 * (recorre el libro de varios meses).
 */
@Component({
  selector: 'erp-tardios-cierre',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details (toggle)="alAbrir($event)">
      <summary><mat-icon>hourglass_bottom</mat-icon> Documentos tardíos</summary>
      <div class="cuerpo">
        <p class="ayuda">
          Documentos de cada mes registrados después de terminado el mes. Que algunos lleguen en los
          días previos al cierre es normal; si un área supera su umbral, el día del cierre sus
          responsables reciben el aviso. Sugerido = el doble del promedio (mínimo 2); un umbral
          vacío usa el sugerido.
        </p>
        <div class="controles">
          <mat-form-field>
            <mat-label>Mes</mat-label>
            <input matInput type="month" name="mesTardios" [(ngModel)]="mes" (change)="cargar()" />
          </mat-form-field>
        </div>
        @if (ocupado()) {
          <mat-progress-bar mode="indeterminate" />
        }
        @if (error(); as e) {
          <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
        }
        @if (datos(); as d) {
          <div class="desplazable">
            <table class="tabla">
              <thead>
                <tr>
                  <th>Área</th>
                  @for (m of d.meses; track m) {
                    <th class="num">{{ textoMes(m) }}</th>
                  }
                  <th class="num">Promedio</th>
                  <th class="num">Sugerido</th>
                  <th class="num">{{ textoMes(d.mesActual) }}</th>
                  <th>Umbral</th>
                  <th>Responsables</th>
                </tr>
              </thead>
              <tbody>
                @for (a of d.areas; track a.clave) {
                  <tr>
                    <td>
                      <strong>{{ a.etiqueta }}</strong>
                    </td>
                    @for (n of a.historial; track $index) {
                      <td class="num">{{ numero(n) }}</td>
                    }
                    <td class="num">{{ a.promedio }}</td>
                    <td class="num">
                      <strong>{{ numero(a.sugerido) }}</strong>
                    </td>
                    <td class="num">
                      @if (a.actual > 0) {
                        <button
                          mat-button
                          type="button"
                          [class.excede]="a.actual > umbralDe(a)"
                          (click)="verDetalle(d.mesActual, a)"
                        >
                          {{ numero(a.actual) }}{{ a.actual > umbralDe(a) ? ' ⚠' : '' }}
                        </button>
                      } @else {
                        0
                      }
                    </td>
                    <td>
                      @if (puedeEditar()) {
                        <div class="umbral">
                          <input
                            type="number"
                            min="0"
                            step="1"
                            [attr.aria-label]="'Umbral de ' + a.etiqueta"
                            [placeholder]="'' + a.sugerido"
                            [ngModel]="umbrales[a.clave]"
                            (ngModelChange)="umbrales[a.clave] = $event"
                          />
                          <button
                            mat-button
                            type="button"
                            matTooltip="Usar el sugerido"
                            (click)="umbrales[a.clave] = a.sugerido"
                          >
                            Sugerido
                          </button>
                        </div>
                      } @else {
                        {{ numero(a.umbral) }}
                      }
                    </td>
                    <td class="responsables">
                      @if (puedeEditar()) {
                        <mat-form-field subscriptSizing="dynamic">
                          <mat-select
                            multiple
                            placeholder="Nadie (sin avisos)"
                            [attr.aria-label]="'Responsables de ' + a.etiqueta"
                            [(ngModel)]="responsables[a.clave]"
                          >
                            @for (u of usuarios(); track u.id) {
                              <mat-option [value]="u.id">{{ u.nombre }}</mat-option>
                            }
                          </mat-select>
                        </mat-form-field>
                      } @else {
                        {{ nombres(a.responsables) }}
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (puedeEditar()) {
            <div class="botones">
              <button mat-button type="button" (click)="usarSugeridos()">
                Usar todos los sugeridos
              </button>
              <button mat-flat-button type="button" [disabled]="ocupado()" (click)="guardar()">
                <mat-icon>save</mat-icon> Guardar
              </button>
            </div>
          }
          @if (detalle(); as det) {
            <h4>
              {{ det.titulo }}
              <button mat-icon-button type="button" aria-label="Cerrar" (click)="detalle.set(null)">
                <mat-icon>close</mat-icon>
              </button>
            </h4>
            <div class="desplazable">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Documento</th>
                    <th>Fecha</th>
                    <th>Registrado</th>
                    <th class="num">Días después</th>
                  </tr>
                </thead>
                <tbody>
                  @for (f of det.filas; track $index) {
                    <tr>
                      <td>{{ f.tipo }}</td>
                      <td>{{ f.ref }}</td>
                      <td>{{ fecha(f.fecha) }}</td>
                      <td>{{ fecha(f.registrado) }}</td>
                      <td class="num">{{ f.diasDespues }}</td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="5" class="vacio">Sin documentos.</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (det.filas.length >= 500) {
              <p class="ayuda">Se muestran los 500 registrados más recientemente.</p>
            }
          }
        }
      </div>
    </details>
  `,
  styles: [
    ESTILOS,
    `
      .umbral {
        display: flex;
        align-items: center;
        gap: 0.25rem;
      }
      .umbral input {
        width: 5rem;
        padding: 0.3rem;
        font: inherit;
        text-align: right;
        border: 1px solid var(--mat-sys-outline-variant);
        background: var(--mat-sys-surface);
        color: inherit;
      }
      .responsables {
        min-width: 16rem;
      }
      .responsables mat-form-field {
        width: 100%;
      }
    `,
  ],
})
export class TardiosCierre {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);

  readonly puedeEditar = input(false);
  readonly usuarios = input<Array<{ id: number; nombre: string }>>([]);

  protected mes = mesAnterior();
  protected readonly datos = signal<ResumenTardios | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly detalle = signal<{ titulo: string; filas: DocumentoTardio[] } | null>(null);
  protected umbrales: Record<string, number | null> = {};
  protected responsables: Record<string, number[]> = {};

  protected readonly textoMes = textoMes;
  protected readonly numero = numero;
  protected readonly fecha = fecha;

  protected alAbrir(e: Event): void {
    if ((e.target as HTMLDetailsElement).open && !this.datos()) void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.detalle.set(null);
    const d = await conCarga(this.ocupado, this.error, () =>
      firstValueFrom(
        this.http.get<ResumenTardios>(`${BASE}/tardios`, { params: { mes: this.mes || '' } }),
      ),
    );
    if (d) this.mostrar(d);
  }

  private mostrar(d: ResumenTardios): void {
    this.datos.set(d);
    // Vacío = el sugerido (así el umbral sigue al historial hasta que se fije uno)
    this.umbrales = Object.fromEntries(
      d.areas.map((a) => [a.clave, a.umbralConfigurado ? a.umbral : null]),
    );
    this.responsables = Object.fromEntries(d.areas.map((a) => [a.clave, [...a.responsables]]));
  }

  /** El umbral que se está editando (o el guardado). */
  protected umbralDe(a: AreaTardios): number {
    const v = this.umbrales[a.clave];
    return typeof v === 'number' && Number.isFinite(v) ? v : a.sugerido;
  }

  protected nombres(ids: number[]): string {
    if (!ids.length) return 'Nadie';
    const mapa = new Map(this.usuarios().map((u) => [u.id, u.nombre]));
    return ids.map((id) => mapa.get(id) ?? `#${id}`).join(', ');
  }

  protected usarSugeridos(): void {
    for (const a of this.datos()?.areas ?? []) this.umbrales[a.clave] = a.sugerido;
  }

  protected async verDetalle(mes: string, a: AreaTardios): Promise<void> {
    const filas = await conCarga(this.ocupado, this.error, () =>
      firstValueFrom(
        this.http.get<DocumentoTardio[]>(`${BASE}/tardios/detalle`, {
          params: { mes, area: a.clave },
        }),
      ),
    );
    if (filas) this.detalle.set({ titulo: `${a.etiqueta}: ${textoMes(mes)}`, filas });
  }

  protected async guardar(): Promise<void> {
    const d = await conCarga(this.ocupado, this.error, () =>
      firstValueFrom(
        this.http.put<ResumenTardios>(`${BASE}/tardios`, {
          umbrales: this.umbrales,
          responsables: this.responsables,
        }),
      ),
    );
    if (!d) return;
    this.aviso.open('Configuración guardada.', 'Cerrar', { duration: 6000 });
    // La respuesta es del mes anterior: se recarga el mes que se está viendo
    await this.cargar();
  }
}

type EstadoRadian = 'causada' | 'faltante' | 'borrador' | 'anulada' | 'revisada' | 'rechazada';
interface DocumentoRadian {
  id: number;
  cufe: string;
  tipo: string;
  numero: string;
  fecha: string;
  nit: string;
  emisor: string;
  iva: string;
  total: string;
  estado_dian: string;
  estado: EstadoRadian;
  factura_id: number | null;
  factura_ref: string | null;
  revisado: number;
  motivo_revision: string | null;
}
interface ResumenRadian {
  mes: string;
  total: number;
  resumen: Record<EstadoRadian, number>;
  filas: DocumentoRadian[];
}
const ESTADOS_RADIAN: Record<EstadoRadian, { texto: string; clase: string }> = {
  causada: { texto: 'Causada', clase: 'exito' },
  faltante: { texto: 'Sin registrar', clase: 'error' },
  borrador: { texto: 'En borrador', clase: 'alerta' },
  anulada: { texto: 'Anulada en el sistema', clase: 'alerta' },
  revisada: { texto: 'Revisada, no se causa', clase: 'info' },
  rechazada: { texto: 'Rechazada por la DIAN', clase: 'neutro' },
};
const SIN_CAUSAR: EstadoRadian[] = ['faltante', 'borrador', 'anulada'];

/**
 * Listado de documentos recibidos que descarga la empresa del portal de la DIAN, comparado con
 * las compras causadas del mes. Los que no se causan se marcan como revisados con su motivo.
 */
@Component({
  selector: 'erp-listado-dian',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details (toggle)="alAbrir($event)">
      <summary><mat-icon>receipt_long</mat-icon> Documentos de la DIAN</summary>
      <div class="cuerpo">
        <p class="ayuda">
          Descarga del portal de la DIAN el listado de documentos recibidos del mes (grupo Recibidos
          o Todos) y súbelo aquí, tal cual (.zip o .xlsx). Se compara con las compras causadas; lo
          que falta queda como aviso en la revisión del cierre.
        </p>
        <div class="controles">
          <mat-form-field>
            <mat-label>Mes</mat-label>
            <input matInput type="month" name="mesDian" [(ngModel)]="mes" (change)="cargar()" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Situación</mat-label>
            <mat-select [ngModel]="filtro()" (ngModelChange)="filtro.set($event)">
              <mat-option value="">Todas</mat-option>
              <mat-option value="sin_causar">Sin causar</mat-option>
              @for (e of estados; track e[0]) {
                <mat-option [value]="e[0]">{{ e[1].texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (puedeEditar()) {
            <input #archivo type="file" accept=".zip,.xlsx" hidden (change)="subir(archivo)" />
            <button
              mat-stroked-button
              type="button"
              [disabled]="ocupado()"
              (click)="archivo.click()"
            >
              <mat-icon>upload_file</mat-icon> Subir listado de la DIAN…
            </button>
          }
        </div>
        @if (ocupado()) {
          <mat-progress-bar mode="indeterminate" />
        }
        @if (error(); as e) {
          <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
        }
        @if (datos(); as d) {
          @if (d.total === 0) {
            <p class="ayuda">Este mes no tiene listado cargado.</p>
          } @else {
            <p class="resumen">
              <strong>{{ d.total }}</strong> en la DIAN ·
              <strong>{{ d.resumen.causada }}</strong> causadas ·
              <strong [class.excede]="pendientes() > 0">{{ pendientes() }}</strong> sin causar ·
              <strong>{{ d.resumen.revisada }}</strong> revisadas ·
              <strong>{{ d.resumen.rechazada }}</strong> rechazadas por la DIAN
            </p>
            <div class="desplazable">
              <table class="tabla">
                <thead>
                  <tr>
                    <th>Número</th>
                    <th>Situación</th>
                    <th>Tipo</th>
                    <th>Fecha</th>
                    <th>NIT</th>
                    <th>Emisor</th>
                    <th class="num">Total</th>
                    <th>En el sistema</th>
                    @if (puedeEditar()) {
                      <th></th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (f of visibles(); track f.id) {
                    <tr>
                      <td>{{ f.numero }}</td>
                      <td>
                        <span
                          [class]="'chip ' + estado(f).clase"
                          [attr.title]="f.motivo_revision || null"
                          >{{ estado(f).texto }}</span
                        >
                      </td>
                      <td>{{ f.tipo }}</td>
                      <td>{{ fecha(f.fecha) }}</td>
                      <td>{{ f.nit }}</td>
                      <td>{{ f.emisor }}</td>
                      <td class="num">{{ moneda(f.total) }}</td>
                      <td>{{ f.factura_ref || '' }}</td>
                      @if (puedeEditar()) {
                        <td class="num">
                          @if (f.estado === 'revisada') {
                            <button mat-button type="button" (click)="marcar(f, false)">
                              Quitar marca
                            </button>
                          } @else if (sinCausar(f)) {
                            <button mat-button type="button" (click)="empezarMarca(f)">
                              No se causa
                            </button>
                          }
                        </td>
                      }
                    </tr>
                    @if (marcando()?.id === f.id) {
                      <tr>
                        <td [attr.colspan]="puedeEditar() ? 9 : 8">
                          <form class="marca" (ngSubmit)="marcar(f, true)">
                            <mat-form-field subscriptSizing="dynamic">
                              <mat-label>¿Por qué no se causa?</mat-label>
                              <input
                                matInput
                                name="motivo"
                                required
                                placeholder="No es de la empresa, duplicada, reclamada al proveedor…"
                                [(ngModel)]="motivo"
                              />
                            </mat-form-field>
                            <button mat-button type="button" (click)="marcando.set(null)">
                              Cancelar
                            </button>
                            <button mat-flat-button type="submit" [disabled]="ocupado()">
                              Guardar
                            </button>
                          </form>
                        </td>
                      </tr>
                    }
                  } @empty {
                    <tr>
                      <td [attr.colspan]="puedeEditar() ? 9 : 8" class="vacio">
                        Ningún documento con esa situación.
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }
      </div>
    </details>
  `,
  styles: [
    ESTILOS,
    `
      .resumen {
        margin: 0 0 0.5rem;
        font-size: 0.875rem;
      }
      .marca {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        align-items: center;
      }
      .marca mat-form-field {
        flex: 1;
        min-width: 18rem;
      }
    `,
  ],
})
export class ListadoDian {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);

  readonly puedeEditar = input(false);

  protected mes = mesAnterior();
  protected readonly datos = signal<ResumenRadian | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtro = signal('');
  protected readonly marcando = signal<DocumentoRadian | null>(null);
  protected motivo = '';
  protected readonly estados = Object.entries(ESTADOS_RADIAN);
  protected readonly pendientes = computed(() => {
    const r = this.datos()?.resumen;
    return r ? r.faltante + r.borrador + r.anulada : 0;
  });
  protected readonly visibles = computed(() => {
    const filas = this.datos()?.filas ?? [];
    const f = this.filtro();
    if (!f) return filas;
    return filas.filter((d) =>
      f === 'sin_causar' ? SIN_CAUSAR.includes(d.estado) : d.estado === f,
    );
  });

  protected readonly fecha = fecha;
  protected readonly moneda = moneda;

  protected estado(f: DocumentoRadian): { texto: string; clase: string } {
    return ESTADOS_RADIAN[f.estado] ?? { texto: f.estado, clase: 'neutro' };
  }

  protected sinCausar(f: DocumentoRadian): boolean {
    return SIN_CAUSAR.includes(f.estado);
  }

  protected alAbrir(e: Event): void {
    if ((e.target as HTMLDetailsElement).open && !this.datos()) void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.marcando.set(null);
    const d = await conCarga(this.ocupado, this.error, () =>
      firstValueFrom(
        this.http.get<ResumenRadian>(`${BASE}/radian`, { params: { mes: this.mes || '' } }),
      ),
    );
    if (d) this.datos.set(d);
  }

  protected async subir(campo: HTMLInputElement): Promise<void> {
    const archivo = campo.files?.[0];
    campo.value = '';
    if (!archivo) return;
    const datos = new FormData();
    datos.append('archivo', archivo, archivo.name);
    const r = await conCarga(this.ocupado, this.error, () =>
      firstValueFrom(this.http.post<{ mensaje: string; hasta: string }>(`${BASE}/radian`, datos)),
    );
    if (!r) return;
    this.aviso.open(r.mensaje, 'Cerrar', { duration: 8000 });
    if (r.hasta) this.mes = r.hasta.slice(0, 7);
    await this.cargar();
  }

  protected empezarMarca(f: DocumentoRadian): void {
    this.motivo = '';
    this.marcando.set(f);
  }

  protected async marcar(f: DocumentoRadian, revisado: boolean): Promise<void> {
    const r = await conCarga(this.ocupado, this.error, () =>
      firstValueFrom(
        this.http.post<{ mensaje: string }>(`${BASE}/radian/${f.id}/revisado`, {
          revisado,
          motivo: revisado ? this.motivo : '',
        }),
      ),
    );
    if (!r) return;
    this.aviso.open(r.mensaje, 'Cerrar', { duration: 6000 });
    await this.cargar();
  }
}

interface Simulacion {
  mes: string;
  desde: string;
  hasta: string;
  periodo: string;
  yaCerrado: { estado: number; periodo: string } | null;
  totales: { movimientos: number; documentos: number; debito: string; credito: string };
  revision: Revision;
  casos: Array<{
    titulo: string;
    documento: string;
    accion: string;
    resultado: 'rechazado' | 'permitido';
    mensaje: string;
    explicacion: string;
  }>;
  tardios: ResumenTardios;
  calendario: {
    autoActivo: boolean;
    dia: number;
    avisoDias: number;
    fechaAviso: string | null;
    fechaCierre: string;
    reaperturaMaxHoras: number;
    modoSinContabilizar: 'rechazar' | 'mover';
  };
  saldosTop: Array<{ cuenta: string; nombre: string; debito: string; credito: string }>;
}

/**
 * Simulación del cierre de un mes con los datos reales: calendario, revisión, lo que quedaría en
 * la foto y qué pasaría con documentos del mes ya cerrado. Solo lee: no bloquea ni avisa.
 */
@Component({
  selector: 'erp-simulacion-cierre',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    RevisionCierre,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details>
      <summary><mat-icon>science</mat-icon> Simulación del cierre</summary>
      <div class="cuerpo">
        <p class="ayuda">
          Muestra cómo sería el cierre de un mes con los datos de hoy. Nada se guarda: el mes no se
          bloquea, no se crean registros y nadie recibe avisos.
        </p>
        <div class="controles">
          <mat-form-field>
            <mat-label>Mes a simular</mat-label>
            <input matInput type="month" name="mesSimular" [(ngModel)]="mes" />
          </mat-form-field>
          <button mat-flat-button type="button" [disabled]="ocupado()" (click)="simular()">
            <mat-icon>play_arrow</mat-icon> Simular
          </button>
        </div>
        @if (ocupado()) {
          <mat-progress-bar mode="indeterminate" />
        }
        @if (error(); as e) {
          <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
        }
        @if (datos(); as d) {
          @if (d.yaCerrado; as y) {
            <p class="nota">
              <mat-icon>info</mat-icon>
              En la vida real {{ y.periodo }} ya
              {{
                y.estado === 2
                  ? 'tiene un cierre programado'
                  : y.estado === 1
                    ? 'está cerrado'
                    : 'está reabierto'
              }}. La simulación igual muestra cómo sería el proceso.
            </p>
          }
          <h4>Calendario</h4>
          <table class="tabla">
            <tbody>
              <tr>
                <td>Termina el mes</td>
                <td>{{ fecha(d.hasta) }}</td>
              </tr>
              <tr>
                <td>Aviso previo</td>
                <td>
                  {{
                    d.calendario.fechaAviso
                      ? fecha(d.calendario.fechaAviso) +
                        ' (' +
                        d.calendario.avisoDias +
                        ' días antes)'
                      : 'Sin aviso'
                  }}
                </td>
              </tr>
              <tr>
                <td>
                  {{ d.calendario.autoActivo ? 'Cierre automático' : 'Día sugerido para cerrar' }}
                </td>
                <td>{{ fecha(d.calendario.fechaCierre) }}</td>
              </tr>
              <tr>
                <td>Documentos sin contabilizar de un mes cerrado</td>
                <td>
                  {{
                    d.calendario.modoSinContabilizar === 'rechazar'
                      ? 'Se rechazan: hay que reabrir'
                      : 'Se contabilizan en el primer mes abierto'
                  }}
                </td>
              </tr>
              <tr>
                <td>Duración máxima de una reapertura</td>
                <td>{{ d.calendario.reaperturaMaxHoras }} horas</td>
              </tr>
            </tbody>
          </table>

          <h4>Revisión</h4>
          <p class="veredicto" [class.si]="d.revision.puede_cerrar">
            <mat-icon>{{ d.revision.puede_cerrar ? 'check_circle' : 'cancel' }}</mat-icon>
            Con los datos de hoy, {{ d.periodo }}
            {{ d.revision.puede_cerrar ? 'se podría cerrar.' : 'todavía no se podría cerrar.' }}
          </p>
          <erp-revision-cierre [revision]="d.revision" />

          <h4>Lo que quedaría en la foto</h4>
          <div class="totales">
            <div>
              <small>Movimientos</small><strong>{{ numero(d.totales.movimientos) }}</strong>
            </div>
            <div>
              <small>Documentos</small><strong>{{ numero(d.totales.documentos) }}</strong>
            </div>
            <div>
              <small>Débito</small><strong>{{ moneda(d.totales.debito) }}</strong>
            </div>
            <div>
              <small>Crédito</small><strong>{{ moneda(d.totales.credito) }}</strong>
            </div>
          </div>
          @if (d.saldosTop.length) {
            <table class="tabla">
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th>Nombre</th>
                  <th class="num">Débito</th>
                  <th class="num">Crédito</th>
                </tr>
              </thead>
              <tbody>
                @for (s of d.saldosTop; track s.cuenta) {
                  <tr>
                    <td>{{ s.cuenta }}</td>
                    <td>{{ s.nombre }}</td>
                    <td class="num">{{ moneda(s.debito) }}</td>
                    <td class="num">{{ moneda(s.credito) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }

          @if (d.casos.length) {
            <h4>Con el mes cerrado</h4>
            @for (c of d.casos; track $index) {
              <div class="caso">
                <div class="caso-cab">
                  <strong>{{ c.titulo }}</strong>
                  <span [class]="'chip ' + (c.resultado === 'rechazado' ? 'error' : 'exito')">
                    {{ c.resultado === 'rechazado' ? 'Se rechaza' : 'Se permite' }}
                  </span>
                </div>
                <div>
                  {{ c.documento }} · <em>{{ c.accion }}</em>
                </div>
                <div class="mensaje">
                  {{ c.resultado === 'rechazado' ? 'Mensaje que vería el usuario: ' : '' }}«{{
                    c.mensaje
                  }}»
                </div>
                <div class="ayuda">{{ c.explicacion }}</div>
              </div>
            }
          }
        }
      </div>
    </details>
  `,
  styles: [
    ESTILOS,
    `
      .nota,
      .veredicto {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        font-size: 0.875rem;
      }
      .nota {
        color: var(--erp-info);
      }
      .veredicto {
        font-weight: 600;
        color: var(--mat-sys-error);
      }
      .veredicto.si {
        color: var(--erp-exito);
      }
      .totales {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
        gap: 0.5rem;
        margin-bottom: 0.75rem;
      }
      .totales div {
        display: flex;
        flex-direction: column;
        padding: 0.5rem 0.75rem;
        background: var(--mat-sys-surface);
        border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      }
      .totales small {
        color: var(--mat-sys-on-surface-variant);
      }
      .caso {
        padding: 0.5rem 0.75rem;
        margin-bottom: 0.5rem;
        background: var(--mat-sys-surface);
        border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
        font-size: 0.875rem;
      }
      .caso-cab {
        display: flex;
        justify-content: space-between;
        gap: 0.5rem;
        margin-bottom: 0.25rem;
      }
      .mensaje {
        margin: 0.25rem 0;
      }
      .caso .ayuda {
        margin: 0;
      }
    `,
  ],
})
export class SimulacionCierre {
  private readonly http = inject(HttpClient);

  protected mes = mesAnterior();
  protected readonly datos = signal<Simulacion | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly fecha = fecha;
  protected readonly numero = numero;
  protected readonly moneda = moneda;

  protected async simular(): Promise<void> {
    const d = await conCarga(this.ocupado, this.error, () =>
      firstValueFrom(
        this.http.get<Simulacion>(`${BASE}/simulacion`, { params: { mes: this.mes || '' } }),
      ),
    );
    this.datos.set(d);
  }
}

/**
 * Descarga un archivo de la API (acta PDF o anexo Excel). Con error, la respuesta llega como
 * Blob: se lee el JSON para mostrar el mensaje del servidor.
 */
export async function descargarArchivo(http: HttpClient, url: string): Promise<void> {
  try {
    const r = await firstValueFrom(http.get(url, { responseType: 'blob', observe: 'response' }));
    const nombre =
      /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'archivo';
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(r.body ?? new Blob());
    enlace.download = nombre;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
  } catch (e) {
    if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
      let cuerpo: unknown = null;
      try {
        cuerpo = JSON.parse(await e.error.text());
      } catch {
        // sin JSON: mensaje genérico
      }
      throw new HttpErrorResponse({ error: cuerpo, status: e.status, statusText: e.statusText });
    }
    throw e;
  }
}
