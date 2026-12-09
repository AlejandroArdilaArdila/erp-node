import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type FichaRegistroActivo,
  type RegistroActivo,
  type RegistroActivoFila,
  RegistrosActivosApi,
  type TipoRegistro,
} from './activos-fijos-api';
import { pesosLibro } from './contabilidad-api';

type Control = 'texto' | 'area' | 'fecha' | 'anio' | 'pesos';
interface Campo {
  campo: keyof RegistroActivo;
  etiqueta: string;
  control: Control;
  requerido?: boolean;
  max?: number;
  ayuda?: string;
}
interface Columna {
  campo: string;
  etiqueta: string;
  ancho: number;
  tipo: 'texto' | 'numero' | 'pesos' | 'lista';
  visible?: boolean;
  opciones?: OpcionFiltro[];
}

const lista = (...v: string[]): OpcionFiltro[] => v.map((t) => ({ valor: t, texto: t }));
const ESTADOS = lista('Activo', 'Inactivo');

/** Lo que cambia entre inmuebles, vehículos y pólizas. */
const DEF: Record<
  TipoRegistro,
  {
    singular: string;
    nuevo: string;
    permiso: string;
    campos: Campo[];
    columnas: Columna[];
  }
> = {
  inmuebles: {
    singular: 'Inmueble',
    nuevo: 'Nuevo inmueble',
    permiso: 'activosfijosinmuebles',
    campos: [
      { campo: 'ref', etiqueta: 'Referencia', control: 'texto', requerido: true, max: 125, ayuda: 'Por ejemplo, la matrícula inmobiliaria' },
      { campo: 'notaria', etiqueta: 'Notaría', control: 'texto', max: 255 },
      { campo: 'direccion', etiqueta: 'Dirección', control: 'texto', max: 255 },
      { campo: 'descripcion', etiqueta: 'Descripción', control: 'area' },
    ],
    columnas: [
      { campo: 'ref', etiqueta: 'Referencia', ancho: 170, tipo: 'texto' },
      { campo: 'notaria', etiqueta: 'Notaría', ancho: 200, tipo: 'texto' },
      { campo: 'direccion', etiqueta: 'Dirección', ancho: 240, tipo: 'texto' },
      { campo: 'descripcion', etiqueta: 'Descripción', ancho: 260, tipo: 'texto' },
    ],
  },
  vehiculos: {
    singular: 'Vehículo',
    nuevo: 'Nuevo vehículo',
    permiso: 'activosfijosvehiculos',
    campos: [
      { campo: 'ref', etiqueta: 'Placa', control: 'texto', requerido: true, max: 60 },
      { campo: 'marca', etiqueta: 'Marca', control: 'texto', max: 255 },
      { campo: 'modelo', etiqueta: 'Modelo (año)', control: 'anio' },
      { campo: 'cilindraje', etiqueta: 'Cilindraje', control: 'texto', max: 50 },
      { campo: 'color', etiqueta: 'Color', control: 'texto', max: 50 },
      { campo: 'numeroMatricula', etiqueta: 'Número de matrícula', control: 'texto', max: 80 },
      { campo: 'fechaMatricula', etiqueta: 'Fecha de matrícula', control: 'fecha' },
      { campo: 'fechaLicencia', etiqueta: 'Fecha de la licencia de tránsito', control: 'fecha' },
    ],
    columnas: [
      { campo: 'ref', etiqueta: 'Placa', ancho: 120, tipo: 'texto' },
      { campo: 'marca', etiqueta: 'Marca', ancho: 160, tipo: 'texto' },
      { campo: 'modelo', etiqueta: 'Modelo', ancho: 100, tipo: 'numero' },
      { campo: 'cilindraje', etiqueta: 'Cilindraje', ancho: 110, tipo: 'texto' },
      { campo: 'color', etiqueta: 'Color', ancho: 120, tipo: 'texto' },
      { campo: 'numeroMatricula', etiqueta: 'Matrícula', ancho: 140, tipo: 'texto' },
      { campo: 'fechaMatricula', etiqueta: 'Fecha matrícula', ancho: 130, tipo: 'texto' },
      { campo: 'fechaLicencia', etiqueta: 'Licencia de tránsito', ancho: 150, tipo: 'texto' },
    ],
  },
  polizas: {
    singular: 'Póliza',
    nuevo: 'Nueva póliza',
    permiso: 'polizas',
    campos: [
      { campo: 'ref', etiqueta: 'Referencia', control: 'texto', requerido: true, max: 128 },
      { campo: 'aseguradora', etiqueta: 'Aseguradora', control: 'texto', max: 255 },
      { campo: 'montoAsegurado', etiqueta: 'Monto asegurado', control: 'pesos', requerido: true },
      { campo: 'fechaInicial', etiqueta: 'Inicio de la vigencia', control: 'fecha', requerido: true },
      { campo: 'fechaFinal', etiqueta: 'Fin de la vigencia', control: 'fecha', requerido: true },
      { campo: 'descripcion', etiqueta: 'Descripción', control: 'area' },
    ],
    columnas: [
      { campo: 'ref', etiqueta: 'Referencia', ancho: 150, tipo: 'texto' },
      { campo: 'aseguradora', etiqueta: 'Aseguradora', ancho: 200, tipo: 'texto' },
      { campo: 'montoAsegurado', etiqueta: 'Monto asegurado', ancho: 170, tipo: 'pesos' },
      { campo: 'fechaInicial', etiqueta: 'Desde', ancho: 120, tipo: 'texto' },
      { campo: 'fechaFinal', etiqueta: 'Hasta', ancho: 120, tipo: 'texto' },
      {
        campo: 'vigencia',
        etiqueta: 'Vigencia',
        ancho: 120,
        tipo: 'lista',
        opciones: lista('Vigente', 'Vencida', 'Por iniciar'),
      },
      { campo: 'descripcion', etiqueta: 'Descripción', ancho: 240, tipo: 'texto', visible: false },
    ],
  },
};

