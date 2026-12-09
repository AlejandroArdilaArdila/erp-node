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
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { ImportacionPuc } from './importacion-puc';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type CatalogosPuc,
  CONCEPTOS_AUTORRETENCION,
  type CuentaPuc,
  type CuentaPucFila,
  IMPUESTOS_PUC,
  ORDENABLES_PUC,
  PucApi,
  type TerceroPuc,
} from './puc-api';

/** Formulario del panel (texto en los campos; id null = cuenta nueva). */
interface Formulario {
  id: number | null;
  codigo: string;
  nombre: string;
  idTipo: string;
  idGrupo: string;
  idClasificacion: string;
  base: string;
  porcentaje: string;
  impuesto: string;
  idTercero: string;
  conceptoAutorretencion: string;
  oculta: boolean;
  manejaTercero: boolean;
  inflacion: boolean;
  monedaExtranjera: boolean;
  activa: boolean;
}

const SI_NO = [
  { valor: '1', texto: 'Sí' },
  { valor: '0', texto: 'No' },
];
const NIVELES = [
  { valor: '1', texto: 'Clase (1)' },
  { valor: '2', texto: 'Grupo (2)' },
  { valor: '4', texto: 'Cuenta (4)' },
  { valor: '6', texto: 'Subcuenta (6)' },
  { valor: '8', texto: 'Auxiliar (8)' },
  { valor: '10', texto: 'Auxiliar (10)' },
];

function vacio(): Formulario {
  return {
    id: null,
    codigo: '',
    nombre: '',
    idTipo: '',
    idGrupo: '',
    idClasificacion: '',
    base: '0',
    porcentaje: '0',
    impuesto: '',
    idTercero: '',
    conceptoAutorretencion: '',
    oculta: false,
    manejaTercero: false,
    inflacion: false,
    monedaExtranjera: false,
    activa: true,
  };
}

const texto = (v: number | null) => (v === null ? '' : String(v));

/**
 * Plan de cuentas (reemplaza puc_conf.php): grilla del servidor con filtros por columna; clic o
 * Enter en una cuenta → panel para editarla, inactivarla o eliminarla (si no tiene usos). La cuenta
 * padre se deduce del código. Atajos: N nueva, X exportar el plan a Excel, M importar desde Excel
 * (panel con su asistente: ver ImportacionPuc); en el panel G o Ctrl+S guardar, I activar o
 * inactivar, E eliminar, Esc cerrar.
 */
