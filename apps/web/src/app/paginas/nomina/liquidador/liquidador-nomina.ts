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
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { type FilaLiquidador, type LiquidacionAbierta, type ManualEmpleado, NominaLiquidadorApi, type PantallaLiquidador, type ResultadoCalculo } from './liquidador-api';
import { NominaProvisionesApi } from '../provisiones/provisiones-api';
import { NovedadesLiquidador } from './novedades-liquidador';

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

/** Columnas de dinero de la grilla (campos de la fila de nomina2.js). */
const DINERO = [
  'salary',
  'salarioDevengado',
  'totalExtras',
  'auxTransporte',
  'bonosRecurrentes',
  'totalDevengado',
  'salud',
  'pension',
  'fondoSolidaridad',
  'retencion',
  'deduccionesRecurrentes',
  'totalDeducciones',
  'pagoNeto',
] as const;

type Fila = Record<(typeof DINERO)[number], number> & {
  rowid: number;
  nombre: string;
  cedula: string;
  diasTrabajados: number;
  novedades: string;
  original: FilaLiquidador;
};

const numero = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const pesos = (n: number) => '$ ' + n.toLocaleString('es-CO', { maximumFractionDigits: 0 });
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Liquidador de nómina en la web (reemplaza el liquidador v2 de liquidador_list.php / nomina2.js):
 * el cálculo lo hace el servidor (POST /liquidacion/calcular) y aquí se elige el período, se digitan
 * las novedades de cada empleado (panel) y se guarda activa (POST /nominas, y después la provisión del
 * mes, como Dolibarr). Abierta desde el detalle de una liquidación, la edita (o solo la muestra si
 * está validada). Validar y contabilizar siguen en el ERP actual.
 *
 * Atajos: A año, M mes, Q quincena o semana, O centro de costo, D fecha de pago, U recalcular,
 * K guardar la nómina, X volver al listado (y los de la grilla).
 */