/** Columnas comunes al final. */
const COMUNES: Columna[] = [
  { campo: 'activos', etiqueta: 'Activos fijos', ancho: 120, tipo: 'numero' },
  { campo: 'fechaCreacion', etiqueta: 'Creado', ancho: 120, tipo: 'texto', visible: false },
  { campo: 'creador', etiqueta: 'Creado por', ancho: 160, tipo: 'texto', visible: false },
  { campo: 'modificador', etiqueta: 'Modificado por', ancho: 160, tipo: 'texto', visible: false },
  { campo: 'estadoTexto', etiqueta: 'Estado', ancho: 110, tipo: 'lista', opciones: ESTADOS },
];

interface Formulario {
  id: number | null;
  activo: boolean;
  /** Valor de cada campo como texto. */
  v: Record<string, string>;
}
type Fila = Omit<RegistroActivoFila, 'montoAsegurado'> & { montoAsegurado: number | null };

/**
 * Inmuebles, vehículos y pólizas de los activos fijos (reemplaza listInmuebles.js, listVehiculos.js
 * y listPolizas.js de integros): grilla y, con clic o Enter, el panel para editar con los activos
 * fijos que lo tienen asociado. Cada uno con sus permisos de integros (activosfijosinmuebles,
 * activosfijosvehiculos y polizas; read para ver, write para crear y editar).
 *
 * Teclas: N nuevo; en el panel G o Ctrl+S guardar, Esc cerrar; en la grilla, las de toda grilla
 * (F filtrar, C columnas, T vista, R recargar, E/L exportar).
 */
