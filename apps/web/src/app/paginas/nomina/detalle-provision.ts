import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type DetalleProvisionMes,
  type ExplicacionProvision,
  NominaApi,
  type PagoEntidadesMes,
} from './nomina-api';
import { type EntidadAPagar, PagoEntidad } from './pago-entidad';

/** Bloques de conceptos del detalle, en el orden de provisiones_card.php. */
const BLOQUES: Array<{ titulo: string; conceptos: Array<[string, string]> }> = [
  {
    titulo: 'Prestaciones sociales',
    conceptos: [
      ['cesantias', 'Cesantías'],
      ['interes_cesantias', 'Intereses de cesantías'],
      ['prima_servicios', 'Prima de servicios'],
      ['provision_vacaciones', 'Vacaciones'],
      ['total', 'Total prestaciones'],
    ],
  },
  {
    titulo: 'Seguridad social (empresa)',
    conceptos: [
      ['pension', 'Pensión'],
      ['riesgos_laborales', 'ARL'],
      ['salud', 'Salud'],
      ['total_seguridad_social', 'Total seguridad social'],
    ],
  },
  {
    titulo: 'Parafiscales',
    conceptos: [
      ['caja_compensacion', 'Caja de compensación'],
      ['sena', 'SENA'],
      ['icbf', 'ICBF'],
      ['total_parafiscales', 'Total parafiscales'],
    ],
  },
  {
    titulo: 'Aportes del empleado',
    conceptos: [
      ['salud_empleado', 'Salud'],
      ['pension_empleado', 'Pensión'],
      ['fsp_empleado', 'Fondo de solidaridad'],
      ['total_empleado', 'Total empleado'],
      ['total_neto', 'Devengado del mes'],
    ],
  },
];

/** Columnas de la grilla de empleados (concepto del detalle → título). */
const COLUMNAS_EMPLEADO: Array<[string, string]> = [
  ['cesantias', 'Cesantías'],
  ['interes_cesantias', 'Intereses'],
  ['prima_servicios', 'Prima'],
  ['provision_vacaciones', 'Vacaciones'],
  ['pension', 'Pensión'],
  ['riesgos_laborales', 'ARL'],
  ['caja_compensacion', 'Caja'],
  ['salud', 'Salud'],
  ['sena', 'SENA'],
  ['icbf', 'ICBF'],
];

interface FilaEmpleado {
  nombre: string;
  liquidacion: string;
  base_prestaciones: number;
  base_aportes: number;
  [concepto: string]: string | number;
}

interface FilaEntidad {
  fk_soc: number;
  nombre: string;
  nit: string;
  tipo_label: string;
  causado: number;
  pagado: number;
  pendiente: number;
}

interface FilaPagoEntidad {
  fk_egreso: number;
  ref: string;
  fecha: string;
  nombre: string;
  tipo_label: string;
  banco: string;
  valor: number;
  estado: string;
  anulado: boolean;
}

const pesos = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === ''
    ? '—'
    : '$ ' + Number(v).toLocaleString('es-CO', { maximumFractionDigits: 0 });

/** El texto del tooltip de un valor: fórmula, nota y motivo. */
const explicar = (e: ExplicacionProvision | undefined, encabezado?: string): string =>
  [encabezado, e?.formula, e?.nota, e?.motivo_texto].filter(Boolean).join('\n\n');

/**
 * Detalle de la provisión de un mes (provisiones_card.php con /provisiones/detalle): el mes completo
 * o una de sus liquidaciones, cada valor con su fórmula (tooltip), los empleados y lo que se debe a
 * cada entidad. Si la fila guardada no coincide con las nóminas, avisa y permite recalcularla
 * (nomina.liquidador.write).
 *
 * Atajos: R recalcular.
 */
