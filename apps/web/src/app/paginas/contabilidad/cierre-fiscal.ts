import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTabsModule } from '@angular/material/tabs';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RowDataBoundEventArgs,
  type RowSelectEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { type EleccionPdfNota, OpcionesPdfNota, urlPdfNota } from './opciones-pdf-nota';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { Syncfusion } from '../../nucleo/syncfusion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type CierreFila,
  CierreFiscalApi,
  type CuentaResultado,
  type LineaCierre,
  type VistaPreviaCierre,
} from './cierre-fiscal-api';
import { pesosLibro } from './contabilidad-api';
import { DepreciacionesCierre } from './depreciaciones-cierre';

const ESTADOS: Record<number, string> = { 0: 'Borrador', 10: 'Validado', 20: 'Anulado' };

/** Fila de la vista previa: montos como número para ordenar y filtrar (se muestra `original`). */
type LineaVista = Omit<LineaCierre, 'debito' | 'credito'> & {
  debito: number;
  credito: number;
  terceroTexto: string;
  claseTexto: string;
  /** La línea que lleva el resultado a la cuenta de utilidad o pérdida. */
  esResultado: boolean;
  original: LineaCierre;
};
type CierreVista = CierreFila & { periodo: string; estadoTexto: string };

/**
 * Cierre fiscal (reemplaza cierreFiscal.php de integros; la pestaña Depreciaciones es
 * DepreciacionesCierre): cuentas
 * de utilidad y pérdida, vista previa de las clases 4 a 7 por cuenta y tercero, generar la nota de
 * cierre (periodo 13 si la empresa cierra periodos) e historial con anular. Lectura con
 * integros.contabilidad.read; escribir con integros.cierreFiscal.write.
 *
 * Vista previa e historial son grillas (`cierre-fiscal-vista-previa`, `cierre-fiscal-historial`).
 * En el historial, ↑/↓ con el foco en la grilla eligen el cierre, I abre su PDF (el de integros:
 * carta u oficio, una o dos copias) y X anula el seleccionado. Las
 * grillas traen sus teclas (F filtrar, G ir a la grilla, C columnas, T vista), pero en esta página
 * F (fecha de la nota) y G (generar cierre) siguen siendo de sus campos, que se registran antes.
 */