@Component({
  selector: 'erp-registros-activos',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <span class="ayuda">Clic o Enter en una fila para ver y editar; se asocian al activo desde su ficha.</span>
      <span class="espacio"></span>
      @if (puedeEscribir()) {
        <button mat-flat-button erpAtajo="N" type="button" (click)="nuevo()">
          <mat-icon>add</mat-icon> {{ def().nuevo }}
        </button>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla">
      <ejs-grid
        [erpVistaGrilla]="'activos-' + tipo()"
        #vista="vistaGrilla"
        [attr.aria-label]="def().singular + ' (Enter abre la ficha)'"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 500] }"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
        [urlFila]="sinVentana"
        (clicFila)="abrir($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtros.filtros().size"
            [exportable]="true"
            [ocupado]="ocupado()"
            (excel)="vista.exportar('excel', filas(), tipo())"
            (csv)="vista.exportar('csv', filas(), tipo())"
            (recargar)="cargar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
          @for (c of columnas(); track c.campo) {
            @if (c.tipo === 'pesos') {
              <e-column [field]="c.campo" [headerText]="c.etiqueta" [width]="c.ancho" textAlign="Right" type="number">
                <ng-template #template let-f>{{ pesos(f[c.campo]) }}</ng-template>
                <ng-template #filterTemplate>
                  <erp-filtro-columna [campo]="c.campo" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
            } @else if (c.tipo === 'numero') {
              <e-column [field]="c.campo" [headerText]="c.etiqueta" [width]="c.ancho" textAlign="Right" type="number" [visible]="c.visible ?? true">
                <ng-template #filterTemplate>
                  <erp-filtro-columna [campo]="c.campo" tipo="numero" [filtros]="filtros" />
                </ng-template>
              </e-column>
            } @else if (c.tipo === 'lista') {
              <e-column [field]="c.campo" [headerText]="c.etiqueta" [width]="c.ancho" [visible]="c.visible ?? true">
                <ng-template #filterTemplate>
                  <erp-filtro-columna [campo]="c.campo" tipo="lista" [filtros]="filtros" [opciones]="c.opciones ?? []" />
                </ng-template>
              </e-column>
            } @else {
              <e-column [field]="c.campo" [headerText]="c.etiqueta" [width]="c.ancho" [visible]="c.visible ?? true">
                <ng-template #filterTemplate>
                  <erp-filtro-columna [campo]="c.campo" tipo="texto" [filtros]="filtros" />
                </ng-template>
              </e-column>
            }
          }
        </e-columns>
      </ejs-grid>
    </div>

    @if (f(); as f) {
      <erp-panel-lateral
        [titulo]="f.id === null ? def().nuevo : def().singular + ' ' + (f.v['ref'] ?? '')"
        subtitulo="Activos fijos"
        (cerrar)="cerrar()"
      >
        <form class="formulario" (ngSubmit)="guardar()" (keydown.control.s)="atajoGuardar($event)">
          @if (errorPanel(); as m) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</div>
          }
          @if (mensaje(); as m) {
            <div class="ok" role="status"><mat-icon>check_circle</mat-icon> {{ m }}</div>
          }
          <div class="campos">
            @for (c of def().campos; track c.campo; let primero = $first) {
              <mat-form-field [class.completo]="c.control === 'area'">
                <mat-label>{{ c.etiqueta }}</mat-label>
                @switch (c.control) {
                  @case ('area') {
                    <textarea matInput rows="3" [name]="c.campo" [(ngModel)]="f.v[c.campo]" [disabled]="!puedeEscribir()"></textarea>
                  }
                  @case ('fecha') {
                    <input matInput type="date" [name]="c.campo" [required]="!!c.requerido" [(ngModel)]="f.v[c.campo]" [disabled]="!puedeEscribir()" />
                  }
                  @case ('anio') {
                    <input matInput type="number" min="1900" max="2100" step="1" class="derecha" [name]="c.campo" [(ngModel)]="f.v[c.campo]" [disabled]="!puedeEscribir()" placeholder="2024" />
                  }
                  @case ('pesos') {
                    <input matInput erpMoneda [name]="c.campo" [required]="!!c.requerido" [(ngModel)]="f.v[c.campo]" [disabled]="!puedeEscribir()" />
                  }
                  @default {
                    <input
                      matInput
                      [name]="c.campo"
                      [required]="!!c.requerido"
                      [attr.maxlength]="c.max ?? null"
                      [attr.data-primero]="primero ? '' : null"
                      [(ngModel)]="f.v[c.campo]"
                      [disabled]="!puedeEscribir()"
                    />
                  }
                }
                @if (c.ayuda) {
                  <mat-hint>{{ c.ayuda }}</mat-hint>
                }
              </mat-form-field>
            }
          </div>
          <mat-checkbox name="activo" [(ngModel)]="f.activo" [disabled]="!puedeEscribir()">Activo</mat-checkbox>

          <div class="acciones">
            <span class="espacio"></span>
            <button mat-button type="button" (click)="cerrar()">Cerrar</button>
            @if (puedeEscribir()) {
              <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
                <mat-icon>save</mat-icon> Guardar
              </button>
            }
          </div>
          <p class="teclas">
            @if (puedeEscribir()) {
              G o Ctrl+S guardar ·
            }
            Esc cerrar
          </p>
        </form>

        @if (f.id !== null) {
          <h3>Activos fijos asociados</h3>
          @if (asociados().length === 0) {
            <p class="ayuda">Ningún activo fijo lo tiene asociado.</p>
          } @else {
            <ul class="asociados">
              @for (a of asociados(); track a.id) {
                <li>{{ a.ref }} · {{ a.label }}</li>
              }
            </ul>
          }
        }
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100vh - 17rem);
      min-height: 24rem;
    }
    .barra,
    .acciones {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
    }
    .ayuda,
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .espacio {
      flex: 1;
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
    }
    .error,
    .ok {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .ok {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .campos {
      display: grid;
      grid-template-columns: 1fr 1fr;
      column-gap: 0.75rem;
    }
    .completo {
      grid-column: 1 / -1;
    }
    .derecha {
      text-align: right;
    }
    h3 {
      margin: 1rem 0 0.25rem;
      font-size: 0.95rem;
    }
    .asociados {
      margin: 0;
      padding-left: 1.25rem;
    }
  `,
})
export class RegistrosActivos implements OnInit {
  readonly tipo = input.required<TipoRegistro>();

  private readonly api = inject(RegistrosActivosApi);
  private readonly sesion = inject(SesionService);

  protected readonly pesos = (v: number | null) => (v === null ? '' : pesosLibro(v));
  protected readonly filtros = new FiltrosGrilla();
  protected readonly sinVentana = (): string | null => null;
  protected readonly def = computed(() => DEF[this.tipo()]);
  protected readonly columnas = computed(() => [...this.def().columnas, ...COMUNES]);
  protected readonly puedeEscribir = computed(() =>
    this.sesion.tiene(`integros.${this.def().permiso}.write`),
  );

  private readonly registros = signal<RegistroActivoFila[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly mensaje = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly f = signal<Formulario | null>(null);
  protected readonly asociados = signal<FichaRegistroActivo['activos']>([]);

  protected readonly filas = computed<Fila[]>(() =>
    this.registros()
      .map((r) => ({
        ...r,
        montoAsegurado: r.montoAsegurado === null ? null : Number(r.montoAsegurado),
      }))
      .filter((r) => this.filtros.cumple(r as unknown as Record<string, unknown>)),
  );

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.registros.set(await this.api.lista(this.tipo()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private formulario(r: RegistroActivo | null): Formulario {
    const f: Formulario = { id: r?.id ?? null, activo: r ? r.estado === 1 : true, v: {} };
    for (const c of this.def().campos) {
      const v = r?.[c.campo];
      f.v[c.campo] = v === null || v === undefined ? '' : String(v);
    }
    return f;
  }

  private mostrar(ficha: FichaRegistroActivo): void {
    this.f.set(this.formulario(ficha.registro));
    this.asociados.set(ficha.activos);
  }

  protected nuevo(): void {
    if (!this.puedeEscribir()) return;
    this.errorPanel.set(null);
    this.mensaje.set(null);
    this.asociados.set([]);
    this.f.set(this.formulario(null));
  }

  protected async abrir(e: RecordClickEventArgs): Promise<void> {
    const r = e.rowData as Fila | undefined;
    if (!r) return;
    this.errorPanel.set(null);
    this.mensaje.set(null);
    this.ocupado.set(true);
    try {
      this.mostrar(await this.api.ficha(this.tipo(), r.id));
    } catch (err) {
      this.error.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected cerrar(): void {
    this.f.set(null);
  }

  protected atajoGuardar(ev: Event): void {
    ev.preventDefault();
    void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const f = this.f();
    if (!f || this.ocupado() || !this.puedeEscribir()) return;
    this.errorPanel.set(null);
    this.mensaje.set(null);
    const faltan = this.def()
      .campos.filter((c) => c.requerido && String(f.v[c.campo] ?? '').trim() === '')
      .map((c) => c.etiqueta.toLowerCase());
    if (faltan.length) {
      this.errorPanel.set(`Falta: ${faltan.join(', ')}.`);
      return;
    }
    const cuerpo: Record<string, unknown> = { activo: f.activo };
    for (const c of this.def().campos) {
      const v = String(f.v[c.campo] ?? '').trim();
      cuerpo[c.campo] = c.control === 'anio' ? (v === '' ? null : Number(v)) : v;
    }
    this.ocupado.set(true);
    try {
      const r = await this.api.guardar(this.tipo(), f.id, cuerpo);
      this.mostrar(r);
      this.mensaje.set(r.mensaje);
      this.registros.set(await this.api.lista(this.tipo()));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
