import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  type OnInit,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente } from '../../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { ESTILOS_GRILLA } from '../../stock/estilos-grilla';
import { type ConfigPila, NominaPilaApi, type RevisionPila } from './pila-api';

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
const TIPOS: Record<string, string> = {
  AFP: 'Pensión',
  EPS: 'Salud',
  CAJA: 'Caja de compensación',
  ARL: 'Riesgos laborales',
};

/** Fila de la grilla de entidades. */
interface FilaEntidadPila {
  rowid: number;
  nombre: string;
  tipo_label: string;
  empleados: number;
  codigo_pila: string;
  sugerido: string;
}

/** Datos de la empresa como texto (lo que se escribe en los campos). */
type ConfigTexto = Record<keyof ConfigPila, string>;

/** Mes anterior al de hoy: la planilla se paga el mes siguiente al de la nómina. */
function mesAnterior(): { anio: number; mes: number } {
  const h = new Date();
  return h.getMonth() === 0
    ? { anio: h.getFullYear() - 1, mes: 12 }
    : { anio: h.getFullYear(), mes: h.getMonth() };
}

/**
 * Planilla PILA del mes (el botón "TXT PILA" de Provisiones, provisiones_pila.js): revisa la
 * planilla tipo E (cotizantes, líneas, valor de la nómina y aportes del empleador), muestra lo que
 * falta (códigos PILA de las entidades, actividad económica de la ARL, datos de los empleados),
 * deja completarlo ahí mismo (quien puede editar la nómina) y descarga el archivo plano para el
 * operador. Si la nómina del mes no está validada, el archivo sale con el borrador.
 *
 * Atajos: A año, M mes, I actividad ARL, H horas por día, P tipo de aportante, B centro de
 * trabajo, G guardar, D descargar.
 */