@Component({
  selector: 'erp-liquidador-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    NovedadesLiquidador,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <button mat-button type="button" erpAtajo="X" (click)="volver.emit(false)">
        <mat-icon>arrow_back</mat-icon> Volver al listado
      </button>
      <h2>
        @if (abierta_(); as a) {
          {{ a.soloLectura ? 'Viendo' : 'Editando' }}: {{ a.ref }}
        } @else {
          Nueva liquidación
        }
      </h2>
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (pantalla(); as p) {
      @for (a of p.advertenciasHorasExtra; track a) {
        <p class="aviso"><mat-icon>warning</mat-icon> {{ a }}</p>
      }
      <div class="periodo">
        <mat-form-field class="corto">
          <mat-label>Año</mat-label>
          <mat-select erpAtajo="A" [(ngModel)]="anio" [disabled]="!!abierta_()" (selectionChange)="cambioPeriodo()">
            @for (a of anios(); track a) {
              <mat-option [value]="a">{{ a }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field class="corto">
          <mat-label>Mes</mat-label>
          <mat-select erpAtajo="M" [(ngModel)]="mes" [disabled]="!!abierta_()" (selectionChange)="cambioPeriodo()">
            @for (m of meses; track $index) {
              <mat-option [value]="$index + 1">{{ m }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (p.payTerm !== 3) {
          <mat-form-field class="corto">
            <mat-label>{{ p.payTerm === 2 ? 'Quincena' : 'Semana' }}</mat-label>
            <mat-select erpAtajo="Q" [(ngModel)]="periodo" [disabled]="!!abierta_()" (selectionChange)="cambioPeriodo()">
              @for (n of periodos(); track n) {
                <mat-option [value]="n">{{ n }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        @if (p.usaCentroCosto) {
          <mat-form-field>
            <mat-label>Centro de costo</mat-label>
            <mat-select erpAtajo="O" [(ngModel)]="centroCosto" [disabled]="!!abierta_()" (selectionChange)="cambioPeriodo()">
              <mat-option [value]="0">Todos</mat-option>
              @for (c of p.centrosCostos; track c.rowid) {
                <mat-option [value]="c.rowid">{{ c.titulo }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <mat-form-field class="corto">
          <mat-label>Fecha de pago</mat-label>
          <input
            matInput
            type="date"
            erpAtajo="D"
            name="pago"
            [disabled]="soloLectura()"
            [(ngModel)]="fechaPago"
          />
        </mat-form-field>
        <button mat-stroked-button type="button" erpAtajo="U" (click)="calcular()">
          <mat-icon>calculate</mat-icon> Recalcular
        </button>
        @if (resultado(); as r) {
          <span class="rango">{{ r.inicioPeriodo }} — {{ r.finPeriodo }}</span>
        }
      </div>
      <div class="totales">
        <div><span>Empleados</span><strong>{{ filas().length }}</strong></div>
        <div><span>Total devengado</span><strong>{{ total('totalDevengado') }}</strong></div>
        <div><span>Deducciones</span><strong>{{ total('totalDeducciones') }}</strong></div>
        <div class="neto"><span>Neto a pagar</span><strong>{{ total('pagoNeto') }}</strong></div>
        @if (excluidos().length) {
          <div class="excluidos">
            <span>Excluidos: {{ excluidos().join(', ') }}</span>
            <button mat-button type="button" (click)="incluirTodos()">Incluir todos</button>
          </div>
        }
      </div>
    }
    <div class="contenedor-grilla" [class.cargando]="ocupado()">
      <ejs-grid
        erpVistaGrilla="nomina-liquidador"
        #vista="vistaGrilla"
        [dataSource]="filasFiltradas()"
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
        [urlFila]="urlFila"
        (clicFila)="abrir($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [ocupado]="ocupado()"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="calcular()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <ng-template #emptyRecordTemplate>
          <span class="vacio">{{
            ocupado() ? 'Calculando…' : 'No hay empleados para liquidar en este período.'
          }}</span>
        </ng-template>
        <e-columns>
          <e-column field="nombre" headerText="Empleado" width="210">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="cedula" headerText="Cédula" width="120" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="novedades" headerText="Novedades" width="140">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="novedades" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="diasTrabajados" headerText="Días" width="80" textAlign="Right" type="number">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="diasTrabajados" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          @for (c of columnas; track c.campo) {
            <e-column
              [field]="c.campo"
              [headerText]="c.titulo"
              [width]="c.ancho"
              textAlign="Right"
              format="N0"
              type="number"
              [visible]="c.visible"
            >
              <ng-template #filterTemplate>
                <erp-filtro-columna [campo]="c.campo" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
          }
        </e-columns>
      </ejs-grid>
    </div>
    <div class="acciones">
      <span class="ayuda"
        >Clic o Enter en un empleado para sus novedades. Validar sigue en el ERP actual.</span
      >
      @if (!soloLectura()) {
      <button mat-flat-button type="button" erpAtajo="K" [disabled]="!puedeGuardar()" (click)="guardar()">
        <mat-icon>save</mat-icon> Guardar nómina
      </button>
      }
    </div>
    @if (abierta(); as f) {
      <erp-panel-lateral
        [titulo]="f.nombre"
        subtitulo="Novedades del período"
        [urlVentana]="'/v/usuarios/' + f.rowid"
        (cerrar)="abierta.set(null)"
      >
        @for (x of [f]; track x.rowid) {
          <erp-novedades-liquidador [f]="x" [manual]="manuales()[x.rowid]" (aplicar)="aplicar(x, $event)" />
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      min-height: 36rem;
    }
    .barra {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    .barra h2 {
      margin: 0;
      font-size: 1.15rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .error {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .aviso {
      color: #9a5b00;
      font-size: 0.85rem;
    }
    .periodo {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
    }
    .corto {
      width: 10rem;
    }
    .periodo button {
      margin-bottom: 1.25rem;
    }
    .rango {
      margin-bottom: 1.25rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .totales {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .totales > div {
      display: flex;
      flex-direction: column;
      min-width: 9rem;
      padding: 0.4rem 0.75rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .totales span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .totales strong {
      text-align: right;
      font-size: 1.05rem;
    }
    .totales .neto strong {
      color: var(--mat-sys-primary);
    }
    .totales .excluidos {
      flex-direction: row;
      align-items: center;
      gap: 0.5rem;
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 22rem;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .contenedor-grilla ::ng-deep .e-row {
      cursor: pointer;
    }
    .vacio,
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 0.75rem;
    }
    .acciones .ayuda {
      margin-right: auto;
      font-size: 0.85rem;
    }
  `,
})
export class LiquidadorNomina implements OnInit {
  private readonly api = inject(NominaLiquidadorApi);
  private readonly apiProvisiones = inject(NominaProvisionesApi);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  /** Se volvió al listado; `true` si se guardó una nómina. */
  readonly volver = output<boolean>();
  /** Liquidación guardada que se abre para editar (o ver, si está validada). */
  readonly idLiquidacion = input<number | null>(null);
  protected readonly abierta_ = signal<LiquidacionAbierta | null>(null);
  protected readonly soloLectura = computed(() => this.abierta_()?.soloLectura === true);

  protected readonly meses = MESES;
  protected readonly pantalla = signal<PantallaLiquidador | null>(null);
  protected readonly resultado = signal<ResultadoCalculo | null>(null);
  protected readonly manuales = signal<Record<number, ManualEmpleado>>({});
  protected readonly abierta = signal<FilaLiquidador | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly filtros = new FiltrosGrilla();
  private nombres = new Map<number, string>();

  protected anio = new Date().getFullYear();
  protected mes = new Date().getMonth() + 1;
  protected periodo = new Date().getDate() <= 15 ? 1 : 2;
  protected centroCosto = 0;
  protected fechaPago = '';

  protected readonly anios = computed(() => {
    const a = this.pantalla()?.currentYear ?? new Date().getFullYear();
    return [a + 1, a, a - 1, a - 2];
  });
  protected readonly periodos = computed(() =>
    this.pantalla()?.payTerm === 1 ? [1, 2, 3, 4] : [1, 2],
  );
  protected readonly columnas = [
    { campo: 'salary', titulo: 'Salario', ancho: 130, visible: true },
    { campo: 'salarioDevengado', titulo: 'Sueldo', ancho: 130, visible: true },
    { campo: 'totalExtras', titulo: 'Extras', ancho: 110, visible: true },
    { campo: 'auxTransporte', titulo: 'Aux. transporte', ancho: 130, visible: true },
    { campo: 'bonosRecurrentes', titulo: 'Bonos', ancho: 110, visible: false },
    { campo: 'totalDevengado', titulo: 'Total devengado', ancho: 140, visible: true },
    { campo: 'salud', titulo: 'Salud', ancho: 110, visible: true },
    { campo: 'pension', titulo: 'Pensión', ancho: 110, visible: true },
    { campo: 'fondoSolidaridad', titulo: 'F. solidaridad', ancho: 120, visible: false },
    { campo: 'retencion', titulo: 'Retención', ancho: 110, visible: false },
    { campo: 'deduccionesRecurrentes', titulo: 'Deducciones rec.', ancho: 130, visible: false },
    { campo: 'totalDeducciones', titulo: 'Total deducciones', ancho: 140, visible: true },
    { campo: 'pagoNeto', titulo: 'Neto', ancho: 140, visible: true },
  ];

  protected readonly filas = computed<Fila[]>(() =>
    (this.resultado()?.filas ?? []).map((f) => {
      const m = this.manuales()[f.rowid];
      const marcas: string[] = [];
      if (f.fila['hasNovedades']) marcas.push('Novedades');
      if (m && (Object.keys(m.horas ?? {}).length || Object.keys(m.valores ?? {}).length))
        marcas.push('Digitado');
      if (m?.ajusteDias) marcas.push('Días');
      if (f.retencion) marcas.push('Retención');
      const fila = {
        rowid: f.rowid,
        nombre: f.nombre,
        cedula: String(f.fila['cedula'] ?? ''),
        diasTrabajados: numero(f.fila['diasTrabajados']),
        novedades: marcas.join(', '),
        original: f,
      } as Fila;
      for (const c of DINERO) fila[c] = numero(f.fila[c]);
      return fila;
    }),
  );
  protected readonly filasFiltradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly excluidos = computed(() =>
    Object.entries(this.manuales())
      .filter(([, m]) => m.excluido)
      .map(([id]) => this.nombres.get(Number(id)) ?? `#${id}`),
  );
  protected readonly puedeGuardar = computed(
    () => !this.ocupado() && !this.soloLectura() && (this.resultado()?.filas.length ?? 0) > 0,
  );
  protected readonly urlFila = (f: Fila): string | null => '/v/usuarios/' + f.rowid;

  constructor() {
    inject(Syncfusion).preparar();
  }

  async ngOnInit(): Promise<void> {
    this.ocupado.set(true);
    try {
      const p = await this.api.pantallaLiquidador();
      this.pantalla.set(p);
      for (const e of p.aData) this.nombres.set(e.rowid, e.nombre ?? `#${e.rowid}`);
      this.anio = p.currentYear;
      if (p.payTerm === 3) this.periodo = 1;
      const id = this.idLiquidacion();
      if (id) {
        const a = await this.api.abrirLiquidacion(id);
        this.abierta_.set(a);
        this.anio = a.anio;
        this.mes = a.mes;
        this.periodo = a.periodo;
        this.centroCosto = a.centroCosto;
        this.fechaPago = a.fechaPago;
        this.manuales.set(
          Object.fromEntries(Object.entries(a.empleados).map(([k, v]) => [Number(k), v])),
        );
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
      this.ocupado.set(false);
      return;
    }
    await this.calcular();
  }

  protected total(campo: (typeof DINERO)[number]): string {
    return pesos(this.filas().reduce((a, f) => a + f[campo], 0));
  }

  protected cambioPeriodo(): void {
    this.fechaPago = '';
    void this.calcular();
  }

  /** Fecha de pago por defecto: el cierre del período, hacia atrás si cae en domingo (o sábado L-V). */
  private fechaPagoPorDefecto(fin: string): string {
    const d = new Date(Number(fin.slice(0, 4)), Number(fin.slice(5, 7)) - 1, Number(fin.slice(8, 10)));
    const lv = this.pantalla()?.semanaHabil === 2;
    while (d.getDay() === 0 || (lv && d.getDay() === 6)) d.setDate(d.getDate() - 1);
    return iso(d);
  }

  protected async calcular(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.calcularNomina({
        anio: this.anio,
        mes: this.mes,
        periodo: this.periodo,
        centroCosto: this.centroCosto,
        idLiquidacion: this.abierta_()?.id ?? 0,
        empleados: this.manuales(),
      });
      for (const f of r.filas) this.nombres.set(f.rowid, f.nombre);
      this.resultado.set(r);
      if (!this.fechaPago) this.fechaPago = this.fechaPagoPorDefecto(r.fin);
      const abierta = this.abierta();
      if (abierta) this.abierta.set(r.filas.find((f) => f.rowid === abierta.rowid) ?? null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (f) this.abierta.set(f.original);
  }

  protected async aplicar(f: FilaLiquidador, m: ManualEmpleado): Promise<void> {
    this.manuales.update((t) => ({ ...t, [f.rowid]: m }));
    if (m.excluido) this.abierta.set(null);
    await this.calcular();
  }

  protected async incluirTodos(): Promise<void> {
    this.manuales.update((t) =>
      Object.fromEntries(Object.entries(t).map(([id, m]) => [id, { ...m, excluido: undefined }])),
    );
    await this.calcular();
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    const r = this.resultado();
    void vista.exportar(
      formato,
      this.filasFiltradas().map(({ original: _o, ...f }) => f),
      `nomina-${r?.inicio ?? ''}-${r?.fin ?? ''}`,
    );
  }

  protected async guardar(): Promise<void> {
    const r = this.resultado();
    if (!r || !this.fechaPago) {
      this.error.set('Elija la fecha de pago.');
      return;
    }
    const si = await confirmar(this.dialogo, {
      titulo: 'Guardar nómina',
      mensaje: `¿Guardar la nómina del ${r.inicioPeriodo} al ${r.finPeriodo} con ${r.filas.length} empleados y un neto de ${this.total('pagoNeto')}? Se paga el ${this.fechaPago}.`,
      aceptar: 'Guardar',
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const g = await this.api.guardarNomina({
        starttimepayroll: r.inicioPeriodo,
        endtimepay: r.finPeriodo,
        paytime: this.fechaPago,
        centroCosto: this.centroCosto,
        // Siempre activa, como el liquidador de Dolibarr: se puede editar hasta validarla.
        status: 1,
        idLiquidacion: this.abierta_()?.id ?? 0,
        aPayroll: r.filas.map((f) => f.fila),
      });
      let mensaje = g.message;
      // Después de guardar, la provisión del mes (supplies), como Dolibarr.
      try {
        const p = await this.apiProvisiones.recalcularProvisiones(r.inicioPeriodo);
        if (p.status !== 200) mensaje += ` Provisión: ${p.message}`;
      } catch (e) {
        mensaje += ` La provisión del mes no se recalculó: ${mensajeDeError(e)}`;
      }
      this.aviso.open(mensaje, 'Cerrar', { duration: 8000 });
      this.volver.emit(true);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