@Component({
  selector: 'erp-cierre-fiscal',
  imports: [
    Atajo,
    BarraGrilla,
    DepreciacionesCierre,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTabsModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-tab-group
      animationDuration="0ms"
      mat-stretch-tabs="false"
      [selectedIndex]="pestana()"
      (selectedIndexChange)="pestana.set($event)"
    >
      <mat-tab label="Cierre fiscal">
        <ng-template matTabContent>
          <div class="contenido">
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (aviso(); as a) {
      <div class="aviso" role="status"><mat-icon>check_circle</mat-icon> {{ a }}</div>
    }

    <section class="bloque">
      <h2>Cuentas del resultado del ejercicio</h2>
      <div class="fila">
        <mat-form-field class="cuenta">
          <mat-label>Cuenta de utilidad</mat-label>
          <input
            matInput
            erpAtajo="U"
            [disabled]="!puedeEscribir()"
            [ngModel]="utilidad()"
            (ngModelChange)="escribir('utilidad', $event)"
            (focus)="opciones.set([])"
            [matAutocomplete]="acU"
          />
          <mat-autocomplete
            #acU="matAutocomplete"
            panelWidth="26rem"
            (optionSelected)="utilidad.set($event.option.value)"
          >
            @for (x of opciones(); track x.codigo) {
              <mat-option [value]="x.codigo">{{ x.codigo }} · {{ x.nombre }}</mat-option>
            }
          </mat-autocomplete>
          <mat-hint>{{ nombreUtilidad() }}</mat-hint>
        </mat-form-field>
        <mat-form-field class="cuenta">
          <mat-label>Cuenta de pérdida</mat-label>
          <input
            matInput
            erpAtajo="R"
            [disabled]="!puedeEscribir()"
            [ngModel]="perdida()"
            (ngModelChange)="escribir('perdida', $event)"
            (focus)="opciones.set([])"
            [matAutocomplete]="acP"
          />
          <mat-autocomplete
            #acP="matAutocomplete"
            panelWidth="26rem"
            (optionSelected)="perdida.set($event.option.value)"
          >
            @for (x of opciones(); track x.codigo) {
              <mat-option [value]="x.codigo">{{ x.codigo }} · {{ x.nombre }}</mat-option>
            }
          </mat-autocomplete>
          <mat-hint>{{ nombrePerdida() }}</mat-hint>
        </mat-form-field>
        @if (puedeEscribir()) {
          <button mat-stroked-button erpAtajo="K" [disabled]="ocupado()" (click)="guardarCuentas()">
            <mat-icon>save</mat-icon> Guardar cuentas
          </button>
        }
      </div>
    </section>

    <section class="bloque">
      <h2>Periodo a cerrar</h2>
      <div class="fila">
        <mat-form-field>
          <mat-label>Desde</mat-label>
          <input
            matInput
            type="date"
            erpAtajo="D"
            [(ngModel)]="desde"
            (ngModelChange)="previa.set(null)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Hasta</mat-label>
          <input
            matInput
            type="date"
            erpAtajo="H"
            [ngModel]="hasta()"
            (ngModelChange)="cambiarHasta($event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fecha de la nota</mat-label>
          <input matInput type="date" erpAtajo="F" [(ngModel)]="fecha" />
          <mat-hint>Dentro del periodo; normalmente el último día.</mat-hint>
        </mat-form-field>
        <mat-form-field class="obs">
          <mat-label>Observación</mat-label>
          <input matInput erpAtajo="O" maxlength="5000" [(ngModel)]="observacion" />
        </mat-form-field>
      </div>
      <div class="fila">
        <button mat-stroked-button erpAtajo="P" [disabled]="ocupado()" (click)="verPrevia()">
          <mat-icon>preview</mat-icon> Vista previa
        </button>
        @if (puedeEscribir()) {
          <button
            mat-flat-button
            erpAtajo="G"
            [disabled]="ocupado() || !previa() || previa()!.lineas.length === 0"
            (click)="generar()"
          >
            <mat-icon>lock_clock</mat-icon> Generar cierre
          </button>
        }
      </div>
    </section>

    @if (previa(); as p) {
      <section class="bloque">
        <h2>
          Vista previa ({{ p.lineas.length }} {{ p.lineas.length === 1 ? 'línea' : 'líneas' }})
        </h2>
        <div class="resumen">
          <div>
            <span>Ingresos</span><b class="num">{{ pesos(p.resumen.ingresos) }}</b>
          </div>
          <div>
            <span>Gastos</span><b class="num">{{ pesos(p.resumen.gastos) }}</b>
          </div>
          <div>
            <span>Costos</span><b class="num">{{ pesos(p.resumen.costos) }}</b>
          </div>
          <div [class.perdida]="p.resumen.tipo === 'perdida'">
            <span>{{ p.resumen.tipo === 'perdida' ? 'Pérdida' : 'Utilidad' }}</span>
            <b class="num">{{ pesos(p.resumen.resultado) }}</b>
          </div>
        </div>
        @if (p.cuentaFaltante) {
          <div class="error" role="alert">
            <mat-icon>warning</mat-icon> Configure la cuenta de
            {{ p.resumen.tipo === 'perdida' ? 'pérdida' : 'utilidad' }} antes de generar el cierre.
          </div>
        }
        @if (p.lineas.length === 0) {
          <p class="tenue">No hay saldos en las clases 4 a 7 para el periodo.</p>
        } @else {
          <ejs-grid
            erpVistaGrilla="cierre-fiscal-vista-previa"
            #vistaP="vistaGrilla"
            [dataSource]="previaVista()"
            locale="es"
            [allowPaging]="previaVista().length > 100"
            [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
            [allowSorting]="true"
            [allowFiltering]="true"
            [filterSettings]="{
              type: 'FilterBar',
              showFilterBarOperator: false,
              showFilterBarStatus: false,
            }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            (rowDataBound)="marcarResultado($event)"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaP"
                [filtrosActivos]="filtrosP.filtros().size"
                [exportable]="true"
                [ocupado]="ocupado()"
                (excel)="exportarPrevia(vistaP, 'excel')"
                (csv)="exportarPrevia(vistaP, 'csv')"
                (recargar)="verPrevia()"
                (quitarFiltros)="filtrosP.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="cuenta" headerText="Cuenta" width="120">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="cuenta" tipo="texto" [filtros]="filtrosP" />
                </ng-template>
              </e-column>
              <e-column field="nombreCuenta" headerText="Nombre" width="240">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nombreCuenta" tipo="texto" [filtros]="filtrosP" />
                </ng-template>
              </e-column>
              <e-column field="terceroTexto" headerText="Tercero" width="220">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="terceroTexto" tipo="texto" [filtros]="filtrosP" />
                </ng-template>
              </e-column>
              <e-column field="claseTexto" headerText="Clase" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="claseTexto"
                    tipo="lista"
                    [filtros]="filtrosP"
                    [opciones]="opcionesClase"
                  />
                </ng-template>
              </e-column>
              <e-column field="debito" headerText="Débito" width="140" textAlign="Right">
                <ng-template #template let-l>{{
                  cero(l.original.debito) ? '' : pesos(l.original.debito)
                }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="debito" tipo="numero" [filtros]="filtrosP" />
                </ng-template>
              </e-column>
              <e-column field="credito" headerText="Crédito" width="140" textAlign="Right">
                <ng-template #template let-l>{{
                  cero(l.original.credito) ? '' : pesos(l.original.credito)
                }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="credito" tipo="numero" [filtros]="filtrosP" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
          <div class="totales">
            <span>Totales del asiento</span>
            <span class="monto"><small>Débito</small> {{ pesos(totales().debito) }}</span>
            <span class="monto"><small>Crédito</small> {{ pesos(totales().credito) }}</span>
          </div>
        }
      </section>
    }

    <section class="bloque">
      <h2>Historial de cierres</h2>
      @if (historial().length === 0) {
        <p class="tenue">Aún no hay cierres fiscales.</p>
      } @else {
        <ejs-grid
          #grillaHistorial
          erpVistaGrilla="cierre-fiscal-historial"
          #vistaH="vistaGrilla"
          aria-label="Historial de cierres (flechas para elegir, X para anular)"
          [dataSource]="historialVista()"
          locale="es"
          [allowPaging]="historialVista().length > 50"
          [pageSettings]="{ pageSize: 50, pageSizes: [25, 50, 100] }"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{
            type: 'FilterBar',
            showFilterBarOperator: false,
            showFilterBarStatus: false,
          }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          (rowSelected)="alSeleccionar($event)"
          (dataBound)="reseleccionar()"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaH"
              [filtrosActivos]="filtrosH.filtros().size"
              [exportable]="true"
              [ocupado]="ocupado()"
              (excel)="exportarHistorial(vistaH, 'excel')"
              (csv)="exportarHistorial(vistaH, 'csv')"
              (recargar)="recargarHistorial()"
              (quitarFiltros)="filtrosH.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column
              field="id"
              [isPrimaryKey]="true"
              [visible]="false"
              [showInColumnChooser]="false"
            />
            <e-column field="ref" headerText="Nota" width="140">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosH" />
              </ng-template>
            </e-column>
            <e-column field="periodo" headerText="Periodo" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="periodo" tipo="texto" [filtros]="filtrosH" />
              </ng-template>
            </e-column>
            <e-column field="fecha" headerText="Fecha" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fecha" tipo="fecha" [filtros]="filtrosH" />
              </ng-template>
            </e-column>
            <e-column field="estadoTexto" headerText="Estado" width="120">
              <ng-template #template let-h>
                <span class="chip" [class]="'chip e' + h.estado">{{ h.estadoTexto }}</span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna
                  campo="estadoTexto"
                  tipo="lista"
                  [filtros]="filtrosH"
                  [opciones]="opcionesEstado"
                />
              </ng-template>
            </e-column>
            <e-column field="usuario" headerText="Usuario" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosH" />
              </ng-template>
            </e-column>
            <e-column
              field="filasAsiento"
              headerText="Filas del asiento"
              width="130"
              textAlign="Right"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="filasAsiento" tipo="numero" [filtros]="filtrosH" />
              </ng-template>
            </e-column>
            <e-column field="observacion" headerText="Observación" width="280">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="observacion" tipo="texto" [filtros]="filtrosH" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
        <div class="fila">
          <button
            mat-stroked-button
            erpAtajo="I"
            erpAtajoEtiqueta="PDF del cierre seleccionado"
            [disabled]="!seleccionado()"
            (click)="verPdf()"
          >
            <mat-icon>picture_as_pdf</mat-icon> PDF del cierre seleccionado
          </button>
          @if (puedeEscribir()) {
            <button
              mat-stroked-button
              class="peligro"
              erpAtajo="X"
              [disabled]="ocupado() || !anulable()"
              (click)="anular()"
            >
              <mat-icon>block</mat-icon> Anular cierre seleccionado
            </button>
          }
        </div>
      }
    </section>
          </div>
        </ng-template>
      </mat-tab>
      <mat-tab label="Depreciaciones">
        <ng-template matTabContent>
          <erp-depreciaciones-cierre />
        </ng-template>
      </mat-tab>
    </mat-tab-group>
  `,
  styles: `
    .contenido {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      padding-top: 1rem;
    }
    h2 {
      margin: 0 0 0.5rem;
      font-size: 1.05rem;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
    .cuenta {
      width: 18rem;
    }
    .obs {
      flex: 1;
      min-width: 16rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      white-space: pre-line;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .resumen {
      display: flex;
      flex-wrap: wrap;
      gap: 1.5rem;
      margin-bottom: 0.75rem;
    }
    .resumen div {
      display: flex;
      flex-direction: column;
    }
    .resumen span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen .perdida b {
      color: var(--mat-sys-error);
    }
    .totales {
      display: flex;
      justify-content: flex-end;
      gap: 2rem;
      padding: 0.4rem 0.5rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container);
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 0;
    }
    .totales .monto {
      min-width: 10rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .totales small {
      font-weight: 400;
      color: var(--mat-sys-on-surface-variant);
    }
    .num {
      text-align: right;
      white-space: nowrap;
    }
    ejs-grid ::ng-deep .e-row.resultado td.e-rowcell {
      font-weight: 600;
      background: var(--mat-sys-surface-container);
    }
    .chip {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .chip.e10 {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.e20 {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class CierreFiscal implements OnInit {
  private readonly api = inject(CierreFiscalApi);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);

  protected readonly puedeEscribir = computed(() =>
    this.sesion.tiene('integros.cierreFiscal.write'),
  );
  /** 0 cierre fiscal, 1 depreciaciones. */
  protected readonly pestana = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);
  protected readonly ocupado = signal(false);

  protected readonly utilidad = signal('');
  protected readonly perdida = signal('');
  private readonly guardadas = signal<{
    utilidad: CuentaResultado | null;
    perdida: CuentaResultado | null;
  }>({ utilidad: null, perdida: null });
  protected readonly opciones = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly nombreUtilidad = computed(() =>
    this.utilidad() === this.guardadas().utilidad?.codigo
      ? (this.guardadas().utilidad?.nombre ?? '')
      : '',
  );
  protected readonly nombrePerdida = computed(() =>
    this.perdida() === this.guardadas().perdida?.codigo
      ? (this.guardadas().perdida?.nombre ?? '')
      : '',
  );

  protected desde = '';
  protected readonly hasta = signal('');
  protected fecha = '';
  protected observacion = '';

  protected readonly previa = signal<VistaPreviaCierre | null>(null);
  protected readonly historial = signal<CierreFila[]>([]);
  /** Id del cierre seleccionado en la grilla del historial (null: ninguno). */
  protected readonly sel = signal<number | null>(null);
  protected readonly seleccionado = computed(
    () => this.historial().find((h) => h.id === this.sel()) ?? null,
  );
  protected readonly anulable = computed(() => {
    const h = this.seleccionado();
    return !!h && h.estado !== 20;
  });
  private readonly grillaHistorial = viewChild<GridComponent>('grillaHistorial');

  protected readonly filtrosP = new FiltrosGrilla();
  protected readonly filtrosH = new FiltrosGrilla();
  protected readonly opcionesClase: OpcionFiltro[] = [
    'Ingreso',
    'Gasto',
    'Costo',
    'Utilidad',
    'Pérdida',
  ].map((t) => ({ valor: t, texto: t }));
  protected readonly opcionesEstado: OpcionFiltro[] = Object.values(ESTADOS).map((t) => ({
    valor: t,
    texto: t,
  }));

  /** Líneas de la vista previa y, al final, la del resultado. */
  protected readonly previaVista = computed<LineaVista[]>(() => {
    const p = this.previa();
    if (!p) return [];
    const aVista = (l: LineaCierre, esResultado: boolean): LineaVista => ({
      ...l,
      debito: Number(l.debito),
      credito: Number(l.credito),
      terceroTexto: esResultado || l.tipoTercero === 0 ? '—' : l.tercero,
      claseTexto: esResultado ? (p.resumen.tipo === 'perdida' ? 'Pérdida' : 'Utilidad') : l.clase,
      esResultado,
      original: l,
    });
    return [
      ...p.lineas.map((l) => aVista(l, false)),
      ...(p.resultado ? [aVista(p.resultado, true)] : []),
    ].filter((l) => this.filtrosP.cumple(l as unknown as Record<string, unknown>));
  });

  protected readonly historialVista = computed<CierreVista[]>(() =>
    this.historial()
      .map((h) => ({
        ...h,
        periodo: `${h.desde ?? ''} a ${h.hasta ?? ''}`,
        estadoTexto: this.estado(h.estado),
      }))
      .filter((h) => this.filtrosH.cumple(h as unknown as Record<string, unknown>)),
  );
  protected readonly totales = computed(() => {
    const p = this.previa();
    let d = 0n;
    let c = 0n;
    for (const l of [...(p?.lineas ?? []), ...(p?.resultado ? [p.resultado] : [])]) {
      d += centavos(l.debito);
      c += centavos(l.credito);
    }
    return { debito: deCentavos(d), credito: deCentavos(c) };
  });

  private busqueda = 0;

  constructor() {
    inject(Syncfusion).preparar();
  }

  protected readonly pesos = pesosLibro;
  protected cero(v: string): boolean {
    return centavos(v) === 0n;
  }
  protected estado(e: number): string {
    return ESTADOS[e] ?? String(e);
  }

  async ngOnInit(): Promise<void> {
    await this.hacer(async () => {
      const r = await this.api.inicio();
      this.guardadas.set({ utilidad: r.utilidad, perdida: r.perdida });
      this.utilidad.set(r.utilidad?.codigo ?? '');
      this.perdida.set(r.perdida?.codigo ?? '');
      this.desde = r.sugerido.desde;
      this.hasta.set(r.sugerido.hasta);
      this.fecha = r.sugerido.hasta;
      this.historial.set(r.historial);
    });
  }

  private async hacer(fn: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    this.aviso.set(null);
    try {
      await fn();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async escribir(campo: 'utilidad' | 'perdida', v: unknown): Promise<void> {
    const texto = typeof v === 'string' ? v : '';
    (campo === 'utilidad' ? this.utilidad : this.perdida).set(texto);
    const n = ++this.busqueda;
    if (texto.trim().length < 2) {
      this.opciones.set([]);
      return;
    }
    try {
      const r = await this.api.cuentas(texto.trim());
      if (n === this.busqueda) this.opciones.set(r);
    } catch {
      /* La búsqueda es solo una ayuda. */
    }
  }

  /** Al cambiar el fin del periodo, la fecha de la nota lo sigue si iba igual. */
  protected cambiarHasta(v: string): void {
    if (this.fecha === this.hasta()) this.fecha = v;
    this.hasta.set(v);
    this.previa.set(null);
  }

  protected guardarCuentas(): Promise<void> {
    return this.hacer(async () => {
      const r = await this.api.guardarCuentas(this.utilidad().trim(), this.perdida().trim());
      this.guardadas.set(r);
      this.aviso.set('Cuentas guardadas.');
      if (this.previa()) await this.cargarPrevia();
    });
  }

  private async cargarPrevia(): Promise<void> {
    this.previa.set(await this.api.vistaPrevia(this.desde, this.hasta()));
  }

  protected verPrevia(): Promise<void> {
    return this.hacer(() => this.cargarPrevia());
  }

  protected async generar(): Promise<void> {
    const p = this.previa();
    if (!p) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Generar cierre fiscal',
      mensaje: `Se crea y valida la nota de cierre del ${this.desde} al ${this.hasta()} con fecha ${this.fecha}: deja en cero las cuentas de las clases 4 a 7 y lleva la ${p.resumen.tipo === 'perdida' ? 'pérdida' : 'utilidad'} de ${pesosLibro(p.resumen.resultado)} a su cuenta.`,
      aceptar: 'Generar',
      icono: 'lock_clock',
    });
    if (!ok) return;
    await this.hacer(async () => {
      const r = await this.api.generar({
        desde: this.desde,
        hasta: this.hasta(),
        fecha: this.fecha,
        observacion: this.observacion,
      });
      this.historial.set(await this.api.historial());
      this.sel.set(null);
      this.previa.set(null);
      this.aviso.set(`Cierre fiscal ${r.ref} generado con ${r.lineas} líneas.`);
    });
  }

  protected marcarResultado(e: RowDataBoundEventArgs): void {
    if ((e.data as LineaVista | undefined)?.esResultado) e.row?.classList.add('resultado');
  }

  /** El PDF de la nota del cierre seleccionado, en otra pestaña. */
  protected async verPdf(): Promise<void> {
    const h = this.seleccionado();
    if (!h) return;
    const o = await firstValueFrom(
      this.dialogo
        .open<OpcionesPdfNota, unknown, EleccionPdfNota>(OpcionesPdfNota, {
          data: { titulo: `PDF del cierre ${h.ref}`, columnas: false },
          width: '28rem',
        })
        .afterClosed(),
    );
    if (o) {
      window.open(
        urlPdfNota(`/api/web/contabilidad/cierre-fiscal/${h.id}/pdf`, o),
        '_blank',
        'noopener',
      );
    }
  }

  /** La fila elegida (clic o ↑/↓, que maneja VistaGrilla) es la que anula X. */
  protected alSeleccionar(e: RowSelectEventArgs): void {
    const h = e.data as CierreVista | CierreVista[] | undefined;
    const fila = Array.isArray(h) ? h[0] : h;
    if (fila) this.sel.set(fila.id);
  }

  /**
   * Al repintar (tras anular o recargar) vuelve a seleccionar el mismo cierre; si ya no está,
   * VistaGrilla selecciona la primera fila.
   */
  protected reseleccionar(): void {
    const g = this.grillaHistorial();
    const id = this.sel();
    if (!g || id === null) return;
    const i = (g.getCurrentViewRecords() as CierreVista[]).findIndex((h) => h.id === id);
    if (i >= 0) g.selectRow(i);
  }

  protected recargarHistorial(): Promise<void> {
    return this.hacer(async () => this.historial.set(await this.api.historial()));
  }

  protected exportarPrevia(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.previaVista().map(({ original: _o, ...l }) => l),
      'cierre-fiscal-vista-previa',
    );
  }

  protected exportarHistorial(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.historialVista(), 'cierre-fiscal-historial');
  }

  protected async anular(): Promise<void> {
    const h = this.seleccionado();
    if (!h || h.estado === 20) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Anular cierre fiscal',
      mensaje: `¿Anular ${h.ref} (${h.desde} a ${h.hasta})? Se quita su asiento y las cuentas de resultado vuelven a mostrar sus saldos.`,
      aceptar: 'Anular',
      peligro: true,
    });
    if (!ok) return;
    await this.hacer(async () => {
      this.historial.set(await this.api.anular(h.id));
      this.aviso.set(`Cierre ${h.ref} anulado.`);
    });
  }
}

function centavos(v: string): bigint {
  const m = /^\s*(-?)(\d*)(?:\.(\d{0,2}))?\s*$/.exec(v ?? '');
  if (!m) return 0n;
  const c = BigInt(m[2] || '0') * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
  return m[1] === '-' ? -c : c;
}

function deCentavos(c: bigint): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