@Component({
  selector: 'erp-planilla-pila',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="periodo">
      <mat-form-field class="corto">
        <mat-label>Año</mat-label>
        <mat-select erpAtajo="A" [ngModel]="anio()" (ngModelChange)="anio.set($event)">
          @for (a of anios; track a) {
            <mat-option [value]="a">{{ a }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <mat-form-field class="corto">
        <mat-label>Mes</mat-label>
        <mat-select erpAtajo="M" [ngModel]="mes()" (ngModelChange)="mes.set($event)">
          @for (m of meses; track $index) {
            <mat-option [value]="$index + 1">{{ m }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <span class="espacio"></span>
      @if (puedeConfigurar()) {
        <button
          mat-stroked-button
          type="button"
          erpAtajo="G"
          [disabled]="ocupado() || !hayCambios()"
          (click)="guardar()"
        >
          <mat-icon>save</mat-icon> Guardar datos
        </button>
      }
      <button
        mat-flat-button
        type="button"
        erpAtajo="D"
        [disabled]="ocupado() || revision()?.status !== 1"
        (click)="descargar()"
      >
        <mat-icon>download</mat-icon>
        {{ puedeConfigurar() && hayCambios() ? 'Guardar y descargar TXT' : 'Descargar TXT' }}
      </button>
    </div>
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (revision(); as r) {
      @if (r.status !== 1) {
        <p class="aviso info">
          <mat-icon>info</mat-icon> {{ r.avisos[0] || 'No hay nómina en este mes.' }}
        </p>
      } @else {
        @if (r.resumen; as res) {
          <div class="tarjetas" aria-label="Resumen de la planilla">
            <div class="tarjeta">
              <span>Cotizantes</span><strong>{{ res.cotizantes }}</strong>
            </div>
            <div class="tarjeta">
              <span>Líneas</span><strong>{{ res.lineas }}</strong>
            </div>
            <div class="tarjeta">
              <span>Pensión</span><strong>{{ res.periodo_pension }}</strong>
            </div>
            <div class="tarjeta">
              <span>Salud</span><strong>{{ res.periodo_salud }}</strong>
            </div>
            <div class="tarjeta ancha">
              <span>Valor nómina (IBC caja)</span><strong>{{ pesos(res.total_ibc) }}</strong>
            </div>
            @if (r.aportes_empleador; as ap) {
              <div class="tarjeta ancha">
                <span>Pensión empleador</span><strong>{{ pesos(ap.pension) }}</strong>
              </div>
              <div class="tarjeta ancha">
                <span>Caja</span><strong>{{ pesos(ap.caja) }}</strong>
              </div>
              <div class="tarjeta ancha">
                <span>ARL</span><strong>{{ pesos(ap.arl) }}</strong>
              </div>
            }
          </div>
        }
        @if (r.borrador) {
          <p class="aviso rojo">
            <mat-icon>warning</mat-icon> La nómina del mes todavía no está validada: el archivo sale
            con los valores del borrador.
          </p>
        }
        @if (otrosAvisos().length > 0) {
          <div class="aviso ambar">
            <strong>Revisa antes de subirlo:</strong>
            <ul>
              @for (a of otrosAvisos(); track a) {
                <li>{{ a }}</li>
              }
            </ul>
          </div>
        }
      }

      <h4>Datos de la empresa para la planilla</h4>
      <div class="campos">
        <mat-form-field>
          <mat-label>Actividad ARL (7 dígitos)</mat-label>
          <input
            matInput
            erpAtajo="I"
            name="actividad"
            maxlength="7"
            inputmode="numeric"
            [disabled]="!puedeConfigurar()"
            [ngModel]="config().actividad_arl"
            (ngModelChange)="ponerConfig('actividad_arl', $event)"
          />
          @if (!config().actividad_arl) {
            <mat-hint class="falta">Falta</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Horas laboradas por día</mat-label>
          <input
            matInput
            erpAtajo="H"
            name="horas"
            inputmode="decimal"
            [disabled]="!puedeConfigurar()"
            [ngModel]="config().horas_dia"
            (ngModelChange)="ponerConfig('horas_dia', $event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Tipo de aportante</mat-label>
          <input
            matInput
            erpAtajo="P"
            name="aportante"
            maxlength="2"
            inputmode="numeric"
            [disabled]="!puedeConfigurar()"
            [ngModel]="config().tipo_aportante"
            (ngModelChange)="ponerConfig('tipo_aportante', $event)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Centro de trabajo ARL</mat-label>
          <input
            matInput
            erpAtajo="B"
            name="centro"
            inputmode="numeric"
            [disabled]="!puedeConfigurar()"
            [ngModel]="config().centro_trabajo"
            (ngModelChange)="ponerConfig('centro_trabajo', $event)"
          />
        </mat-form-field>
      </div>
      @if (!puedeConfigurar()) {
        <p class="ayuda">Solo quien puede editar la nómina cambia estos datos y los códigos.</p>
      }

      <h4>Códigos PILA de las entidades</h4>
      <p class="ayuda">
        Un código sugerido (en ámbar) sale del nombre de la entidad: confírmalo con tu operador
        antes de guardarlo.
      </p>
      <div class="contenedor-grilla entidades">
        <ejs-grid
          erpVistaGrilla="nomina-pila-entidades"
          #vista="vistaGrilla"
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
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vista"
              [filtrosActivos]="filtros.filtros().size"
              (excel)="exportar(vista, 'excel')"
              (csv)="exportar(vista, 'csv')"
              (recargar)="revisar()"
              (quitarFiltros)="filtros.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="nombre" headerText="Entidad" width="220">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="tipo_label" headerText="Tipo" width="170">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="tipo_label" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="empleados" headerText="Empleados" width="110" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="empleados" tipo="numero" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="codigo_pila" headerText="Código PILA" width="190">
              <ng-template #template let-e>
                <input
                  class="codigo"
                  [class.sugerido]="!e.codigo_pila && e.sugerido && codigoDe(e) === e.sugerido"
                  [class.falta]="!codigoDe(e)"
                  maxlength="10"
                  [attr.aria-label]="'Código PILA de ' + e.nombre"
                  [disabled]="!puedeConfigurar()"
                  [placeholder]="codigoDe(e) ? '' : 'Falta'"
                  [ngModel]="codigoDe(e)"
                  (ngModelChange)="ponerCodigo(e.rowid, $event)"
                  (keydown)="$event.stopPropagation()"
                />
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="codigo_pila" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
    }
  `,
  styles:
    ESTILOS_GRILLA +
    `
    :host {
      display: block;
    }
    .periodo {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 0.75rem;
    }
    .corto {
      width: 10rem;
    }
    .espacio {
      flex: 1;
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin: 0.5rem 0 0.75rem;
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
    .aviso {
      display: flex;
      align-items: flex-start;
      gap: 0.4rem;
      padding: 0.5rem 0.75rem;
      margin: 0 0 0.75rem;
      font-size: 0.875rem;
    }
    .aviso.ambar {
      flex-direction: column;
      background: color-mix(in srgb, #f59e0b 14%, transparent);
      border: 1px solid #f59e0b;
      max-height: 12rem;
      overflow: auto;
    }
    .aviso ul {
      margin: 0.25rem 0 0 1.1rem;
      padding: 0;
    }
    .aviso.rojo {
      background: color-mix(in srgb, var(--mat-sys-error) 10%, transparent);
      border: 1px solid var(--mat-sys-error);
      color: var(--mat-sys-error);
    }
    .aviso.info {
      background: var(--mat-sys-surface-container-low);
    }
    h4 {
      margin: 0.75rem 0 0.5rem;
    }
    .campos {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
      gap: 0 0.75rem;
    }
    .falta {
      color: var(--mat-sys-error);
    }
    .ayuda {
      margin: 0 0 0.5rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .contenedor-grilla.entidades {
      /* Lo que queda del panel bajo el resumen y los datos de la empresa, sin bajar de 16 rem */
      height: max(16rem, calc(100vh - 31rem));
      display: flex;
      flex-direction: column;
    }
    .contenedor-grilla ::ng-deep .e-row {
      cursor: default;
    }
    input.codigo {
      width: 100%;
      box-sizing: border-box;
      padding: 0.2rem 0.4rem;
      font: inherit;
      text-transform: uppercase;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface);
    }
    input.codigo.sugerido {
      border-color: #f59e0b;
      background: color-mix(in srgb, #f59e0b 10%, var(--mat-sys-surface));
    }
    input.codigo.falta {
      border-color: var(--mat-sys-error);
    }
  `,
})
export class PlanillaPila implements OnInit {
  private readonly api = inject(NominaPilaApi);
  private readonly snack = inject(MatSnackBar);

  /** Mes con que se abre (0 = el mes anterior al de hoy). */
  readonly anioInicial = input(0);
  readonly mesInicial = input(0);

  protected readonly meses = MESES;
  protected readonly anios = Array.from({ length: 8 }, (_, i) => new Date().getFullYear() + 1 - i);
  protected readonly anio = signal(mesAnterior().anio);
  protected readonly mes = signal(mesAnterior().mes);
  protected readonly revision = signal<RevisionPila | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Códigos escritos por el usuario, por rowid de la entidad. */
  private readonly codigos = signal<ReadonlyMap<number, string>>(new Map());
  /** Datos de la empresa escritos por el usuario. */
  private readonly configEditada = signal<Partial<ConfigTexto>>({});
  protected readonly filtros = new FiltrosGrilla();

  protected readonly puedeConfigurar = computed(() => !!this.revision()?.puede_configurar);
  protected readonly config = computed<ConfigTexto>(() => {
    const c = this.revision()?.config;
    return {
      actividad_arl: c?.actividad_arl ?? '',
      horas_dia: c ? String(c.horas_dia) : '',
      tipo_aportante: c?.tipo_aportante ?? '',
      centro_trabajo: c ? String(c.centro_trabajo) : '',
      ...this.configEditada(),
    };
  });
  /** Avisos que no se resuelven en este panel (los códigos y la actividad se ven en sus campos). */
  protected readonly otrosAvisos = computed(() =>
    (this.revision()?.avisos ?? []).filter(
      (a) => !a.startsWith('Falta el código PILA') && !a.includes('actividad económica'),
    ),
  );
  protected readonly entidadesFiltradas = computed<FilaEntidadPila[]>(() =>
    (this.revision()?.entidades ?? [])
      .map((e) => ({
        rowid: e.rowid,
        nombre: e.nombre,
        tipo_label: TIPOS[e.tipo] ?? e.tipo,
        empleados: e.empleados,
        codigo_pila: e.codigo_pila,
        sugerido: e.sugerido,
      }))
      .filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly hayCambios = computed(
    () =>
      Object.keys(this.cambios().codigos).length > 0 ||
      Object.keys(this.cambios().config).length > 0,
  );

  protected readonly pesos = (t: number) =>
    '$ ' + Number(t).toLocaleString('es-CO', { maximumFractionDigits: 0 });

  constructor() {
    effect(() => {
      this.anio();
      this.mes();
      untracked(() => void this.revisar());
    });
  }

  ngOnInit(): void {
    const a = this.anioInicial();
    const m = this.mesInicial();
    if (a > 0 && m > 0) {
      this.anio.set(a);
      this.mes.set(m);
    }
  }

  /** El código que se ve en la grilla: el escrito, el guardado o el sugerido. */
  protected codigoDe(e: FilaEntidadPila): string {
    return this.codigos().get(e.rowid) ?? (e.codigo_pila || e.sugerido);
  }

  protected ponerCodigo(rowid: number, valor: string): void {
    this.codigos.update((m) => new Map(m).set(rowid, valor.trim().toUpperCase()));
  }

  protected ponerConfig(clave: keyof ConfigPila, valor: string): void {
    this.configEditada.update((c) => ({ ...c, [clave]: String(valor ?? '').trim() }));
  }

  /** Lo que cambió frente a lo guardado (un sugerido sin guardar cuenta como cambio, como en el PHP). */
  private cambios(): { codigos: Record<number, string>; config: Partial<ConfigTexto> } {
    const r = this.revision();
    const codigos: Record<number, string> = {};
    for (const e of r?.entidades ?? []) {
      const v = this.codigos().get(e.rowid) ?? (e.codigo_pila || e.sugerido);
      if (v !== e.codigo_pila) codigos[e.rowid] = v;
    }
    const original = r?.config;
    const config: Partial<ConfigTexto> = {};
    if (original) {
      for (const [k, v] of Object.entries(this.configEditada()) as Array<
        [keyof ConfigPila, string]
      >) {
        if (v !== String(original[k])) config[k] = v;
      }
    }
    return { codigos, config };
  }

  async revisar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.revision.set(await this.api.revisarPila(this.anio(), this.mes()));
      this.codigos.set(new Map());
      this.configEditada.set({});
    } catch (e) {
      this.revision.set(null);
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<boolean> {
    if (!this.hayCambios()) return true;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.guardarConfigPila(this.cambios());
      this.snack.open('Datos de la planilla guardados', 'OK', { duration: 3000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
      this.ocupado.set(false);
      return false;
    }
    await this.revisar();
    return true;
  }

  protected async descargar(): Promise<void> {
    if (this.puedeConfigurar() && !(await this.guardar())) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.descargarPila(this.anio(), this.mes());
      const faltan = this.revision()?.avisos.length ?? 0;
      if (faltan > 0) {
        this.snack.open(
          `Archivo descargado con ${faltan} aviso${faltan === 1 ? '' : 's'}: el operador puede rechazarlo si falta información.`,
          'OK',
          { duration: 6000 },
        );
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.entidadesFiltradas().map((e) => ({
        nombre: e.nombre,
        tipo_label: e.tipo_label,
        empleados: e.empleados,
        codigo_pila: this.codigoDe(e),
      })),
      'nomina-pila-entidades',
    );
  }
}
