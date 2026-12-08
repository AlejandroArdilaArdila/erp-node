import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type CambioCuadre,
  type CuadreSesion,
  type EstadoHistorialCuadre,
  type FacturasPosteriores,
  type InformeCaja,
  type MedioCuadre,
  PosApi,
  type SesionCaja,
} from './pos-api';

interface FilaCuadre {
  id: number;
  medio: string;
  sistema: number;
  /** Texto decimal escrito ('' sin valor). */
  contado: string;
  contadoN: number;
  diferencia: number | null;
}

interface FilaHistorial {
  id: number;
  fecha: string;
  usuario: string;
  accion: string;
  antes: string;
  despues: string;
}

interface FilaPosterior {
  id: number;
  tipo: string;
  ref: string;
  creada: string;
  sincronizada: string;
  total: number;
}

const ACCIONES: Record<string, string> = {
  editar: 'Editado',
  cerrar: 'Cerrado',
  abrir: 'Reabierto',
};
const clave = (s: string) => s.toLowerCase().trim();
const esEfectivo = (s: string) => clave(s).includes('efec');
const pesos = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === ''
    ? ''
    : `$ ${Number(v).toLocaleString('es-CO', { maximumFractionDigits: 2 })}`;

function resumenEstado(e: EstadoHistorialCuadre | null): string {
  if (!e) return '';
  const medios = e.medios.map((m) => `${m.label}: ${pesos(m.valor)}`).join(' · ');
  const partes = [medios || 'Sin medios', `Contado ${e.contado === null ? '—' : pesos(e.contado)}`];
  if (e.cerrado !== null) partes.push(e.cerrado ? 'Cerrado' : 'Abierto');
  return partes.join(' | ');
}

/**
 * Cuadre de caja de una sesión (el diálogo «Cuadre de caja» de integrospos/backend/cierres): lo que
 * entregó el cajero por cada medio de pago, frente a lo que registró el sistema, con su diferencia.
 * Guardar lo deja editable; cerrar lo bloquea hasta que alguien con «Reabrir cuadre de caja» lo
 * abra. Debajo, las facturas que llegaron después del cuadre y el historial de cambios.
 *
 * El sistema por medio es lo vendido con ese medio más las entradas y menos las salidas hechas con
 * él; el efectivo es el resto del total de la caja (base, notas crédito y movimientos sin medio),
 * como integros.
 *
 * Teclas: en «Contado», ↑/↓ y Enter recorren los medios; Ctrl+S o G guardar; K cerrar el cuadre;
 * A abrir el cuadre; H mostrar u ocultar el historial.
 */
