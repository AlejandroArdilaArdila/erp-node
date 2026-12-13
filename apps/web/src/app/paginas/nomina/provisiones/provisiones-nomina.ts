import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { DetalleProvision } from './detalle-provision';
import { PlanillaPila } from '../pila/planilla-pila';
import { type AuditoriaProvisionMes, type EntidadPorPagar, type EstadisticasProvisiones, NominaProvisionesApi, ORDENABLES_PROVISIONES, type ProvisionMes } from './provisiones-api';

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

/** Conceptos de la fila APR como columnas (campo → título), en el orden de Dolibarr. */
const CONCEPTOS: Array<[keyof ProvisionMes, string, boolean]> = [
  ['lpe_cesantias', 'Cesantías', true],
  ['lpe_interes_cesantias', 'Intereses', true],
  ['lpe_prima_servicios', 'Prima', true],
  ['lpe_provision_vacaciones', 'Vacaciones', true],
  ['lpe_total', 'Total prestaciones', true],
  ['lpe_pension', 'Pensión', true],
  ['lpe_caja_compensacion', 'Caja', true],
  ['lpe_riesgos_laborales', 'ARL', true],
  ['lpe_salud', 'Salud', false],
  ['lpe_sena', 'SENA', false],
  ['lpe_icbf', 'ICBF', false],
  ['lpe_total_neto', 'Devengado', true],
];

interface Fila {
  lpe_rowid: number;
  lpe_ref: string;
  mes: string;
  anio: number;
  numMes: number;
  lpe_fecha: Date | null;
  lpe_tms: Date | null;
  aportes: number;
  estado: string;
  validada: boolean;
  pendiente: number;
  [campo: string]: string | number | boolean | Date | null;
}

const n = (t: string | number | null | undefined) =>
  t === null || t === undefined || t === '' ? 0 : Number(t);
const aFila = (p: ProvisionMes): Fila => {
  const fecha = (p.lpe_fecha ?? '').slice(0, 10);
  const anio = Number(fecha.slice(0, 4));
  const numMes = Number(fecha.slice(5, 7));
  const f: Fila = {
    lpe_rowid: p.lpe_rowid,
    lpe_ref: p.lpe_ref ?? '',
    mes: numMes ? `${MESES[numMes - 1]} ${anio}` : '',
    anio,
    numMes,
    lpe_fecha: aFecha(p.lpe_fecha),
    lpe_tms: aFecha(p.lpe_tms),
    aportes:
      n(p.lpe_pension) +
      n(p.lpe_caja_compensacion) +
      n(p.lpe_riesgos_laborales) +
      n(p.lpe_salud) +
      n(p.lpe_sena) +
      n(p.lpe_icbf),
    estado: p.nomina_estado === 2 ? 'Validada' : 'Sin validar',
    validada: p.nomina_estado === 2,
    pendiente: n(p.pago_entidades?.pendiente),
  };
  for (const [k] of CONCEPTOS) (f as Record<string, unknown>)[k] = n(p[k] as string | null);
  return f;
};

interface FilaEntidad {
  nombre: string;
  nit: string;
  tipo_label: string;
  causado: number;
  pagado: number;
  pendiente: number;
  meses_pendientes: number;
}

interface FilaAuditoria {
  ref: string;
  anio: number;
  mes: number;
  liquidaciones: string;
  alerta: string;
  difGuardado: number;
  difContable: number;
  conAlerta: boolean;
}

const maxAbs = (m: AuditoriaProvisionMes, k: 'dif_guardado' | 'dif_contable') =>
  m.conceptos.reduce((a, c) => (Math.abs(Number(c[k])) > Math.abs(a) ? Number(c[k]) : a), 0);

/**
 * Provisiones del empleador (reemplaza custom/nomina/provisiones_list.php y provisiones_card.php):
 * una fila APR por mes con prestaciones, aportes y el estado de la nómina; clic en un mes abre el
 * detalle explicado. "Por pagar a entidades" resume lo que la nómina contabilizada le debe a cada
 * EPS, fondo, ARL y caja. "Auditoría" (nomina.provisiones.auditar, el Modo Dev de Dolibarr) compara
 * lo guardado con lo que dan las nóminas y lo contabilizado, y recalcula.
 *
 * "Planilla PILA" revisa y descarga el archivo plano del mes para el operador (planilla-pila.ts).
 *
 * Atajos: A año, M mes, P planilla PILA.
 */