@Component({
  selector: 'erp-plan-cuentas',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    ImportacionPuc,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="barra">
      <span class="ayuda">Clic o Enter en una cuenta para editarla.</span>
      <span class="espacio"></span>
      <a mat-stroked-button erpAtajo="X" erpAtajoEtiqueta="Exportar el PUC a Excel" [href]="api.urlExportacion" download>
        <mat-icon>download</mat-icon> Exportar a Excel
      </a>
      <button mat-stroked-button erpAtajo="M" (click)="importando.set(true)">
        <mat-icon>upload_file</mat-icon> Importar desde Excel
      </button>
      <button mat-flat-button erpAtajo="N" (click)="nueva()">
        <mat-icon>add</mat-icon> Nueva cuenta
      </button>
    </div>
    @if (c.error(); as e) {
      <div class="error" role="alert">{{ e }}</div>
    }
    <div
      class="contenedor-grilla"
      [class.cargando]="c.cargando()"
      (keydown.enter)="abrirSeleccionada()"
    >
      <ejs-grid
        #grilla
        erpVistaGrilla="plan-cuentas"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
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
        (recordClick)="clic($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [ocupado]="c.exportando()"
            (excel)="exportar('excel')"
            (csv)="exportar('csv')"
            (recargar)="c.cargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="codigo" headerText="Código" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="nombre" headerText="Nombre" width="280">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="padre" headerText="Cuenta padre" width="220">
            <ng-template #template let-fila>
              {{ fila.codigoPadre ? fila.codigoPadre + ' · ' + (fila.padre ?? '') : '' }}
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="padre" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="nivel" headerText="Nivel" width="120" [visible]="false">
            <ng-template #template let-fila>{{ fila.codigo.length }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nivel" tipo="lista" [filtros]="c.filtros" [opciones]="niveles" />
            </ng-template>
          </e-column>
          <e-column field="grupo" headerText="Grupo" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="grupo" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Tipo" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipo" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="porcentaje" headerText="Porcentaje" width="120" textAlign="Right">
            <ng-template #template let-fila>{{ porcentaje(fila.porcentaje) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="porcentaje" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="base" headerText="Base (UVT)" width="120" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="base" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="clasificacion" headerText="Clasificación" width="170">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="clasificacion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="manejaTercero" headerText="Tercero" width="110">
            <ng-template #template let-fila>{{ fila.manejaTercero ? 'Sí' : 'No' }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="manejaTercero" tipo="lista" [filtros]="c.filtros" [opciones]="siNo" />
            </ng-template>
          </e-column>
          <e-column field="oculta" headerText="Oculta" width="110" [visible]="false">
            <ng-template #template let-fila>{{ fila.oculta ? 'Sí' : 'No' }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="oculta" tipo="lista" [filtros]="c.filtros" [opciones]="siNo" />
            </ng-template>
          </e-column>
          <e-column field="activa" headerText="Activa" width="110">
            <ng-template #template let-fila>
              <span [class.inactiva]="!fila.activa">{{ fila.activa ? 'Sí' : 'No' }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="activa" tipo="lista" [filtros]="c.filtros" [opciones]="siNo" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (importando()) {
      <erp-panel-lateral
        titulo="Importar desde Excel"
        subtitulo="Plan de cuentas"
        (cerrar)="importando.set(false)"
      >
        <erp-importacion-puc (importado)="c.cargar()" />
      </erp-panel-lateral>
    }

    @if (f(); as f) {
      <erp-panel-lateral
        [titulo]="f.id === null ? 'Nueva cuenta' : f.codigo + ' · ' + f.nombre"
        subtitulo="Plan de cuentas"
        (cerrar)="cerrar()"
      >
        <form class="formulario" (ngSubmit)="guardar()" (keydown.control.s)="atajoGuardar($event)">
          @if (errorPanel(); as m) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</div>
          }
          @if (usos().length > 0) {
            <div class="usos">
              <mat-icon>link</mat-icon>
              En uso: {{ resumenUsos() }}. No se puede eliminar ni cambiar el código.
            </div>
          }
          <div class="fila">
            <mat-form-field>
              <mat-label>Código</mat-label>
              <input
                matInput
                name="codigo"
                required
                inputmode="numeric"
                maxlength="10"
                data-primero
                [(ngModel)]="f.codigo"
                (ngModelChange)="cambioCodigo($event)"
              />
              <mat-hint>1, 2, 4, 6, 8 o 10 dígitos</mat-hint>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Cuenta padre</mat-label>
              <input matInput name="padre" [value]="textoPadre()" readonly tabindex="-1" />
            </mat-form-field>
          </div>
          <mat-form-field>
            <mat-label>Nombre</mat-label>
            <input matInput name="nombre" required maxlength="100" [(ngModel)]="f.nombre" />
          </mat-form-field>
          <div class="fila">
            <mat-form-field>
              <mat-label>Tipo de cuenta</mat-label>
              <mat-select name="idTipo" required [(ngModel)]="f.idTipo">
                @for (o of catalogos()?.tipos ?? []; track o.id) {
                  <mat-option [value]="'' + o.id">{{ o.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Grupo</mat-label>
              <mat-select name="idGrupo" required [(ngModel)]="f.idGrupo">
                @for (o of catalogos()?.grupos ?? []; track o.id) {
                  <mat-option [value]="'' + o.id">{{ o.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          <mat-form-field>
            <mat-label>Clasificación</mat-label>
            <mat-select name="idClasificacion" required [(ngModel)]="f.idClasificacion">
              @for (o of catalogos()?.clasificaciones ?? []; track o.id) {
                <mat-option [value]="'' + o.id">{{ o.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <div class="fila">
            <mat-form-field>
              <mat-label>Base (UVT)</mat-label>
              <input matInput name="base" class="derecha" inputmode="numeric" [(ngModel)]="f.base" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Porcentaje</mat-label>
              <input
                matInput
                name="porcentaje"
                class="derecha"
                inputmode="decimal"
                [(ngModel)]="f.porcentaje"
              />
              <span matTextSuffix>%</span>
            </mat-form-field>
          </div>
          <div class="fila">
            <mat-form-field>
              <mat-label>Impuesto bancario</mat-label>
              <mat-select name="impuesto" [(ngModel)]="f.impuesto">
                <mat-option value="">—</mat-option>
                @for (o of impuestos; track o.valor) {
                  <mat-option [value]="'' + o.valor">{{ o.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Concepto de autorretención</mat-label>
              <mat-select name="conceptoAutorretencion" [(ngModel)]="f.conceptoAutorretencion">
                <mat-option value="">—</mat-option>
                @for (o of conceptos; track o.valor) {
                  <mat-option [value]="'' + o.valor">{{ o.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          <mat-form-field>
            <mat-label>Tercero asociado</mat-label>
            <input
              matInput
              name="tercero"
              [ngModel]="terceroTexto()"
              (ngModelChange)="buscarTercero($event)"
              [matAutocomplete]="ter"
            />
            <mat-autocomplete #ter="matAutocomplete" (optionSelected)="elegirTercero($event.option.value)">
              @for (x of terceros(); track x.id) {
                <mat-option [value]="x">{{ x.nombre }}{{ x.nit ? ' · ' + x.nit : '' }}</mat-option>
              }
            </mat-autocomplete>
            <mat-hint>Opcional. Borre el texto para quitarlo.</mat-hint>
          </mat-form-field>
          <div class="marcas">
            <mat-checkbox name="manejaTercero" [(ngModel)]="f.manejaTercero">Maneja tercero</mat-checkbox>
            <mat-checkbox name="oculta" [(ngModel)]="f.oculta">Oculta</mat-checkbox>
            <mat-checkbox name="inflacion" [(ngModel)]="f.inflacion">Ajuste por inflación</mat-checkbox>
            <mat-checkbox name="monedaExtranjera" [(ngModel)]="f.monedaExtranjera">
              Maneja moneda extranjera
            </mat-checkbox>
            @if (f.id === null) {
              <mat-checkbox name="activa" [(ngModel)]="f.activa">Activa</mat-checkbox>
            }
          </div>
          <div class="acciones">
            @if (f.id !== null) {
              @if (puedeEliminar()) {
                <button
                  mat-stroked-button
                  type="button"
                  class="peligro"
                  erpAtajo="E"
                  [disabled]="ocupado()"
                  (click)="eliminar()"
                >
                  <mat-icon>delete</mat-icon> Eliminar
                </button>
              }
              <button
                mat-stroked-button
                type="button"
                erpAtajo="I"
                [disabled]="ocupado()"
                (click)="alternarEstado()"
              >
                <mat-icon>{{ f.activa ? 'block' : 'check_circle' }}</mat-icon>
                {{ f.activa ? 'Inactivar' : 'Activar' }}
              </button>
            }
            <span class="espacio"></span>
            <button mat-button type="button" (click)="cerrar()">Cancelar</button>
            <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
          <p class="teclas">
            G o Ctrl+S guardar · I {{ f.activa ? 'inactivar' : 'activar' }}
            @if (puedeEliminar()) {
              · E eliminar
            }
            · Esc cerrar
          </p>
        </form>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100vh - 14rem);
      min-height: 24rem;
    }
    .barra {
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .espacio {
      flex: 1;
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .inactiva {
      color: var(--mat-sys-error);
    }
    .error,
    .usos {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .usos {
      background: var(--mat-sys-surface-container-high);
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .fila {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
    }
    .marcas {
      display: grid;
      grid-template-columns: 1fr 1fr;
      margin-bottom: 0.5rem;
    }
    .derecha {
      text-align: right;
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      flex-wrap: wrap;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .teclas {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.8rem;
    }
  `,
})
export class PlanCuentas implements OnInit {
  protected readonly api = inject(PucApi);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);
  private readonly grilla = viewChild<GridComponent>('grilla');
  private readonly vista = viewChild(VistaGrilla);

  protected readonly siNo = SI_NO;
  protected readonly niveles = NIVELES;
  protected readonly impuestos = IMPUESTOS_PUC;
  protected readonly conceptos = CONCEPTOS_AUTORRETENCION;
  protected readonly importando = signal(false);
  protected readonly c = new CargadorGrilla<CuentaPucFila, CuentaPucFila>(
    (q) => this.api.consultar(q),
    (f) => f,
    ORDENABLES_PUC,
  );

  protected readonly catalogos = signal<CatalogosPuc | null>(null);
  protected readonly f = signal<Formulario | null>(null);
  protected readonly usos = signal<Array<{ donde: string; cantidad: number }>>([]);
  protected readonly padre = signal<{ codigo: string; nombre: string | null } | null>(null);
  protected readonly terceros = signal<TerceroPuc[]>([]);
  protected readonly terceroTexto = signal('');
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  /** Con permiso y sin usos (el servidor igual lo verifica). */
  protected readonly puedeEliminar = computed(
    () => this.sesion.tiene('integros.puc.delete') && this.usos().length === 0,
  );
  protected readonly resumenUsos = computed(() =>
    this.usos()
      .map((u) => `${u.cantidad} ${u.donde}`)
      .join(', '),
  );
  protected readonly textoPadre = computed(() => {
    const p = this.padre();
    if (!p) return '';
    return p.nombre ? `${p.codigo} · ${p.nombre}` : `${p.codigo} (no existe: créela primero)`;
  });
  private consultaPadre = 0;

  constructor() {
    inject(Syncfusion).preparar();
    effect(() => {
      this.c.filtros.filtros();
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      this.catalogos.set(await this.api.catalogos());
    } catch (e) {
      this.c.error.set(mensajeDeError(e));
    }
  }

  protected porcentaje(v: string): string {
    return `${Number(v).toLocaleString('es-CO', { maximumFractionDigits: 4 })} %`;
  }

  protected nueva(): void {
    this.abrirFormulario(vacio(), []);
    this.padre.set(null);
  }

  protected clic(e: RecordClickEventArgs): void {
    const fila = e.rowData as CuentaPucFila | undefined;
    if (fila) void this.abrir(fila.id);
  }

  protected abrirSeleccionada(): void {
    if (this.f()) return;
    const fila = this.grilla()?.getSelectedRecords()[0] as CuentaPucFila | undefined;
    if (fila) void this.abrir(fila.id);
  }

  private async abrir(id: number): Promise<void> {
    try {
      const c = await this.api.ficha(id);
      this.cargarCuenta(c);
    } catch (e) {
      this.c.error.set(mensajeDeError(e));
    }
  }

  private cargarCuenta(c: CuentaPuc): void {
    this.abrirFormulario(
      {
        id: c.id,
        codigo: c.codigo,
        nombre: c.nombre,
        idTipo: texto(c.idTipo),
        idGrupo: texto(c.idGrupo),
        idClasificacion: texto(c.idClasificacion),
        base: String(c.base),
        porcentaje: String(Number(c.porcentaje)),
        impuesto: texto(c.impuesto),
        idTercero: texto(c.idTercero),
        conceptoAutorretencion: texto(c.conceptoAutorretencion),
        oculta: c.oculta,
        manejaTercero: c.manejaTercero,
        inflacion: c.inflacion,
        monedaExtranjera: c.monedaExtranjera,
        activa: c.activa,
      },
      c.usos ?? [],
    );
    this.terceroTexto.set(c.nombreTercero ?? '');
    this.padre.set(c.codigoPadre ? { codigo: c.codigoPadre, nombre: c.padre } : null);
  }

  private abrirFormulario(f: Formulario, usos: Array<{ donde: string; cantidad: number }>): void {
    this.errorPanel.set(null);
    this.terceros.set([]);
    this.terceroTexto.set('');
    this.usos.set(usos);
    this.f.set(f);
    setTimeout(() =>
      document.querySelector<HTMLElement>('erp-panel-lateral [data-primero]')?.focus(),
    );
  }

  protected cerrar(): void {
    this.f.set(null);
  }

  protected async cambioCodigo(codigo: string): Promise<void> {
    const numero = ++this.consultaPadre;
    const c = (codigo ?? '').trim();
    if (c.length < 2) {
      this.padre.set(null);
      return;
    }
    try {
      const p = await this.api.padre(c);
      if (numero === this.consultaPadre) this.padre.set(p);
    } catch {
      if (numero === this.consultaPadre) this.padre.set(null);
    }
  }

  protected async buscarTercero(q: string | TerceroPuc): Promise<void> {
    if (typeof q !== 'string') return;
    this.terceroTexto.set(q);
    const f = this.f();
    if (f) f.idTercero = '';
    if (q.trim().length < 2) {
      this.terceros.set([]);
      return;
    }
    try {
      this.terceros.set(await this.api.terceros(q.trim()));
    } catch {
      this.terceros.set([]);
    }
  }

  protected elegirTercero(x: TerceroPuc): void {
    const f = this.f();
    if (f) f.idTercero = String(x.id);
    this.terceroTexto.set(x.nombre);
  }

  protected atajoGuardar(ev: Event): void {
    ev.preventDefault();
    void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const f = this.f();
    if (!f || this.ocupado()) return;
    const falta = !f.codigo.trim()
      ? 'Código'
      : !f.nombre.trim()
        ? 'Nombre'
        : !f.idTipo
          ? 'Tipo de cuenta'
          : !f.idGrupo
            ? 'Grupo'
            : !f.idClasificacion
              ? 'Clasificación'
              : null;
    if (falta) {
      this.errorPanel.set(`Falta: ${falta}.`);
      return;
    }
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const datos: Record<string, unknown> = {
        codigo: f.codigo.trim(),
        nombre: f.nombre.trim(),
        idTipo: f.idTipo,
        idGrupo: f.idGrupo,
        idClasificacion: f.idClasificacion,
        base: f.base.trim(),
        porcentaje: f.porcentaje.trim().replace(',', '.'),
        impuesto: f.impuesto,
        idTercero: f.idTercero,
        conceptoAutorretencion: f.conceptoAutorretencion,
        oculta: f.oculta,
        manejaTercero: f.manejaTercero,
        inflacion: f.inflacion,
        monedaExtranjera: f.monedaExtranjera,
        activa: f.activa,
      };
      await this.api.guardar(f.id, datos);
      this.f.set(null);
      await this.c.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async alternarEstado(): Promise<void> {
    const f = this.f();
    if (!f || f.id === null || this.ocupado()) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const c = await this.api.estado(f.id, !f.activa);
      this.f.set({ ...f, activa: c.activa });
      await this.c.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(): Promise<void> {
    const f = this.f();
    if (!f || f.id === null || this.ocupado()) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar cuenta',
      mensaje: `¿Eliminar la cuenta ${f.codigo} · ${f.nombre}? Queda registrado en la auditoría.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      await this.api.eliminar(f.id);
      this.f.set(null);
      await this.c.cargar();
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(this.vista(), formato, 'plan-de-cuentas', (f) => ({
      ...f,
      manejaTercero: f.manejaTercero ? 'Sí' : 'No',
      oculta: f.oculta ? 'Sí' : 'No',
      activa: f.activa ? 'Sí' : 'No',
    }));
  }
}