@Component({
  selector: 'erp-cuadre-caja',
  imports: [
    Atajo,
    BarraGrilla,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatButtonModule,
    MatIconModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'atajoGuardar($event)' },
  template: `
    <h4>
      Cuadre de caja
      @if (cuadre(); as c) {
        <span class="estado" [class.cerrado]="c.cerrado">
          <mat-icon>{{ c.cerrado ? 'lock' : 'lock_open' }}</mat-icon>
          {{ c.cerrado ? 'Cerrado' : 'Abierto' }}
        </span>
      }
    </h4>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (cajaAbierta()) {
      <div class="aviso" role="status">
        <mat-icon>lock_open</mat-icon> Caja abierta: el cuadre se registra cuando se cierre.
      </div>
    } @else if (cuadre()?.cerrado) {
      <div class="aviso" role="status">
        <mat-icon>lock</mat-icon>
        Cuadre cerrado: no se puede editar.
        {{ puedeReabrir() ? 'Use «Abrir cuadre» para modificarlo.' : 'Solo un usuario con permiso puede reabrirlo.' }}
      </div>
    }

    <div class="grilla-cuadre contenedor-grilla">
      <ejs-grid
        erpVistaGrilla="pos-cuadre-caja"
        #vistaCuadre="vistaGrilla"
        aria-label="Cuadre por medio de pago (↑/↓ y Enter entre los valores contados)"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [showColumnChooser]="true"
        gridLines="Both"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vistaCuadre"
            [filtrosActivos]="filtrosCuadre.filtros().size"
            [exportable]="true"
            (excel)="vistaCuadre.exportar('excel', filas(), 'cuadre-' + sesion().id)"
            (csv)="vistaCuadre.exportar('csv', filas(), 'cuadre-' + sesion().id)"
            (quitarFiltros)="filtrosCuadre.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
          <e-column field="medio" headerText="Medio de pago" [width]="170">
            <ng-template #filterTemplate><erp-filtro-columna campo="medio" tipo="texto" [filtros]="filtrosCuadre" /></ng-template>
          </e-column>
          <e-column field="sistema" headerText="Sistema" [width]="130" textAlign="Right" type="number">
            <ng-template #template let-f>{{ pesos(f.sistema) }}</ng-template>
            <ng-template #filterTemplate><erp-filtro-columna campo="sistema" tipo="numero" [filtros]="filtrosCuadre" /></ng-template>
          </e-column>
          <e-column field="contadoN" headerText="Contado" [width]="150" textAlign="Right" [allowFiltering]="false" [allowSorting]="false">
            <ng-template #template let-f>
              <input
                erpMoneda
                class="celda-cuadre"
                placeholder="0"
                [ngModel]="f.contado"
                (ngModelChange)="escribir(f.id, $event)"
                [disabled]="!editable() || ocupado()"
                (keydown)="navegar($event)"
                (blur)="confirmarEscrito()"
                (click)="$event.stopPropagation()"
                [attr.aria-label]="'Contado en ' + f.medio"
              />
            </ng-template>
          </e-column>
          <e-column field="diferencia" headerText="Diferencia" [width]="130" textAlign="Right" type="number">
            <ng-template #template let-f>
              <span [class.negativo]="f.diferencia < 0" [class.positivo]="f.diferencia > 0">{{ f.diferencia === null ? '' : pesos(f.diferencia) }}</span>
            </ng-template>
            <ng-template #filterTemplate><erp-filtro-columna campo="diferencia" tipo="numero" [filtros]="filtrosCuadre" /></ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    <dl class="datos totales">
      <dt>Total contado</dt><dd class="derecha"><strong>{{ pesos(totalContado()) }}</strong></dd>
      <dt>Total caja (sistema)</dt><dd class="derecha">{{ pesos(sistema()) }}</dd>
      <dt>Diferencia</dt>
      <dd class="derecha">
        <strong [class.negativo]="diferencia() < 0" [class.positivo]="diferencia() > 0">
          {{ diferencia() > 0 ? '+' : '' }}{{ pesos(diferencia()) }}
        </strong>
      </dd>
    </dl>

    <div class="acciones">
      @if (editable()) {
        <button mat-flat-button type="button" erpAtajo="G" [disabled]="ocupado()" (click)="guardar()">
          <mat-icon>save</mat-icon> Guardar
        </button>
        <button mat-stroked-button type="button" erpAtajo="K" [disabled]="ocupado()" (click)="cerrar()">
          <mat-icon>lock</mat-icon> Cerrar cuadre
        </button>
      }
      @if (cuadre()?.cerrado && puedeReabrir()) {
        <button mat-stroked-button type="button" erpAtajo="A" [disabled]="ocupado()" (click)="abrir()">
          <mat-icon>lock_open</mat-icon> Abrir cuadre
        </button>
      }
      <button mat-button type="button" erpAtajo="H" [disabled]="ocupado()" (click)="alternarHistorial()">
        <mat-icon>history</mat-icon> {{ historial() ? 'Ocultar cambios' : 'Ver cambios' }}
      </button>
    </div>

    @if (historial(); as h) {
      <h4>Historial del cuadre</h4>
      <div class="grilla-historial contenedor-grilla">
        <ejs-grid
          erpVistaGrilla="pos-cuadre-historial"
          #vistaHistorial="vistaGrilla"
          aria-label="Historial del cuadre"
          [dataSource]="filasHistorial()"
          locale="es"
          height="100%"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowTextWrap]="true"
          [showColumnChooser]="true"
          gridLines="Both"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaHistorial"
              [filtrosActivos]="filtrosHistorial.filtros().size"
              [exportable]="true"
              (excel)="vistaHistorial.exportar('excel', filasHistorial(), 'historial-cuadre-' + sesion().id)"
              (csv)="vistaHistorial.exportar('csv', filasHistorial(), 'historial-cuadre-' + sesion().id)"
              (quitarFiltros)="filtrosHistorial.limpiar()"
            />
          </ng-template>
          <e-columns>
            <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
            <e-column field="fecha" headerText="Fecha" [width]="150">
              <ng-template #filterTemplate><erp-filtro-columna campo="fecha" tipo="texto" [filtros]="filtrosHistorial" /></ng-template>
            </e-column>
            <e-column field="usuario" headerText="Usuario" [width]="140">
              <ng-template #filterTemplate><erp-filtro-columna campo="usuario" tipo="texto" [filtros]="filtrosHistorial" /></ng-template>
            </e-column>
            <e-column field="accion" headerText="Acción" [width]="100">
              <ng-template #filterTemplate><erp-filtro-columna campo="accion" tipo="lista" [opciones]="OPCIONES_ACCION" [filtros]="filtrosHistorial" /></ng-template>
            </e-column>
            <e-column field="antes" headerText="Antes" [width]="260">
              <ng-template #filterTemplate><erp-filtro-columna campo="antes" tipo="texto" [filtros]="filtrosHistorial" /></ng-template>
            </e-column>
            <e-column field="despues" headerText="Después" [width]="260">
              <ng-template #filterTemplate><erp-filtro-columna campo="despues" tipo="texto" [filtros]="filtrosHistorial" /></ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
      @if (h.length === 0) {
        <p class="nota">Este cuadre no tiene cambios registrados.</p>
      }
    }

    <h4>{{ tituloPosteriores() }}</h4>
    @if (posteriores(); as p) {
      @if (!p.referencia) {
        <p class="nota">
          El cuadre aún no tiene registros en el historial: no hay fecha de referencia para comparar.
        </p>
      } @else {
        <p class="nota">
          {{ p.cuadreCerrado ? 'Último cierre del cuadre' : 'Último registro del cuadre' }}:
          <strong>{{ p.referencia }}</strong> · {{ p.facturas.length }} documento(s) por
          <strong>{{ pesos(p.total) }}</strong>
        </p>
        <div class="grilla-posteriores contenedor-grilla">
          <ejs-grid
            erpVistaGrilla="pos-cuadre-posteriores"
            #vistaPosteriores="vistaGrilla"
            aria-label="Facturas sincronizadas después del cuadre"
            [dataSource]="filasPosteriores()"
            locale="es"
            height="100%"
            [allowSorting]="true"
            [allowFiltering]="true"
            [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
            [allowResizing]="true"
            [showColumnChooser]="true"
            gridLines="Both"
          >
            <ng-template #toolbarTemplate>
              <erp-barra-grilla
                [vista]="vistaPosteriores"
                [filtrosActivos]="filtrosPosteriores.filtros().size"
                [exportable]="true"
                (excel)="vistaPosteriores.exportar('excel', filasPosteriores(), 'despues-cuadre-' + sesion().id)"
                (csv)="vistaPosteriores.exportar('csv', filasPosteriores(), 'despues-cuadre-' + sesion().id)"
                (quitarFiltros)="filtrosPosteriores.limpiar()"
              />
            </ng-template>
            <e-columns>
              <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
              <e-column field="tipo" headerText="Tipo" [width]="110">
                <ng-template #filterTemplate><erp-filtro-columna campo="tipo" tipo="texto" [filtros]="filtrosPosteriores" /></ng-template>
              </e-column>
              <e-column field="ref" headerText="Documento" [width]="140">
                <ng-template #filterTemplate><erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtrosPosteriores" /></ng-template>
              </e-column>
              <e-column field="creada" headerText="Creada" [width]="150">
                <ng-template #filterTemplate><erp-filtro-columna campo="creada" tipo="texto" [filtros]="filtrosPosteriores" /></ng-template>
              </e-column>
              <e-column field="sincronizada" headerText="Sincronizada" [width]="150">
                <ng-template #filterTemplate><erp-filtro-columna campo="sincronizada" tipo="texto" [filtros]="filtrosPosteriores" /></ng-template>
              </e-column>
              <e-column field="total" headerText="Valor" [width]="130" textAlign="Right" type="number">
                <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
                <ng-template #filterTemplate><erp-filtro-columna campo="total" tipo="numero" [filtros]="filtrosPosteriores" /></ng-template>
              </e-column>
            </e-columns>
          </ejs-grid>
        </div>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    h4 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0.75rem 0 0.25rem;
      font-size: 0.95rem;
    }
    .estado {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      font-weight: normal;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .estado mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .estado.cerrado {
      color: var(--mat-sys-primary);
    }
    .grilla-cuadre {
      height: 26rem;
    }
    .grilla-historial,
    .grilla-posteriores {
      height: 16rem;
    }
    input.celda-cuadre {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: inherit;
      padding: 0.2rem 0.4rem;
      font: inherit;
    }
    input.celda-cuadre:focus {
      outline: 2px solid var(--mat-sys-primary);
    }
    .aviso,
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
    }
    .aviso {
      background: var(--mat-sys-surface-container-high);
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .datos {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.15rem 1rem;
      margin: 0;
    }
    .datos dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .datos dd {
      margin: 0;
    }
    .derecha {
      text-align: right;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
    .positivo {
      color: var(--mat-sys-tertiary);
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .nota {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
  `,
})
export class CuadreCaja {
  private readonly api = inject(PosApi);
  private readonly sesionUsuario = inject(SesionService);
  private readonly dialogo = inject(MatDialog);