@Component({
  selector: 'erp-provisiones-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DetalleProvision,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    PanelLateral,
    PlanillaPila,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <mat-button-toggle-group
        [value]="vistaActiva()"
        (change)="vistaActiva.set($event.value)"
        aria-label="Vista"
      >
        <mat-button-toggle value="meses">Meses</mat-button-toggle>
        <mat-button-toggle value="entidades">Por pagar a entidades</mat-button-toggle>
        @if (puedeAuditar()) {
          <mat-button-toggle value="auditoria">Auditoría</mat-button-toggle>
        }
      </mat-button-toggle-group>
      @if (vistaActiva() !== 'auditoria') {
        <mat-form-field class="corto">
          <mat-label>Año</mat-label>
          <mat-select erpAtajo="A" [ngModel]="anio()" (ngModelChange)="anio.set($event)">
            @if (vistaActiva() === 'entidades') {
              <mat-option [value]="0">Todos</mat-option>
            }
            @for (a of anios; track a) {
              <mat-option [value]="a">{{ a }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      @if (vistaActiva() === 'meses') {
        <mat-form-field class="corto">
          <mat-label>Mes</mat-label>
          <mat-select erpAtajo="M" [ngModel]="mes()" (ngModelChange)="mes.set($event)">
            <mat-option [value]="0">Todos</mat-option>
            @for (m of meses; track $index) {
              <mat-option [value]="$index + 1">{{ m }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <button
          mat-stroked-button
          type="button"
          class="accion"
          erpAtajo="P"
          (click)="pilaAbierta.set(true)"
        >
          <mat-icon>description</mat-icon> Planilla PILA
        </button>
        @if (estadisticas(); as e) {
          <div class="tarjetas" aria-label="Provisiones del año">
            <div class="tarjeta">
              <span>Meses {{ e.year }}</span
              ><strong>{{ e.meses }}</strong>
            </div>
            <div class="tarjeta ancha">
              <span>Prestaciones</span><strong>{{ pesos(e.prestaciones) }}</strong>
            </div>
            <div class="tarjeta ancha">
              <span>Aportes</span><strong>{{ pesos(e.aportes) }}</strong>
            </div>
            <div class="tarjeta ancha">
              <span>Devengado</span><strong>{{ pesos(e.devengado) }}</strong>
            </div>
            <div class="tarjeta">
              <span>Último</span><strong>{{ e.ultimo || '—' }}</strong>
            </div>
          </div>
        }
      }
      @if (vistaActiva() === 'auditoria') {
        <button
          mat-stroked-button
          type="button"
          class="accion"
          [disabled]="ocupado()"
          (click)="recalcularTodos()"
        >
          <mat-icon>sync</mat-icon> Recalcular los que difieren
        </button>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @switch (vistaActiva()) {
      @case ('meses') {
        @if (c.error(); as e) {
          <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
        }
        <div class="contenedor-grilla" [class.cargando]="c.cargando()">
          <ejs-grid
            #grilla
            erpVistaGrilla="nomina-provisiones"
            #vista="vistaGrilla"
            [dataSource]="c.datos()"
            locale="es"
            height="100%"
            [allowPaging]="true"
            [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200] }"
            [allowSorting]="true"
            [allowMultiSorting]="false"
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
            (dataStateChange)="c.cargar($event)"
            [urlFila]="sinVentana"
            (clicFila)="abrir($event)"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vista"
                [filtrosActivos]="c.filtros.filtros().size"
                [ocupado]="c.exportando()"
                (excel)="exportar('excel')"
                (csv)="exportar('csv')"
                (recargar)="recargar()"
                (quitarFiltros)="c.filtros.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="lpe_ref" headerText="Referencia" width="140">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="lpe_ref" tipo="texto" [filtros]="c.filtros" />
                </ng-template>
              </e-column>
              <e-column field="lpe_fecha" headerText="Mes" width="150">
                <ng-template #template let-f>{{ f.mes }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="lpe_fecha" tipo="fecha" [filtros]="c.filtros" />
                </ng-template>
              </e-column>
              <e-column
                field="estado"
                headerText="Nómina"
                width="130"
                textAlign="Center"
                [allowSorting]="false"
                [allowFiltering]="false"
              >
                <ng-template #template let-f>
                  <span class="estado" [class.activo]="f.validada" [class.alerta]="!f.validada">{{
                    f.estado
                  }}</span>
                </ng-template>
              </e-column>
              @for (k of conceptos; track k[0]) {
                <e-column
                  [field]="k[0]"
                  [headerText]="k[1]"
                  width="140"
                  textAlign="Right"
                  format="N0"
                  [visible]="k[2]"
                >
                  <ng-template #filterTemplate>
                    <erp-filtro-columna [campo]="k[0]" tipo="numero" [filtros]="c.filtros" />
                  </ng-template>
                </e-column>
              }
              <e-column
                field="aportes"
                headerText="Aportes"
                width="140"
                textAlign="Right"
                format="N0"
                [allowSorting]="false"
                [allowFiltering]="false"
              />
              <e-column
                field="pendiente"
                headerText="Por pagar a entidades"
                width="170"
                textAlign="Right"
                format="N0"
                [allowSorting]="false"
                [allowFiltering]="false"
              />
              <e-column
                field="lpe_tms"
                headerText="Actualizada"
                width="160"
                type="date"
                format="dd/MM/yyyy HH:mm"
                [visible]="false"
              >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="lpe_tms" tipo="fecha" [filtros]="c.filtros" />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }
      @case ('entidades') {
        <p class="ayuda">
          Lo que la nómina contabilizada (validada) le debe a cada entidad. Para pagar o anular un
          pago, abre el mes en la pestaña de provisiones: su detalle tiene las entidades y los
          egresos.
        </p>
        <div class="contenedor-grilla">
          <ejs-grid
            erpVistaGrilla="nomina-provisiones-entidades"
            #vistaEnt="vistaGrilla"
            [dataSource]="entidadesFiltradas()"
            locale="es"
            height="100%"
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
            [urlFila]="sinVentana"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaEnt"
                [filtrosActivos]="filtrosEnt.filtros().size"
                (excel)="exportarEntidades(vistaEnt, 'excel')"
                (csv)="exportarEntidades(vistaEnt, 'csv')"
                (recargar)="cargarEntidades()"
                (quitarFiltros)="filtrosEnt.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="nombre" headerText="Entidad" width="220">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtrosEnt" />
                </ng-template>
              </e-column>
              <e-column field="nit" headerText="NIT" width="130">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="nit" tipo="texto" [filtros]="filtrosEnt" />
                </ng-template>
              </e-column>
              <e-column field="tipo_label" headerText="Tipo" width="170">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="tipo_label" tipo="texto" [filtros]="filtrosEnt" />
                </ng-template>
              </e-column>
              <e-column
                field="causado"
                headerText="Causado"
                width="150"
                textAlign="Right"
                format="N0"
              >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="causado" tipo="numero" [filtros]="filtrosEnt" />
                </ng-template>
              </e-column>
              <e-column
                field="pagado"
                headerText="Pagado"
                width="150"
                textAlign="Right"
                format="N0"
              >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="pagado" tipo="numero" [filtros]="filtrosEnt" />
                </ng-template>
              </e-column>
              <e-column
                field="pendiente"
                headerText="Pendiente"
                width="150"
                textAlign="Right"
                format="N0"
              >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="pendiente" tipo="numero" [filtros]="filtrosEnt" />
                </ng-template>
              </e-column>
              <e-column
                field="meses_pendientes"
                headerText="Meses pendientes"
                width="150"
                textAlign="Right"
              >
                <ng-template #filterTemplate>
                  <erp-filtro-columna
                    campo="meses_pendientes"
                    tipo="numero"
                    [filtros]="filtrosEnt"
                  />
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }
      @case ('auditoria') {
        <p class="ayuda">
          Diferencia más grande por mes entre lo guardado y lo que dan sus nóminas, y entre lo que
          dan las nóminas y lo contabilizado (las nóminas sin validar no tienen asiento). Con el
          botón de cada mes se recalcula.
        </p>
        <div class="contenedor-grilla">
          <ejs-grid
            erpVistaGrilla="nomina-provisiones-auditoria"
            #vistaAud="vistaGrilla"
            [dataSource]="auditoriaFiltrada()"
            locale="es"
            height="100%"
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
            [urlFila]="sinVentana"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaAud"
                [filtrosActivos]="filtrosAud.filtros().size"
                (excel)="exportarAuditoria(vistaAud, 'excel')"
                (csv)="exportarAuditoria(vistaAud, 'csv')"
                (recargar)="cargarAuditoria()"
                (quitarFiltros)="filtrosAud.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="ref" headerText="Provisión" width="140">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosAud" />
                </ng-template>
              </e-column>
              <e-column field="liquidaciones" headerText="Liquidaciones" width="240">
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="liquidaciones" tipo="texto" [filtros]="filtrosAud" />
                </ng-template>
              </e-column>
              <e-column field="alerta" headerText="Estado" width="200">
                <ng-template #template let-f>
                  <span class="estado" [class.alerta]="f.conAlerta" [class.activo]="!f.conAlerta">{{
                    f.alerta
                  }}</span>
                </ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="alerta" tipo="texto" [filtros]="filtrosAud" />
                </ng-template>
              </e-column>
              <e-column
                field="difGuardado"
                headerText="Guardado − nóminas"
                width="170"
                textAlign="Right"
                format="N0"
              >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="difGuardado" tipo="numero" [filtros]="filtrosAud" />
                </ng-template>
              </e-column>
              <e-column
                field="difContable"
                headerText="Nóminas − contabilizado"
                width="190"
                textAlign="Right"
                format="N0"
              >
                <ng-template #filterTemplate>
                  <erp-filtro-columna campo="difContable" tipo="numero" [filtros]="filtrosAud" />
                </ng-template>
              </e-column>
              <e-column headerText="" width="70" [allowFiltering]="false" [allowSorting]="false">
                <ng-template #template let-f>
                  <button
                    mat-icon-button
                    type="button"
                    aria-label="Recalcular el mes"
                    [disabled]="ocupado()"
                    (click)="$event.stopPropagation(); recalcularMes(f)"
                  >
                    <mat-icon>sync</mat-icon>
                  </button>
                </ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }
    }

    @if (abierta(); as f) {
      <erp-panel-lateral
        [titulo]="f.lpe_ref"
        [subtitulo]="'Provisiones del empleador · ' + f.mes"
        (cerrar)="abierta.set(null)"
      >
        @for (x of [f]; track x.lpe_rowid) {
          <erp-detalle-provision
            [anio]="x.anio"
            [mes]="x.numMes"
            [idProvision]="x.lpe_rowid"
            (recalculada)="recargar()"
          />
        }
      </erp-panel-lateral>
    }
    @if (pilaAbierta()) {
      <erp-panel-lateral
        titulo="Planilla PILA"
        subtitulo="Archivo plano para el operador (planilla tipo E)"
        (cerrar)="pilaAbierta.set(false)"
      >
        <erp-planilla-pila [anioInicial]="mes() > 0 ? anio() : 0" [mesInicial]="mes()" />
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: 0 1rem;
    }
    mat-button-toggle-group {
      margin: 0.25rem 0 1.25rem;
    }
    .corto {
      width: 9rem;
    }
    .accion {
      margin: 0.5rem 0 1.25rem;
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      flex: 1;
      justify-content: flex-end;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      min-width: 6rem;
      padding: 0.4rem 0.75rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .tarjeta.ancha {
      min-width: 10rem;
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
    }
    .ayuda {
      margin: 0 0 0.5rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class ProvisionesNomina implements OnInit {
  private readonly api = inject(NominaProvisionesApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly meses = MESES;
  protected readonly conceptos = CONCEPTOS;
  private readonly hoy = new Date();
  protected readonly anios = Array.from({ length: 8 }, (_, i) => this.hoy.getFullYear() + 1 - i);
  protected readonly anio = signal(this.hoy.getFullYear());
  protected readonly mes = signal(0);
  protected readonly vistaActiva = signal<'meses' | 'entidades' | 'auditoria'>('meses');
  protected readonly estadisticas = signal<EstadisticasProvisiones | null>(null);
  protected readonly abierta = signal<Fila | null>(null);
  protected readonly pilaAbierta = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly puedeAuditar = computed(() => this.sesion.tiene('nomina.provisiones.auditar'));
  protected readonly sinVentana = (): string | null => null;
  protected readonly pesos = (t: string | number) =>
    '$ ' + Number(t).toLocaleString('es-CO', { maximumFractionDigits: 0 });

  protected readonly c = new CargadorGrilla<ProvisionMes, Fila>(
    (q) => this.api.provisiones(this.anio(), this.mes(), q),
    aFila,
    ORDENABLES_PROVISIONES,
  );

  private readonly entidades = signal<EntidadPorPagar[]>([]);
  protected readonly filtrosEnt = new FiltrosGrilla();
  protected readonly entidadesFiltradas = computed<FilaEntidad[]>(() =>
    this.entidades()
      .map((e) => ({
        nombre: e.nombre,
        nit: e.nit ?? '',
        tipo_label: e.tipo_label,
        causado: n(e.causado),
        pagado: n(e.pagado),
        pendiente: n(e.pendiente),
        meses_pendientes: e.meses_pendientes ?? 0,
      }))
      .filter((f) => this.filtrosEnt.cumple(f as unknown as Record<string, unknown>)),
  );

  private readonly auditoria = signal<AuditoriaProvisionMes[]>([]);
  protected readonly filtrosAud = new FiltrosGrilla();
  protected readonly auditoriaFiltrada = computed<FilaAuditoria[]>(() =>
    this.auditoria()
      .map((m) => ({
        ref: m.ref,
        anio: m.year,
        mes: m.month,
        liquidaciones: m.liquidaciones.map((l) => l.ref).join(', '),
        alerta: m.alerta_guardado
          ? 'Difiere de sus nóminas'
          : m.alerta_contable
            ? 'Sin contabilizar o difiere del libro'
            : 'Correcta',
        difGuardado: maxAbs(m, 'dif_guardado'),
        difContable: maxAbs(m, 'dif_contable'),
        conAlerta: m.alerta_guardado || m.alerta_contable,
      }))
      .filter((f) => this.filtrosAud.cumple(f as unknown as Record<string, unknown>)),
  );

  constructor() {
    inject(Syncfusion).preparar();
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      this.anio();
      this.mes();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => {
        if (this.vistaActiva() === 'meses') this.c.volverAPrimeraPagina(this.grilla());
      });
    });
    effect(() => {
      const anio = this.anio();
      const v = this.vistaActiva();
      untracked(() => {
        if (v === 'meses') {
          if (anio === 0) this.anio.set(this.hoy.getFullYear());
          else void this.cargarEstadisticas(anio);
        } else if (v === 'entidades') void this.cargarEntidades();
        else void this.cargarAuditoria();
      });
    });
  }

  ngOnInit(): void {
    void this.c.cargar({
      skip: 0,
      take: 50,
      sorted: [{ name: 'lpe_ref', direction: 'descending' }],
    });
  }

  private async cargarEstadisticas(anio: number): Promise<void> {
    try {
      this.estadisticas.set(await this.api.estadisticasProvisiones(anio));
    } catch {
      this.estadisticas.set(null);
    }
  }

  protected async cargarEntidades(): Promise<void> {
    this.error.set(null);
    try {
      this.entidades.set((await this.api.consolidadoEntidades(this.anio())).entidades);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async cargarAuditoria(): Promise<void> {
    this.error.set(null);
    try {
      this.auditoria.set(await this.api.auditoriaProvisiones());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected recargar(): void {
    void this.c.cargar();
    void this.cargarEstadisticas(this.anio());
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.abierta.set(f);
  }

  private async ejecutarRecalculo(cuerpo: { year: number; month: number } | { todos: 1 }) {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.recalcularProvisionesMes(cuerpo);
      const fallas = r.resultados.filter((x) => !x.status).map((x) => `${x.ref}: ${x.msg}`);
      this.snack.open(fallas.length ? fallas.join(' · ') : r.msg, 'Cerrar', { duration: 6000 });
      await this.cargarAuditoria();
      void this.c.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected recalcularMes(f: FilaAuditoria): Promise<void> {
    return this.ejecutarRecalculo({ year: f.anio, month: f.mes });
  }

  protected recalcularTodos(): Promise<void> {
    return this.ejecutarRecalculo({ todos: 1 });
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'nomina-provisiones', (p) => {
      const { anio: _a, numMes: _m, validada: _v, ...f } = aFila(p);
      return f;
    });
  }

  protected exportarEntidades(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(formato, this.entidadesFiltradas(), 'nomina-provisiones-entidades');
  }

  protected exportarAuditoria(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.auditoriaFiltrada().map(({ conAlerta: _a, ...f }) => f),
      'nomina-provisiones-auditoria',
    );
  }
}