@Component({
  selector: 'erp-detalle-provision',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DecimalPipe,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    PagoEntidad,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (detalle(); as d) {
      @if (d.liquidaciones.length > 1) {
        <mat-button-toggle-group
          [value]="seleccion()"
          (change)="elegir($event.value)"
          aria-label="Periodo"
        >
          <mat-button-toggle [value]="0">Mes completo</mat-button-toggle>
          @for (l of d.liquidaciones; track l.id) {
            <mat-button-toggle [value]="l.id">{{ l.ref }}</mat-button-toggle>
          }
        </mat-button-toggle-group>
      }
      @if (d.difiere_guardado) {
        <div class="aviso" role="status">
          <mat-icon>warning</mat-icon>
          <span>
            La provisión guardada de este mes no coincide con sus nóminas. Aquí se muestran los valores
            calculados de las nóminas (los mismos de los asientos).
          </span>
          @if (puedeRecalcular()) {
            <button mat-stroked-button type="button" erpAtajo="R" [disabled]="recalculando()" (click)="recalcular()">
              <mat-icon>sync</mat-icon> Recalcular
            </button>
          }
        </div>
      }
      @for (a of d.avisos; track $index) {
        <p class="aviso"><mat-icon>info</mat-icon> {{ a }}</p>
      }
      <div class="bloques">
        @for (b of bloques; track b.titulo) {
          <section class="bloque">
            <h3>{{ b.titulo }}</h3>
            @for (c of b.conceptos; track c[0]) {
              <div
                class="valor"
                [class.total]="c[0].startsWith('total')"
                [matTooltip]="explicar(d.conceptos[c[0]], d.encabezados[c[0]])"
                matTooltipClass="tooltip-lineas"
                tabindex="0"
              >
                <span>
                  {{ c[1] }}
                  @if (d.conceptos[c[0]]?.motivo_codigo) {
                    <mat-icon class="motivo">info</mat-icon>
                  }
                </span>
                <strong>{{ pesos(d.conceptos[c[0]]?.valor) }}</strong>
              </div>
            }
          </section>
        }
      </div>

      <h3 class="seccion">Empleados</h3>
      <ejs-grid
        erpVistaGrilla="nomina-provision-empleados"
        #vistaE="vistaGrilla"
        [dataSource]="empleadosFiltrados()"
        locale="es"
        height="320"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
        [urlFila]="sinVentana"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaE"
            [filtrosActivos]="filtrosE.filtros().size"
            (excel)="exportarEmpleados(vistaE, 'excel')"
            (csv)="exportarEmpleados(vistaE, 'csv')"
            (recargar)="cargar()"
            (quitarFiltros)="filtrosE.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="nombre" headerText="Empleado" width="190">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtrosE" />
            </ng-template>
          </e-column>
          <e-column field="liquidacion" headerText="Liquidación" width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="liquidacion" tipo="texto" [filtros]="filtrosE" />
            </ng-template>
          </e-column>
          <e-column field="base_prestaciones" headerText="Base prestaciones" width="150" textAlign="Right" format="N0">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="base_prestaciones" tipo="numero" [filtros]="filtrosE" />
            </ng-template>
          </e-column>
          <e-column field="base_aportes" headerText="IBC" width="130" textAlign="Right" format="N0">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="base_aportes" tipo="numero" [filtros]="filtrosE" />
            </ng-template>
          </e-column>
          @for (c of columnasEmpleado; track c[0]) {
            <e-column [field]="c[0]" [headerText]="c[1]" width="120" textAlign="Right" format="N0" [allowFiltering]="false">
              <ng-template #template let-f>
                <span [matTooltip]="f['_' + c[0]]" matTooltipClass="tooltip-lineas">{{ f[c[0]] | number: '1.0-0' }}</span>
              </ng-template>
            </e-column>
          }
        </e-columns>
      </ejs-grid>

      @if (pago(); as p) {
        <h3 class="seccion">Entidades del mes</h3>
        @if (p.refs_borrador.length) {
          <p class="ayuda">
            Sin validar ({{ p.refs_borrador.join(', ') }}): sin asiento todavía no se le debe nada a las
            entidades por esas nóminas.
          </p>
        }
        @if (aPagar(); as e) {
          <erp-pago-entidad
            [anio]="anio()"
            [mes]="mes()"
            [etiquetaMes]="p.mes"
            [entidad]="e"
            [bancos]="p.bancos"
            (pagado)="pagado($event)"
            (cerrar)="aPagar.set(null)"
          />
        }
        <ejs-grid
          erpVistaGrilla="nomina-provision-entidades"
          #vistaP="vistaGrilla"
          [dataSource]="entidadesFiltradas()"
          locale="es"
          [height]="entidades().length > 8 ? 300 : 'auto'"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="sinVentana"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaP"
              [filtrosActivos]="filtrosP.filtros().size"
              (excel)="exportarEntidades(vistaP, 'excel')"
              (csv)="exportarEntidades(vistaP, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtrosP.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="nombre" headerText="Entidad" width="200">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtrosP" />
              </ng-template>
            </e-column>
            <e-column field="nit" headerText="NIT" width="120">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtrosP" />
              </ng-template>
            </e-column>
            <e-column field="tipo_label" headerText="Tipo" width="150">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tipo_label" tipo="texto" [filtros]="filtrosP" />
              </ng-template>
            </e-column>
            <e-column field="causado" headerText="Causado" width="130" textAlign="Right" format="N0">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="causado" tipo="numero" [filtros]="filtrosP" />
              </ng-template>
            </e-column>
            <e-column field="pagado" headerText="Pagado" width="130" textAlign="Right" format="N0">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="pagado" tipo="numero" [filtros]="filtrosP" />
              </ng-template>
            </e-column>
            <e-column field="pendiente" headerText="Pendiente" width="130" textAlign="Right" format="N0">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="pendiente" tipo="numero" [filtros]="filtrosP" />
              </ng-template>
            </e-column>
            @if (p.puede_pagar && p.disponible) {
              <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                <ng-template #template let-f>
                  @if (f.pendiente > 0.005) {
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Pagar a la entidad"
                      [attr.aria-label]="'Pagar a ' + f.nombre"
                      (click)="$event.stopPropagation(); aPagar.set(f)"
                    >
                      <mat-icon>payments</mat-icon>
                    </button>
                  } @else if (f.pendiente < -0.005) {
                    <mat-icon class="de-mas" matTooltip="Pagado de más: anula el egreso que sobra">warning</mat-icon>
                  }
                </ng-template>
              </e-column>
            }
          </e-columns>
        </ejs-grid>
        @if (pagosEntidades().length) {
          <h3 class="seccion">Egresos del mes</h3>
          <ejs-grid
            erpVistaGrilla="nomina-provision-egresos"
            #vistaE2="vistaGrilla"
            [dataSource]="pagosFiltrados()"
            locale="es"
            [height]="pagosEntidades().length > 8 ? 300 : 'auto'"
            [allowSorting]="true"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [allowReordering]="true"
            [showColumnChooser]="true"
            gridLines="Both"
            [enableHover]="true"
            [urlFila]="sinVentana"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaE2"
                [filtrosActivos]="filtrosG.filtros().size"
                (excel)="exportarPagos(vistaE2, 'excel')"
                (csv)="exportarPagos(vistaE2, 'csv')"
                (recargar)="cargar()"
                (quitarFiltros)="filtrosG.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="ref" headerText="Egreso" width="140">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosG" />
                </ng-template>
                <ng-template #template let-x>
                  <span [class.anulado]="x.anulado">{{ x.ref }}</span>
                </ng-template>
              </e-column>
              <e-column field="fecha" headerText="Fecha" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="fecha" tipo="texto" [filtros]="filtrosG" />
                </ng-template>
              </e-column>
              <e-column field="nombre" headerText="Entidad" width="200">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtrosG" />
                </ng-template>
              </e-column>
              <e-column field="tipo_label" headerText="Tipo" width="150">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="tipo_label" tipo="texto" [filtros]="filtrosG" />
                </ng-template>
              </e-column>
              <e-column field="banco" headerText="Banco" width="160">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="banco" tipo="texto" [filtros]="filtrosG" />
                </ng-template>
              </e-column>
              <e-column field="valor" headerText="Valor" width="130" textAlign="Right" format="N0">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtrosG" />
                </ng-template>
              </e-column>
              <e-column field="estado" headerText="Estado" width="110">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="estado" tipo="texto" [filtros]="filtrosG" />
                </ng-template>
              </e-column>
              @if (p.puede_pagar) {
                <e-column headerText="Acciones" width="100" [allowFiltering]="false" [allowSorting]="false">
                  <ng-template #template let-x>
                    @if (!x.anulado) {
                      <button
                        mat-icon-button
                        type="button"
                        matTooltip="Anular el egreso (vuelve a quedar pendiente)"
                        [attr.aria-label]="'Anular ' + x.ref"
                        [disabled]="anulando()"
                        (click)="$event.stopPropagation(); anular(x)"
                      >
                        <mat-icon>block</mat-icon>
                      </button>
                    }
                  </ng-template>
                </e-column>
              }
            </e-columns>
          </ejs-grid>
        }
        @if (!p.disponible) {
          <p class="ayuda">Falta reinicializar el módulo de Nómina para registrar pagos a entidades.</p>
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .error,
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      padding: 0.5rem 0.75rem;
      background: var(--erp-nota-fondo);
      border: 1px solid var(--erp-nota-borde);
      color: var(--erp-nota);
    }
    .aviso span {
      flex: 1;
    }
    .bloques {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
      gap: 0.5rem;
    }
    .bloque {
      display: flex;
      flex-direction: column;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.25rem;
      font-size: 0.8rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .seccion {
      margin-top: 0.5rem;
    }
    .valor {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.15rem 0;
      cursor: help;
    }
    .valor strong {
      white-space: nowrap;
    }
    .valor span {
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }
    .valor.total {
      border-top: 1px solid var(--mat-sys-outline-variant);
      margin-top: 0.15rem;
      padding-top: 0.25rem;
    }
    .motivo {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
      color: var(--erp-info);
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .anulado {
      text-decoration: line-through;
    }
    .de-mas {
      color: var(--mat-sys-error);
    }
  `,
})
export class DetalleProvision implements OnInit {
  private readonly api = inject(NominaApi);
  private readonly sesion = inject(SesionService);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  readonly anio = input.required<number>();
  readonly mes = input.required<number>();
  /** rowid de la fila APR (para recalcularla); null si el mes no tiene fila guardada. */
  readonly idProvision = input<number | null>(null);
  /** La fila guardada se recalculó. */
  readonly recalculada = output<void>();

  protected readonly bloques = BLOQUES;
  protected readonly columnasEmpleado = COLUMNAS_EMPLEADO;
  protected readonly pesos = pesos;
  protected readonly explicar = explicar;
  protected readonly sinVentana = (): string | null => null;
  protected readonly detalle = signal<DetalleProvisionMes | null>(null);
  protected readonly pago = signal<PagoEntidadesMes | null>(null);
  protected readonly seleccion = signal(0);
  protected readonly cargando = signal(false);
  protected readonly recalculando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtrosE = new FiltrosGrilla();
  protected readonly filtrosP = new FiltrosGrilla();
  protected readonly filtrosG = new FiltrosGrilla();
  /** Entidad cuyo pago se está registrando (panel encima de la grilla). */
  protected readonly aPagar = signal<EntidadAPagar | null>(null);
  protected readonly anulando = signal(false);
  protected readonly puedeRecalcular = computed(
    () => this.idProvision() !== null && this.sesion.tiene('nomina.liquidador.write'),
  );

  private readonly empleados = computed<FilaEmpleado[]>(() =>
    (this.detalle()?.empleados ?? []).map((e) => {
      const f: FilaEmpleado = {
        nombre: e.nombre,
        liquidacion: e.liquidacion,
        base_prestaciones: Number(e.base_prestaciones),
        base_aportes: Number(e.base_aportes),
      };
      for (const [k] of COLUMNAS_EMPLEADO) {
        f[k] = Number(e.conceptos[k]?.valor ?? 0);
        f[`_${k}`] = explicar(e.conceptos[k]);
      }
      return f;
    }),
  );
  protected readonly empleadosFiltrados = computed(() =>
    this.empleados().filter((f) => this.filtrosE.cumple(f as Record<string, unknown>)),
  );
  protected readonly entidades = computed<FilaEntidad[]>(() =>
    (this.pago()?.entidades ?? []).map((e) => ({
      fk_soc: e.fk_soc,
      nombre: e.nombre,
      nit: e.nit ?? '',
      tipo_label: e.tipo_label,
      causado: Number(e.causado),
      pagado: Number(e.pagado),
      pendiente: Number(e.pendiente),
    })),
  );
  protected readonly entidadesFiltradas = computed(() =>
    this.entidades().filter((f) => this.filtrosP.cumple(f as unknown as Record<string, unknown>)),
  );

  protected readonly pagosEntidades = computed<FilaPagoEntidad[]>(() =>
    (this.pago()?.pagos ?? []).map((x) => ({
      fk_egreso: x.fk_egreso,
      ref: x.ref ?? `#${x.fk_egreso}`,
      fecha: x.fecha,
      nombre: x.nombre ?? '',
      tipo_label: x.tipo_label ?? '',
      banco: x.banco ?? '',
      valor: Number(x.valor),
      estado: x.anulado ? 'Anulado' : 'Validado',
      anulado: !!x.anulado,
    })),
  );
  protected readonly pagosFiltrados = computed(() =>
    this.pagosEntidades().filter((f) => this.filtrosG.cumple(f as unknown as Record<string, unknown>)),
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  protected async pagado(msg: string): Promise<void> {
    this.aPagar.set(null);
    this.aviso.open(msg, 'Cerrar', { duration: 6000 });
    await this.cargar();
  }

  /** Anula el egreso de un pago a entidad (pagoEntidades/anular). */
  protected async anular(x: FilaPagoEntidad): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Anular pago a entidad',
      mensaje: `¿Anular el egreso ${x.ref} a ${x.nombre} por ${pesos(x.valor)}? Se anula con su asiento contrario y su movimiento de banco, y el valor vuelve a quedar pendiente.`,
      aceptar: 'Anular egreso',
      peligro: true,
    });
    if (!si) return;
    this.anulando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.anularPagoEntidad(x.fk_egreso);
      if (r.status === 1) this.aviso.open(r.msg, 'Cerrar', { duration: 6000 });
      else this.error.set(r.msg);
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.anulando.set(false);
    }
  }

  protected exportarPagos(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.pagosFiltrados().map(({ anulado: _a, ...f }) => f),
      `provision-${this.anio()}-${this.mes()}-egresos`,
    );
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [d, p] = await Promise.all([
        this.api.detalleProvision(this.anio(), this.mes(), this.seleccion()),
        this.api.pagoEntidades(this.anio(), this.mes()),
      ]);
      this.detalle.set(d);
      this.pago.set(p);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected elegir(id: number): void {
    this.seleccion.set(id);
    void this.cargar();
  }

  protected async recalcular(): Promise<void> {
    const id = this.idProvision();
    if (id === null) return;
    this.recalculando.set(true);
    try {
      const r = await this.api.recalcularProvision(id);
      this.aviso.open(r.msg, 'Cerrar', { duration: 5000 });
      this.recalculada.emit();
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.recalculando.set(false);
    }
  }

  protected exportarEmpleados(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.empleadosFiltrados().map((f) =>
        Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith('_'))),
      ),
      `provision-${this.anio()}-${this.mes()}-empleados`,
    );
  }

  protected exportarEntidades(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.entidadesFiltradas(), `provision-${this.anio()}-${this.mes()}-entidades`);
  }
}