  readonly sesion = input.required<SesionCaja>();
  readonly informe = input<InformeCaja | null>(null);
  /** El cuadre cambió: la lista de aperturas se recarga. */
  readonly cambio = output<void>();

  protected readonly pesos = pesos;
  protected readonly OPCIONES_ACCION: OpcionFiltro[] = Object.values(ACCIONES).map((a) => ({
    valor: a,
    texto: a,
  }));

  protected readonly medios = signal<MedioCuadre[]>([]);
  protected readonly cuadre = signal<CuadreSesion | null>(null);
  protected readonly posteriores = signal<FacturasPosteriores | null>(null);
  protected readonly historial = signal<CambioCuadre[] | null>(null);
  /** Valores escritos y confirmados, por cuenta. */
  private readonly contados = signal<ReadonlyMap<number, string>>(new Map());
  /** Lo que se está escribiendo en una casilla (sin repintar la grilla en cada tecla). */
  private escrito: { id: number; valor: string } | null = null;
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);

  protected readonly filtrosCuadre = new FiltrosGrilla();
  protected readonly filtrosHistorial = new FiltrosGrilla();
  protected readonly filtrosPosteriores = new FiltrosGrilla();

  protected readonly cajaAbierta = computed(() => this.sesion().estado === 1);
  protected readonly editable = computed(
    () =>
      !this.cajaAbierta() &&
      this.cuadre() !== null &&
      !this.cuadre()!.cerrado &&
      this.sesionUsuario.tiene('integrospos.cierre.write'),
  );
  protected readonly puedeReabrir = computed(() =>
    this.sesionUsuario.tiene('integrospos.reabrirCuadre.write'),
  );

  /** Total de la caja según el sistema (base + ventas + entradas − salidas − notas). */
  protected readonly sistema = computed(() => Number(this.sesion().totalCaja));

  /** Sistema por medio: ventas y movimientos con ese medio; el efectivo, el resto de la caja. */
  private readonly sistemaPorMedio = computed(() => {
    const m = new Map<string, number>();
    const sumar = (nombre: string, v: number) => m.set(clave(nombre), (m.get(clave(nombre)) ?? 0) + v);
    for (const x of this.sesion().medios) sumar(x.medio, Number(x.valor));
    for (const es of this.informe()?.entradasSalidas ?? []) {
      sumar(es.metodo_nombre || 'Efectivo', (es.tipo === 1 ? 1 : -1) * es.monto);
    }
    let otros = 0;
    for (const [k, v] of m) if (!esEfectivo(k)) otros += v;
    const efectivo = this.medios().find((x) => esEfectivo(x.nombre));
    if (efectivo) m.set(clave(efectivo.nombre), this.sistema() - otros);
    return m;
  });

  protected readonly filas = computed<FilaCuadre[]>(() => {
    const contados = this.contados();
    const sistema = this.sistemaPorMedio();
    // Primero el efectivo y los medios con ventas o con valor guardado; luego los demás. El orden no
    // depende de lo que se está escribiendo, para que las filas no salten al digitar.
    const guardados = new Set((this.cuadre()?.medios ?? []).map((m) => m.id));
    const peso = (x: MedioCuadre) =>
      esEfectivo(x.nombre)
        ? 0
        : guardados.has(x.id) || (sistema.get(clave(x.nombre)) ?? 0) !== 0
          ? 1
          : 2;
    return [...this.medios()]
      .sort((a, b) => peso(a) - peso(b))
      .map((x) => {
        const contado = contados.get(x.id) ?? '';
        const s = sistema.get(clave(x.nombre)) ?? 0;
        const n = contado === '' ? 0 : Number(contado);
        return {
          id: x.id,
          medio: x.nombre,
          sistema: s,
          contado,
          contadoN: n,
          diferencia: contado === '' && s === 0 ? null : Math.round((n - s) * 100) / 100,
        };
      })
      .filter((f) => this.filtrosCuadre.cumple(f as unknown as Record<string, unknown>));
  });

  protected readonly totalContado = computed(() => {
    let t = 0;
    for (const v of this.contados().values()) t += v === '' ? 0 : Number(v);
    return Math.round(t * 100) / 100;
  });
  protected readonly diferencia = computed(
    () => Math.round((this.totalContado() - this.sistema()) * 100) / 100,
  );

  protected readonly filasHistorial = computed<FilaHistorial[]>(() =>
    (this.historial() ?? [])
      .map((h) => ({
        id: h.id,
        fecha: h.fecha,
        usuario: h.usuario,
        accion: ACCIONES[h.accion] ?? h.accion,
        antes: resumenEstado(h.anteriores),
        despues: resumenEstado(h.nuevos),
      }))
      .filter((f) => this.filtrosHistorial.cumple(f as unknown as Record<string, unknown>)),
  );

  protected readonly tituloPosteriores = computed(() =>
    this.posteriores()?.cuadreCerrado
      ? 'Facturas sincronizadas después del cierre del cuadre'
      : 'Facturas sincronizadas después del último registro del cuadre',
  );
  protected readonly filasPosteriores = computed<FilaPosterior[]>(() =>
    (this.posteriores()?.facturas ?? [])
      .map((f) => ({
        id: f.id,
        tipo: f.tipo,
        ref: f.ref,
        creada: f.fechaCreacion ?? '',
        sincronizada: f.sincronizada,
        total: Number(f.total),
      }))
      .filter((f) => this.filtrosPosteriores.cumple(f as unknown as Record<string, unknown>)),
  );

  /** Solo cambiar de sesión recarga (recargar la lista trae otro objeto de la misma sesión). */
  private readonly idSesion = computed(() => this.sesion().id);

  constructor() {
    effect(() => {
      const id = this.idSesion();
      untracked(() => void this.cargar(id));
    });
  }

  private async cargar(id: number): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    this.historial.set(null);
    try {
      const [medios, cuadre, posteriores] = await Promise.all([
        this.medios().length ? Promise.resolve(this.medios()) : this.api.mediosCuadre(),
        this.api.cuadre(id),
        this.api.facturasPosteriores(id),
      ]);
      this.medios.set(medios);
      this.aplicar(cuadre);
      this.posteriores.set(posteriores);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private aplicar(c: CuadreSesion): void {
    this.cuadre.set(c);
    this.escrito = null;
    this.contados.set(new Map(c.medios.map((m) => [m.id, m.valor])));
  }

  protected escribir(id: number, valor: string): void {
    this.escrito = { id, valor: valor ?? '' };
  }

  /** Pasa lo escrito en la casilla a los valores (repinta la grilla y los totales). */
  protected confirmarEscrito(): void {
    const e = this.escrito;
    if (!e) return;
    this.escrito = null;
    if ((this.contados().get(e.id) ?? '') === e.valor) return;
    const m = new Map(this.contados());
    if (e.valor === '') m.delete(e.id);
    else m.set(e.id, e.valor);
    this.contados.set(m);
  }

  /** ↑/↓ y Enter entre las casillas de «Contado»; Ctrl+S guarda. */
  protected navegar(e: KeyboardEvent): void {
    // Dentro de la casilla las teclas son de la casilla, no de la grilla de Syncfusion.
    e.stopPropagation();
    if (this.atajoGuardar(e)) return;
    if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key) || e.altKey || e.ctrlKey) return;
    e.preventDefault();
    const actual = e.target as HTMLInputElement;
    const raiz = actual.closest('.grilla-cuadre');
    const casillas = [...(raiz?.querySelectorAll<HTMLInputElement>('input.celda-cuadre') ?? [])];
    const n = casillas.indexOf(actual) + (e.key === 'ArrowUp' ? -1 : 1);
    this.confirmarEscrito();
    if (n < 0 || n >= casillas.length) return;
    // Confirmar repinta las filas: la casilla de destino se busca de nuevo cuando ya están.
    setTimeout(() => {
      const c = raiz?.querySelectorAll<HTMLInputElement>('input.celda-cuadre')[n];
      c?.focus();
      c?.select();
    });
  }

  /** Ctrl+S (Cmd+S): guarda lo escrito, también lo de la casilla con el foco. */
  protected atajoGuardar(e: KeyboardEvent): boolean {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') {
      return false;
    }
    e.preventDefault();
    e.stopPropagation();
    if (this.editable() && !this.ocupado()) void this.guardar();
    return true;
  }

  private lista(): Array<{ id: number; valor: string }> {
    this.confirmarEscrito();
    return [...this.contados()]
      .filter(([, v]) => v !== '' && Number(v) !== 0)
      .map(([id, valor]) => ({ id, valor }));
  }

  private async accion(f: () => Promise<CuadreSesion>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.aplicar(await f());
      const id = this.sesion().id;
      const [posteriores, historial] = await Promise.all([
        this.api.facturasPosteriores(id),
        this.historial() ? this.api.historialCuadre(id) : Promise.resolve(null),
      ]);
      this.posteriores.set(posteriores);
      if (historial) this.historial.set(historial);
      this.cambio.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected guardar(): Promise<void> {
    const cuadre = this.lista();
    return this.accion(() => this.api.guardarCuadre(this.sesion().id, cuadre));
  }

  protected async cerrar(): Promise<void> {
    const cuadre = this.lista();
    const ok = await confirmar(this.dialogo, {
      titulo: '¿Cerrar el cuadre?',
      mensaje: 'Se guardarán los valores actuales y el cuadre ya no se podrá editar.',
      aceptar: 'Cerrar cuadre',
      icono: 'lock',
    });
    if (ok) await this.accion(() => this.api.cerrarCuadre(this.sesion().id, cuadre));
  }

  protected async abrir(): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: '¿Abrir el cuadre?',
      mensaje: 'El cuadre se podrá editar de nuevo. Quedará registrado en el historial.',
      aceptar: 'Abrir cuadre',
      icono: 'lock_open',
    });
    if (ok) await this.accion(() => this.api.abrirCuadre(this.sesion().id));
  }

  protected async alternarHistorial(): Promise<void> {
    if (this.historial()) {
      this.historial.set(null);
      return;
    }
    this.ocupado.set(true);
    try {
      this.historial.set(await this.api.historialCuadre(this.sesion().id));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
