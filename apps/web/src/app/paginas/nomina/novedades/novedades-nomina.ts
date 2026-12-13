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
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { confirmar } from '../../../nucleo/confirmacion';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../../nucleo/sesion.service';
import { Syncfusion } from '../../../nucleo/syncfusion';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { CampoBuscar, type OpcionBusqueda } from '../comun/campo-buscar';
import { type FormularioNovedad, NominaNovedadesApi, type NovedadListado, ORDENABLES_NOVEDADES, type TipoLicencia, type TipoNovedad } from './novedades-api';

interface FilaNovedad {
  rowid: number;
  fk_user: number;
  tipo: TipoNovedad;
  tipo_novedad: string;
  nombre: string;
  cedula: string;
  fecha_inicio: Date | null;
  fecha_fin: Date | null;
  dias: number;
  detalle_tipo: string;
  remunerado_texto: string;
  suspendido_texto: string;
  soportes: number;
}

const TIPO: Record<NovedadListado['tipo_novedad'], TipoNovedad> = {
  Incapacidad: 'incapacitar',
  Licencia: 'licencia',
  Inasistencia: 'inasistencia',
};
const NOMBRE: Record<TipoNovedad, string> = {
  incapacitar: 'Incapacidad',
  licencia: 'Licencia',
  inasistencia: 'Inasistencia',
};

const aFila = (n: NovedadListado): FilaNovedad => ({
  rowid: n.rowid,
  fk_user: n.fk_user,
  tipo: TIPO[n.tipo_novedad],
  tipo_novedad: n.tipo_novedad,
  nombre: n.nombre ?? '',
  cedula: n.cedula ?? '',
  fecha_inicio: aFecha(n.fecha_inicio),
  fecha_fin: aFecha(n.fecha_fin),
  dias: n.dias,
  detalle_tipo: n.detalle_tipo,
  remunerado_texto: n.remunerado_texto,
  suspendido_texto: n.suspendido_texto,
  soportes: n.soportes.length,
});

/** yyyy-mm-dd más n días (calendario). */
function masDias(fecha: string, n: number): string {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(a!, m! - 1, d! + n);
  const dos = (x: number) => String(x).padStart(2, '0');
  return `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}`;
}
const dma = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');

/** Lo que se está escribiendo en el panel. */
interface Edicion {
  /** null: nueva. */
  id: number | null;
  tipo: TipoNovedad;
  idUsuario: number;
  nombre: string;
}

/**
 * Novedades de nómina (el menú "Novedades" de custom/nomina): incapacidades, licencias e
 * inasistencias de los empleados. Registrar, editar y eliminar descuentan o devuelven los días y el
 * auxilio de transporte de las nóminas en borrador; una licencia dentro de unas vacaciones las
 * corre. No se puede tocar una novedad que cae en una nómina ya liquidada (lo dice el servidor).
 * Subir soportes sigue en el ERP actual: al editar aquí se conservan.
 *
 * Atajos: N nueva novedad; en el panel, I inicio, D días y G guardar.
 */
