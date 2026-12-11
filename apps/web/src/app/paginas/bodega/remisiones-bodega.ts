import {
  ChangeDetectionStrategy,
  Component,
  computed,
  Directive,
  effect,
  inject,
  input,
  output,
  type OnInit,
  signal,
  untracked,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { FormCabeceraRemision, FormLineaRemision } from './formularios-remision';
import {
  type FichaRemision,
  type LineaRemision,
  type RemisionListado,
  RemisionesBodegaApi,
  type TipoRemision,
} from './bodega-api';

const pesos = (v: string | number): string => formatoPesos(String(v));

/**
 * Ficha de una remisión: datos, líneas con sus lotes, totales y notas. En borrador, con «Crear
 * remisiones…»: A agregar producto, M editar la cabecera, cambiar o quitar cada línea, D validar y
 * X eliminar.
 */
@Component({
  selector: 'erp-ficha-remision',
  imports: [
    Atajo,
    BarraGrilla,
    FormCabeceraRemision,
    FormLineaRemision,
    GridModule,
    MatButtonModule,
    MatIconModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (ficha(); as r) {
      @if (modo() === 'cabecera') {
        <erp-form-cabecera-remision
          [tipo]="tipo()"
          [ficha]="r"
          (guardada)="trasGuardar('Cabecera guardada.')"
          (cancelada)="modo.set('ver')"
        />
      } @else if (modo() === 'linea') {
        <erp-form-linea-remision
          [tipo]="tipo()"
          [idRemision]="r.id"
          [linea]="lineaEnEdicion()"
          (guardada)="trasGuardar(lineaEnEdicion() ? 'Línea guardada.' : 'Producto agregado.')"
          (cancelada)="modo.set('ver')"
        />
      } @else {
      @if (editable()) {
        <div class="acciones">
          <button mat-stroked-button erpAtajo="A" (click)="agregar()" [disabled]="ocupado()">
            <mat-icon>add_shopping_cart</mat-icon> Agregar producto
          </button>
          <button mat-stroked-button erpAtajo="M" (click)="modo.set('cabecera')" [disabled]="ocupado()">
            <mat-icon>edit</mat-icon> Editar
          </button>
          @if (r.lineas.length > 0) {
            <button mat-flat-button erpAtajo="D" (click)="validar(r)" [disabled]="ocupado()">
              <mat-icon>check</mat-icon> Validar
            </button>
          } @else {
            <span class="tenue">La remisión no tiene líneas: agréguelas para validarla.</span>
          }
          <button
            mat-stroked-button
            class="peligro"
            erpAtajo="X"
            (click)="eliminar(r)"
            [disabled]="ocupado()"
          >
            <mat-icon>delete</mat-icon> Eliminar
          </button>
        </div>
      }
      <dl class="datos">
        <dt>Estado</dt>
        <dd>
          {{ r.estado }}
          @if (tipo() === 'salida' && (r.despachada || r.fkStatut === 1 || r.fkStatut === 2)) {
            · {{ r.despachada ? 'Despachada por la bodega' : 'Sin despachar' }}
          }
        </dd>
        <dt>{{ tipo() === 'salida' ? 'Cliente' : 'Proveedor' }}</dt>
        <dd>
          <a [href]="'/v/terceros/' + r.idTercero" target="_blank">{{ r.tercero || '—' }}</a>
        </dd>
        <dt>{{ tipo() === 'salida' ? 'Ref. del cliente' : 'Ref. del proveedor' }}</dt>
        <dd>{{ r.refTercero || '—' }}</dd>
        <dt>Fecha</dt>
        <dd>{{ r.fecha || '—' }}</dd>
        <dt>Fecha límite</dt>
        <dd>{{ r.fechaLimite || '—' }}</dd>
        <dt>Factura</dt>
        <dd>
          @if (r.idFactura) {
            <a [href]="urlFactura(r.idFactura)" target="_blank">{{ r.factura || '#' + r.idFactura }}</a>
          } @else {
            Sin factura
          }
        </dd>
        <dt>Creada</dt>
        <dd>{{ r.creada || '—' }} · {{ r.creadoPor || '—' }}</dd>
        <dt>Validada</dt>
        <dd>{{ r.validada || '—' }}{{ r.validadaPor ? ' · ' + r.validadaPor : '' }}</dd>
        <dt>Modificada</dt>
        <dd>{{ r.modificada || '—' }}</dd>
      </dl>

      <ejs-grid
        [erpVistaGrilla]="'bodega-remision-lineas-' + tipo()"
        #vistaLineas="vistaGrilla"
        [dataSource]="r.lineas"
        locale="es"
        [allowSorting]="true"
        [allowResizing]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla [vista]="vistaLineas" [exportable]="false" (recargar)="cargar()">
            <span class="conteo">{{ conteo() }}</span>
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column field="ref" headerText="Ref." width="110" />
          <e-column field="producto" headerText="Producto" width="240" />
          <e-column field="descripcion" headerText="Descripción" width="200" [visible]="false" />
          <e-column field="lotes" headerText="Lotes" width="170">
            <ng-template #template let-l>{{ lotes(l) }}</ng-template>
          </e-column>
          <e-column field="cantidad" headerText="Cantidad" width="100" textAlign="Right" />
          <e-column field="precio" headerText="Precio" width="130" textAlign="Right">
            <ng-template #template let-l>{{ pesos(l.precio) }}</ng-template>
          </e-column>
          <e-column field="descuento" headerText="% Dto." width="80" textAlign="Right" />
          <e-column field="iva" headerText="% IVA" width="80" textAlign="Right" />
          <e-column field="totalSinIva" headerText="Total sin IVA" width="140" textAlign="Right">
            <ng-template #template let-l>{{ pesos(l.totalSinIva) }}</ng-template>
          </e-column>
          <e-column field="total" headerText="Total" width="140" textAlign="Right">
            <ng-template #template let-l>{{ pesos(l.total) }}</ng-template>
          </e-column>
          @if (editable()) {
            <e-column headerText="" width="96" textAlign="Center">
              <ng-template #template let-l>
                <button
                  mat-icon-button
                  type="button"
                  [attr.aria-label]="'Cambiar ' + l.producto"
                  (click)="cambiarLinea(l)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>edit</mat-icon>
                </button>
                <button
                  mat-icon-button
                  type="button"
                  class="peligro"
                  [attr.aria-label]="'Quitar ' + l.producto"
                  (click)="quitarLinea(l)"
                  [disabled]="ocupado()"
                >
                  <mat-icon>delete</mat-icon>
                </button>
              </ng-template>
            </e-column>
          }
        </e-columns>
      </ejs-grid>

      <div class="totales">
        <span>Sin IVA</span><strong>{{ pesos(r.totalSinIva) }}</strong> <span>IVA</span
        ><strong>{{ pesos(r.iva) }}</strong>
        @if (r.impoconsumo !== '0') {
          <span>Impoconsumo</span><strong>{{ pesos(r.impoconsumo) }}</strong>
        }
        <span>Total</span><strong>{{ pesos(r.total) }}</strong>
      </div>

      @if (r.notaPublica || r.notaPrivada) {
        <dl class="datos notas">
          @if (r.notaPublica) {
            <dt>Nota pública</dt>
            <dd>{{ r.notaPublica }}</dd>
          }
          @if (r.notaPrivada) {
            <dt>Nota privada</dt>
            <dd>{{ r.notaPrivada }}</dd>
          }
        </dl>
      }
      }
    } @else if (!error()) {
      <p class="aviso">Cargando…</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .datos {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 0;
    }
    dt {
      color: var(--mat-sys-on-surface-variant);
    }
    dd {
      margin: 0;
      white-space: pre-line;
    }
    .totales {
      display: grid;
      grid-template-columns: max-content max-content;
      justify-content: end;
      gap: 0.25rem 1rem;
      text-align: right;
    }
    .conteo {
      font-weight: 500;
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class FichaRemisionBodega {
  private readonly api = inject(RemisionesBodegaApi);

  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly tipo = input.required<TipoRemision>();
  readonly id = input.required<number>();
  /** Se validó o se cambió: la grilla recarga. */
  readonly cambiada = output<{ ref: string }>();
  /** Se eliminó: la grilla recarga y el panel se cierra. */
  readonly eliminada = output<void>();

  protected readonly ocupado = signal(false);
  protected readonly modo = signal<'ver' | 'cabecera' | 'linea'>('ver');
  protected readonly lineaEnEdicion = signal<LineaRemision | null>(null);
  protected readonly ficha = signal<FichaRemision | null>(null);
  protected readonly editable = computed(() => {
    const r = this.ficha();
    return !!r && r.puedeCambiar && r.fkStatut === 0;
  });
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = pesos;
  protected readonly conteo = computed(() => {
    const n = this.ficha()?.lineas.filter((l) => !l.esServicio).length ?? 0;
    return `${n} ${n === 1 ? 'producto' : 'productos'} en esta remisión`;
  });

  constructor() {
    effect(() => {
      this.tipo();
      this.id();
      untracked(() => {
        this.modo.set('ver');
        void this.cargar();
      });
    });
  }

  protected async cargar(): Promise<void> {
    this.error.set(null);
    try {
      this.ficha.set(await this.api.ficha(this.tipo(), this.id()));
    } catch (e) {
      this.ficha.set(null);
      this.error.set(mensajeDeError(e));
    }
  }

  protected async validar(r: FichaRemision): Promise<void> {
    const provisional = /^\(?PROV/i.test(r.ref);
    const ok = await confirmar(this.dialogo, {
      titulo: 'Validar la remisión',
      mensaje: `${r.ref} ${provisional ? 'toma su número definitivo' : 'conserva su número'} y queda validada, lista para facturar.`,
      aceptar: 'Validar',
      icono: 'check',
    });
    if (!ok) return;
    await this.accion(async () => {
      const res = await this.api.validar(this.tipo(), r.id);
      this.aviso.open(res.mensaje, 'Cerrar', { duration: 5000 });
      this.cambiada.emit({ ref: res.ref });
      await this.cargar();
    });
  }

  protected async eliminar(r: FichaRemision): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar la remisión',
      mensaje: `Se elimina ${r.ref} con sus líneas. No se puede deshacer.`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    await this.accion(async () => {
      const res = await this.api.eliminar(this.tipo(), r.id);
      this.aviso.open(res.mensaje, 'Cerrar', { duration: 5000 });
      this.eliminada.emit();
    });
  }

  protected agregar(): void {
    this.lineaEnEdicion.set(null);
    this.modo.set('linea');
  }

  protected cambiarLinea(l: LineaRemision): void {
    this.lineaEnEdicion.set(l);
    this.modo.set('linea');
  }

  protected async quitarLinea(l: LineaRemision): Promise<void> {
    const r = this.ficha();
    if (!r) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Quitar la línea',
      mensaje: `Se quita ${l.ref ? l.ref + ' · ' : ''}${l.producto} (${l.cantidad}) de ${r.ref}.`,
      aceptar: 'Quitar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    await this.accion(async () => {
      await this.api.eliminarLinea(this.tipo(), r.id, l.id);
      this.aviso.open('Línea quitada.', 'Cerrar', { duration: 4000 });
      this.cambiada.emit({ ref: r.ref });
      await this.cargar();
    });
  }

  protected async trasGuardar(mensaje: string): Promise<void> {
    this.modo.set('ver');
    this.lineaEnEdicion.set(null);
    this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
    await this.cargar();
    const r = this.ficha();
    if (r) this.cambiada.emit({ ref: r.ref });
  }

  private async accion(trabajo: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await trabajo();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected urlFactura(id: number): string {
    return this.tipo() === 'salida' ? `/v/facturas/${id}` : `/v/facturas-proveedor/${id}`;
  }

  protected lotes(l: LineaRemision): string {
    return l.lotes.map((x) => `${x.lote} (${x.cantidad})`).join(', ');
  }
}

const PLANTILLA = `
  <header class="cabecera">
    <h1><mat-icon>{{ icono }}</mat-icon> {{ titulo }}</h1>
    <mat-form-field class="fecha" subscriptSizing="dynamic">
      <mat-label>Desde</mat-label>
      <input
        matInput
        erpAtajo="D"
        type="date"
        [ngModel]="desde()"
        (ngModelChange)="desde.set($event)"
        (keydown.enter)="cargar()"
      />
    </mat-form-field>
    <mat-form-field class="fecha" subscriptSizing="dynamic">
      <mat-label>Hasta</mat-label>
      <input
        matInput
        erpAtajo="H"
        type="date"
        [ngModel]="hasta()"
        (ngModelChange)="hasta.set($event)"
        (keydown.enter)="cargar()"
      />
    </mat-form-field>
    <button mat-flat-button type="button" erpAtajo="B" [disabled]="ocupado()" (click)="cargar()">
      <mat-icon>search</mat-icon> Consultar
    </button>
    @if (puedeCrear()) {
      <button mat-stroked-button type="button" erpAtajo="N" (click)="nuevo()">
        <mat-icon>add</mat-icon> Nueva remisión
      </button>
    }
    <div class="tarjetas" aria-label="Resumen de remisiones">
      <div class="tarjeta"><span>Remisiones</span><strong>{{ totales().cantidad | number }}</strong></div>
      @if (tipo === 'salida') {
        <div class="tarjeta"><span>Sin despachar</span><strong>{{ sinDespachar() | number }}</strong></div>
      }
      <div class="tarjeta"><span>Sin IVA</span><strong>{{ pesos(totales().totalSinIva) }}</strong></div>
      <div class="tarjeta"><span>IVA</span><strong>{{ pesos(totales().iva) }}</strong></div>
      <div class="tarjeta"><span>Total</span><strong>{{ pesos(totales().total) }}</strong></div>
    </div>
  </header>
  @if (error(); as e) {
    <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
  }
  @if (truncado()) {
    <div class="aviso" role="status">
      <mat-icon>info</mat-icon> Se muestran las {{ filas().length | number }} más recientes del
      rango: acorte las fechas para ver el resto.
    </div>
  }
  <div class="contenedor-grilla" [class.cargando]="ocupado()">
    <ejs-grid
      #grilla
      [erpVistaGrilla]="'bodega-remisiones-' + tipo"
      #vista="vistaGrilla"
      [dataSource]="filas()"
      locale="es"
      height="100%"
      [allowSorting]="true"
      [allowFiltering]="true"
      [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
      [allowResizing]="true"
      [showColumnChooser]="true"
      gridLines="Both"
      [enableHover]="true"
      [urlFila]="sinVentana"
      (clicFila)="abrir($event)"
    >
      <ng-template #toolbarTemplate>
        <erp-barra-grilla
          [vista]="vista"
          [filtrosActivos]="0"
          [exportable]="puedeExportar()"
          [ocupado]="ocupado()"
          (recargar)="cargar()"
          (quitarFiltros)="grilla.clearFiltering()"
        >
        </erp-barra-grilla>
      </ng-template>
      <e-columns>
        <e-column field="ref" headerText="Ref." width="140" />
        <e-column field="refTercero" [headerText]="tipo === 'salida' ? 'Ref. cliente' : 'Ref. proveedor'" width="130" />
        <e-column field="tercero" [headerText]="tipo === 'salida' ? 'Cliente' : 'Proveedor'" width="230" />
        <e-column field="fecha" headerText="Fecha" width="110" />
        <e-column field="fechaLimite" headerText="Fecha límite" width="120" [visible]="false" />
        <e-column field="estado" headerText="Estado" width="170" />
        @if (tipo === 'salida') {
          <e-column field="despachoTexto" headerText="Bodega" width="120" />
        }
        <e-column field="factura" headerText="Factura" width="150" />
        <e-column field="totalSinIva" headerText="Total sin IVA" width="140" textAlign="Right">
          <ng-template #template let-f>{{ pesos(f.totalSinIva) }}</ng-template>
        </e-column>
        <e-column field="iva" headerText="IVA" width="120" textAlign="Right">
          <ng-template #template let-f>{{ pesos(f.iva) }}</ng-template>
        </e-column>
        <e-column field="impoconsumo" headerText="Impoconsumo" width="130" textAlign="Right" [visible]="false">
          <ng-template #template let-f>{{ pesos(f.impoconsumo) }}</ng-template>
        </e-column>
        <e-column field="total" headerText="Total" width="140" textAlign="Right">
          <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
        </e-column>
        <e-column field="creadoPor" headerText="Creada por" width="160" />
      </e-columns>
    </ejs-grid>
  </div>

  @if (creando()) {
    <erp-panel-lateral
      [titulo]="tipo === 'salida' ? 'Nueva remisión de salida' : 'Nueva remisión de entrada'"
      [subtitulo]="titulo"
      (cerrar)="creando.set(false)"
    >
      <erp-form-cabecera-remision [tipo]="tipo" (guardada)="creada($event)" />
    </erp-panel-lateral>
  }
  @if (abierta(); as a) {
    <erp-panel-lateral
      [titulo]="a.ref + (a.tercero ? ' · ' + a.tercero : '')"
      [subtitulo]="titulo"
      (cerrar)="abierta.set(null)"
    >
      <erp-ficha-remision
        [tipo]="tipo"
        [id]="a.id"
        (cambiada)="abierta.set({ id: a.id, ref: $event.ref, tercero: a.tercero }); cargar()"
        (eliminada)="abierta.set(null); cargar()"
      />
    </erp-panel-lateral>
  }
`;

const ESTILOS = `
  :host {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
    min-height: 24rem;
  }
  .cabecera { display: flex; align-items: center; flex-wrap: wrap; gap: 0.75rem; }
  h1 { display: flex; align-items: center; gap: 0.5rem; margin: 0; font-size: 1.5rem; }
  h1 mat-icon { color: var(--mat-sys-primary); }
  .fecha { width: 10rem; }
  .tarjetas { display: flex; gap: 0.5rem; margin-left: auto; flex-wrap: wrap; }
  .tarjeta {
    display: flex;
    flex-direction: column;
    padding: 0.35rem 0.75rem;
    min-width: 6rem;
    border: 1px solid var(--mat-sys-outline-variant);
    background: var(--mat-sys-surface-container-low);
  }
  .tarjeta span { font-size: 0.75rem; color: var(--mat-sys-on-surface-variant); }
  .tarjeta strong { font-size: 1.1rem; text-align: right; }
  .error, .aviso { display: flex; align-items: center; gap: 0.4rem; }
  .error { color: var(--mat-sys-error); }
  .aviso { color: var(--mat-sys-on-surface-variant); }
  .contenedor-grilla { flex: 1; min-height: 0; }
  .contenedor-grilla.cargando { opacity: 0.6; }
`;

const IMPORTS = [
  Atajo,
  BarraGrilla,
  ClicFila,
  DecimalPipe,
  FichaRemisionBodega,
  FormCabeceraRemision,
  FormsModule,
  GridModule,
  MatButtonModule,
  MatFormFieldModule,
  MatIconModule,
  MatInputModule,
  PanelLateral,
  VistaGrilla,
];

type FilaRemision = RemisionListado & { despachoTexto: string };

/**
 * Bodega (EWM) · Remisiones (reemplaza custom/integrosewm/src/remisiones/list.php y
 * src/remisionesFourn/list.php): remisiones del rango de fechas (por defecto, el mes actual)
 * con sus totales; clic o Enter abre la ficha en el panel. Ver exige «Ver remisiones de
 * salida/entrada»; exportar, «Exportar remisiones…»; crear y editar, «Crear remisiones…».
 *
 * Atajos: D desde, H hasta, B consultar (también Enter en las fechas), N nueva remisión.
 */
@Directive()
abstract class RemisionesBodegaBase implements OnInit {
  private readonly api = inject(RemisionesBodegaApi);

  abstract readonly tipo: TipoRemision;
  abstract readonly titulo: string;
  abstract readonly icono: string;

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly desde = signal('');
  protected readonly hasta = signal('');
  protected readonly filas = signal<FilaRemision[]>([]);
  protected readonly truncado = signal(false);
  protected readonly puedeExportar = signal(false);
  protected readonly puedeCrear = signal(false);
  protected readonly creando = signal(false);
  protected readonly totales = signal({
    cantidad: 0,
    totalSinIva: '0',
    iva: '0',
    impoconsumo: '0',
    total: '0',
  });
  protected readonly sinDespachar = computed(
    () => this.filas().filter((f) => !f.despachada && (f.fkStatut === 1 || f.fkStatut === 2)).length,
  );
  protected readonly abierta = signal<{ id: number; ref: string; tercero: string } | null>(null);
  protected readonly pesos = pesos;
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.listado(this.tipo, this.desde(), this.hasta());
      this.desde.set(r.desde);
      this.hasta.set(r.hasta);
      this.filas.set(
        r.remisiones.map((f) => ({
          ...f,
          despachoTexto: f.despachada
            ? 'Despachada'
            : f.fkStatut === 1 || f.fkStatut === 2
              ? 'Sin despachar'
              : '',
        })),
      );
      this.totales.set(r.totales);
      this.truncado.set(r.truncado);
      this.puedeExportar.set(r.puedeExportar);
      this.puedeCrear.set(r.puedeCrear);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected nuevo(): void {
    this.abierta.set(null);
    this.creando.set(true);
  }

  /** El borrador nuevo se abre en el panel para agregarle productos. */
  protected creada(r: { id: number; ref: string }): void {
    this.creando.set(false);
    this.abierta.set({ id: r.id, ref: r.ref, tercero: '' });
    void this.cargar();
  }

  protected abrir(e: RecordClickEventArgs): void {
    const f = e.rowData as FilaRemision | undefined;
    if (f) this.abierta.set({ id: f.id, ref: f.ref, tercero: f.tercero });
  }
}

@Component({
  selector: 'erp-remisiones-salida-bodega',
  imports: IMPORTS,
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: PLANTILLA,
  styles: ESTILOS,
})
export class RemisionesSalidaBodega extends RemisionesBodegaBase {
  readonly tipo: TipoRemision = 'salida';
  readonly titulo = 'Remisiones de salida';
  readonly icono = 'output';
}

@Component({
  selector: 'erp-remisiones-entrada-bodega',
  imports: IMPORTS,
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: PLANTILLA,
  styles: ESTILOS,
})
export class RemisionesEntradaBodega extends RemisionesBodegaBase {
  readonly tipo: TipoRemision = 'entrada';
  readonly titulo = 'Remisiones de entrada';
  readonly icono = 'input';
}