@Component({
  selector: 'erp-novedades-nomina',
  imports: [
    Atajo,
    BarraGrilla,
    CampoBuscar,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabecera">
      <p class="ayuda">
        Incapacidades, licencias e inasistencias. Al registrarlas se descuentan los días y el auxilio de
        transporte de las nóminas en borrador; las que caen en una nómina liquidada no se pueden cambiar.
        Los soportes se siguen subiendo en el ERP actual.
      </p>
      @if (puedeEscribir()) {
        <button mat-flat-button type="button" erpAtajo="N" [disabled]="ocupado()" (click)="nueva()">
          <mat-icon>add</mat-icon> Nueva novedad
        </button>
      }
    </div>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="nomina-novedades"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200] }"
        [allowSorting]="true"
        [allowMultiSorting]="false"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
        (dataStateChange)="c.cargar($event)"
        [urlFila]="sinVentana"
        (clicFila)="alClicFila($event)"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [ocupado]="c.exportando()"
            (excel)="exportar(vista, 'excel')"
            (csv)="exportar(vista, 'csv')"
            (recargar)="recargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="tipo_novedad" headerText="Tipo" width="130">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipo_novedad" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesTipo" />
            </ng-template>
          </e-column>
          <e-column field="nombre" headerText="Empleado" width="210">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="cedula" headerText="Cédula" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="cedula" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha_inicio" headerText="Inicio" width="115" type="date" format="dd/MM/yyyy">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha_inicio" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="fecha_fin" headerText="Regresa" width="115" type="date" format="dd/MM/yyyy">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fecha_fin" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="dias" headerText="Días" width="80" textAlign="Right" format="N0">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="dias" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="detalle_tipo" headerText="Detalle" width="230">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="detalle_tipo" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="remunerado_texto" headerText="Remunerada" width="115">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="remunerado_texto" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="suspendido_texto" headerText="Suspendido" width="115" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="suspendido_texto" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="soportes" headerText="Soportes" width="100" textAlign="Right" format="N0" [allowSorting]="false" [allowFiltering]="false" />
          @if (puedeEscribir()) {
            <e-column headerText="Acciones" width="110" [allowFiltering]="false" [allowSorting]="false">
              <ng-template #template let-f>
                <button
                  mat-icon-button
                  type="button"
                  matTooltip="Editar"
                  [attr.aria-label]="'Editar la novedad de ' + f.nombre"
                  [disabled]="ocupado()"
                  (click)="$event.stopPropagation(); editar(f)"
                >
                  <mat-icon>edit</mat-icon>
                </button>
                <button
                  mat-icon-button
                  type="button"
                  matTooltip="Eliminar"
                  [attr.aria-label]="'Eliminar la novedad de ' + f.nombre"
                  [disabled]="ocupado()"
                  (click)="$event.stopPropagation(); eliminar(f)"
                >
                  <mat-icon>delete</mat-icon>
                </button>
              </ng-template>
            </e-column>
          }
        </e-columns>
      </ejs-grid>
    </div>

    @if (edicion(); as e) {
      <erp-panel-lateral
        [titulo]="e.id ? 'Editar ' + nombreTipo(e.tipo).toLowerCase() : 'Nueva novedad'"
        [subtitulo]="e.nombre"
        (cerrar)="cerrar()"
      >
        <form class="formulario" (ngSubmit)="guardar(e)">
          <mat-form-field>
            <mat-label>Tipo</mat-label>
            <mat-select name="tipo" [value]="e.tipo" [disabled]="!!e.id" (valueChange)="cambiarTipo($event)">
              <mat-option value="incapacitar">Incapacidad</mat-option>
              <mat-option value="licencia">Licencia</mat-option>
              <mat-option value="inasistencia">Inasistencia</mat-option>
            </mat-select>
          </mat-form-field>
          @if (!e.id) {
            <erp-campo-buscar
              etiqueta="Empleado"
              [buscar]="buscarEmpleado"
              [(texto)]="textoEmpleado"
              (elegir)="elegirEmpleado($event)"
            />
          }
          <div class="fila">
            <mat-form-field>
              <mat-label>Inicio</mat-label>
              <input matInput type="date" erpAtajo="I" name="inicio" required [ngModel]="inicio()" (ngModelChange)="inicio.set($event)" />
            </mat-form-field>
            <mat-form-field class="corto">
              <mat-label>Días</mat-label>
              <input matInput type="number" min="1" max="999" erpAtajo="D" name="dias" required [ngModel]="dias()" (ngModelChange)="dias.set(+$event)" />
            </mat-form-field>
          </div>
          @switch (e.tipo) {
            @case ('incapacitar') {
              <mat-form-field>
                <mat-label>Origen</mat-label>
                <mat-select name="origen" [(ngModel)]="origen">
                  <mat-option [value]="1">Común (EPS)</mat-option>
                  <mat-option [value]="2">Laboral (ARL)</mat-option>
                </mat-select>
              </mat-form-field>
              @if (origen === 1) {
                <mat-checkbox name="pagoCompleto" [(ngModel)]="pagoCompleto">La empresa paga el 100 %</mat-checkbox>
              }
              <mat-form-field>
                <mat-label>Regresa</mat-label>
                <input matInput type="date" name="regreso" required [(ngModel)]="regreso" />
                <mat-hint>Primer día que vuelve a trabajar (lo dice la incapacidad).</mat-hint>
              </mat-form-field>
            }
            @case ('licencia') {
              <mat-form-field>
                <mat-label>Tipo de licencia</mat-label>
                <mat-select name="tipoLicencia" required [(ngModel)]="tipoLicencia">
                  @for (t of tiposLicencia(); track t.rowid) {
                    <mat-option [value]="t.rowid">{{ t.label }}</mat-option>
                  }
                </mat-select>
                @if (!e.idUsuario) {
                  <mat-hint>Elija primero el empleado.</mat-hint>
                }
              </mat-form-field>
            }
            @case ('inasistencia') {
              <mat-checkbox name="remunerada" [ngModel]="remunerada()" (ngModelChange)="remunerada.set($event)">Remunerada</mat-checkbox>
              <mat-checkbox name="suspendida" [(ngModel)]="suspendida">Suspensión</mat-checkbox>
              <mat-form-field>
                <mat-label>Concepto</mat-label>
                <textarea matInput name="concepto" rows="2" maxlength="500" [(ngModel)]="concepto"></textarea>
              </mat-form-field>
            }
          }
          @if (e.tipo !== 'incapacitar' && regresoCalculado(); as r) {
            <p class="ayuda">
              Regresa el <strong>{{ dma(r) }}</strong>
              {{ e.tipo === 'licencia' || remunerada() ? '(cuenta solo días laborables)' : '(días calendario)' }}.
            </p>
          }
          @if (errorPanel(); as m) {
            <p class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</p>
          }
          <div class="acciones">
            <button mat-button type="button" (click)="cerrar()">Cancelar</button>
            <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado() || !listo(e)">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
          @if (ocupado()) {
            <mat-progress-bar mode="indeterminate" />
          }
        </form>
      </erp-panel-lateral>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: 100%;
      min-height: 0;
    }
    .cabecera {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      color: var(--mat-sys-error);
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.5rem 0;
    }
    .fila {
      display: flex;
      gap: 0.75rem;
    }
    .fila mat-form-field {
      flex: 1;
    }
    .fila .corto {
      flex: 0 0 7rem;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
  `,
})
export class NovedadesNomina implements OnInit {
  private readonly api = inject(NominaNovedadesApi);
  private readonly sesion = inject(SesionService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly dma = dma;
  protected readonly nombreTipo = (t: TipoNovedad) => NOMBRE[t];
  protected readonly opcionesTipo: OpcionFiltro[] = Object.keys(TIPO).map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly puedeEscribir = computed(() => this.sesion.tiene('nomina.empleados.write'));
  protected readonly sinVentana = (): string | null => null;
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);

  protected readonly c = new CargadorGrilla<NovedadListado, FilaNovedad>(
    (q) => this.api.novedades(q),
    aFila,
    ORDENABLES_NOVEDADES,
  );

  // Panel
  protected readonly edicion = signal<Edicion | null>(null);
  protected readonly inicio = signal('');
  protected readonly dias = signal(1);
  protected readonly remunerada = signal(false);
  protected readonly tiposLicencia = signal<TipoLicencia[]>([]);
  protected readonly regresoCalculado = signal<string | null>(null);
  protected textoEmpleado = '';
  protected regreso = '';
  protected origen = 1;
  protected pagoCompleto = false;
  protected tipoLicencia = 0;
  protected suspendida = false;
  protected concepto = '';
  /** El regreso de la incapacidad se propone (inicio + días) hasta que el usuario lo cambie. */
  private regresoPropuesto = '';

  protected readonly buscarEmpleado = async (q: string): Promise<OpcionBusqueda[]> =>
    (await this.api.buscarEmpleadosNovedad(q)).map((u) => ({
      valor: String(u.rowid),
      texto: u.cedula ? `${u.fullname} (${u.cedula})` : u.fullname,
    }));

  constructor() {
    inject(Syncfusion).preparar();
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
    // Regreso: el de la incapacidad se propone; el de licencias e inasistencias lo calcula el
    // servidor con la jornada del empleado y los festivos (el mismo con que se guarda)
    let peticion = 0;
    effect(() => {
      const e = this.edicion();
      const inicio = this.inicio();
      const dias = this.dias();
      const remunerada = this.remunerada();
      if (!e || !inicio || !(dias > 0)) {
        this.regresoCalculado.set(null);
        return;
      }
      if (e.tipo === 'incapacitar') {
        untracked(() => {
          if (!this.regreso || this.regreso === this.regresoPropuesto) {
            this.regresoPropuesto = masDias(inicio, dias);
            this.regreso = this.regresoPropuesto;
          }
        });
        return;
      }
      const n = ++peticion;
      const excluir = e.tipo === 'licencia' || remunerada;
      this.api
        .fechaRegresoNovedad(e.idUsuario, inicio, dias, excluir)
        .then((r) => n === peticion && this.regresoCalculado.set(r))
        .catch(() => n === peticion && this.regresoCalculado.set(null));
    });
  }

  ngOnInit(): void {
    void this.c.cargar({ skip: 0, take: 50 });
  }

  protected recargar(): void {
    void this.c.cargar({ skip: 0, take: 50 });
  }

  protected alClicFila(e: { rowData?: unknown }): void {
    if (this.puedeEscribir() && e.rowData && !this.ocupado()) void this.editar(e.rowData as FilaNovedad);
  }

  private limpiarFormulario(): void {
    this.inicio.set('');
    this.dias.set(1);
    this.remunerada.set(false);
    this.regresoCalculado.set(null);
    this.textoEmpleado = '';
    this.regreso = '';
    this.regresoPropuesto = '';
    this.origen = 1;
    this.pagoCompleto = false;
    this.tipoLicencia = 0;
    this.suspendida = false;
    this.concepto = '';
    this.errorPanel.set(null);
  }

  protected nueva(): void {
    this.limpiarFormulario();
    this.tiposLicencia.set([]);
    this.edicion.set({ id: null, tipo: 'incapacitar', idUsuario: 0, nombre: '' });
  }

  protected cambiarTipo(tipo: TipoNovedad): void {
    const e = this.edicion();
    if (e) this.edicion.set({ ...e, tipo });
  }

  protected async elegirEmpleado(o: OpcionBusqueda | null): Promise<void> {
    const e = this.edicion();
    if (!e) return;
    this.edicion.set({ ...e, idUsuario: o ? Number(o.valor) : 0, nombre: o?.texto ?? '' });
    this.tiposLicencia.set([]);
    if (o) await this.cargarTiposLicencia(Number(o.valor));
  }

  private async cargarTiposLicencia(idUsuario: number): Promise<void> {
    try {
      this.tiposLicencia.set(await this.api.tiposLicencia(idUsuario));
    } catch (err) {
      this.errorPanel.set(mensajeDeError(err));
    }
  }

  protected async editar(f: FilaNovedad): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const n = await this.api.novedad(f.tipo, f.rowid, f.fk_user);
      if (!n) {
        this.error.set('La novedad ya no existe.');
        this.recargar();
        return;
      }
      this.limpiarFormulario();
      this.inicio.set(n.inicio);
      this.dias.set(n.dias);
      this.remunerada.set(n.remunerada);
      this.regreso = n.regreso;
      this.regresoPropuesto = n.tipo === 'incapacitar' ? '' : n.regreso;
      this.origen = n.origen;
      this.pagoCompleto = n.pagoCompleto;
      this.tipoLicencia = n.tipoLicencia;
      this.suspendida = n.suspendida;
      this.concepto = n.concepto;
      if (n.tipo === 'licencia') await this.cargarTiposLicencia(n.idUsuario);
      this.edicion.set({ id: n.id, tipo: n.tipo, idUsuario: n.idUsuario, nombre: f.nombre });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected listo(e: Edicion): boolean {
    if (!e.idUsuario || !this.inicio() || !(this.dias() >= 1)) return false;
    if (e.tipo === 'incapacitar') return !!this.regreso && this.regreso > this.inicio();
    if (e.tipo === 'licencia') return this.tipoLicencia > 0;
    return true;
  }

  protected cerrar(): void {
    this.edicion.set(null);
  }

  protected async guardar(e: Edicion): Promise<void> {
    if (!this.listo(e) || this.ocupado()) return;
    const f: FormularioNovedad = {
      tipo: e.tipo,
      usuario_id: e.idUsuario,
      fecha_inicio: this.inicio(),
      cantidad_dias: this.dias(),
      ...(e.tipo === 'incapacitar'
        ? {
            fecha_regreso: this.regreso,
            origen_id: this.origen,
            pago_completo: this.origen === 1 && this.pagoCompleto ? 1 : 0,
          }
        : {}),
      ...(e.tipo === 'licencia' ? { tipo_licencia_id: this.tipoLicencia } : {}),
      ...(e.tipo === 'inasistencia'
        ? {
            es_remunerado: this.remunerada() ? 1 : 0,
            es_suspendido: this.suspendida ? 1 : 0,
            concepto: this.concepto.trim(),
          }
        : {}),
    };
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      const r = e.id
        ? await this.api.actualizarNovedad(e.tipo, e.id, f)
        : await this.api.guardarNovedad(f);
      this.snack.open(r.message, 'Cerrar', { duration: 8000 });
      this.edicion.set(null);
      this.recargar();
    } catch (err) {
      this.errorPanel.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(f: FilaNovedad): Promise<void> {
    const desde = f.fecha_inicio ? f.fecha_inicio.toLocaleDateString('es-CO') : '';
    const si = await confirmar(this.dialogo, {
      titulo: `Eliminar ${f.tipo_novedad.toLowerCase()}`,
      mensaje: `¿Eliminar la ${f.tipo_novedad.toLowerCase()} de ${f.nombre} desde el ${desde} (${f.dias} día(s))? Se devuelven los días a las nóminas en borrador y se borran sus soportes.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.eliminarNovedad(f.tipo, f.rowid);
      this.snack.open(r.message, 'Cerrar', { duration: 6000 });
      this.recargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return this.c.exportar(vista, formato, 'nomina-novedades', (n) => {
      const { rowid: _r, fk_user: _u, tipo: _t, ...f } = aFila(n);
      return f;
    });
  }
}
