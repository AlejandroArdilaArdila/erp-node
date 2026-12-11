import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  GridModule,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { formatoPesos } from '../terceros/formato-tercero';
import { CargueRemisionesApi, type OpcionesRemision, type VistaCargue } from './bodega-api';
import { FichaRemisionBodega } from './remisiones-bodega';

/**
 * Bodega (EWM) · Cargar remisiones (reemplaza custom/integrosewm/src/bodega/cargar_remisiones.php):
 * se elige la plantilla de Excel llena, se revisan la fecha, el cliente (por su NIT o cédula) y
 * cada producto con su cálculo, se eligen la condición y el modo de pago y se crea la remisión de
 * salida en borrador con las líneas válidas, que se abre en el panel para revisarla y validarla.
 * Exige «Cargue de remisiones».
 *
 * Atajos: A elegir el archivo, P descargar la plantilla, G o Ctrl+S crear la remisión, O cargar
 * otro archivo.
 */
@Component({
  selector: 'erp-cargue-remisiones',
  imports: [
    Atajo,
    BarraGrilla,
    FichaRemisionBodega,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': '$event.preventDefault(); guardar()' },
  template: `
    <div class="cabecera">
      <h1><mat-icon>upload_file</mat-icon> Cargar remisiones</h1>
      <input #entrada class="oculto" type="file" accept=".xlsx" (change)="elegir(entrada)" />
      <button
        mat-stroked-button
        type="button"
        erpAtajo="A"
        [disabled]="ocupado()"
        (click)="entrada.value = ''; entrada.click()"
      >
        <mat-icon>upload_file</mat-icon> {{ archivo()?.name || 'Elegir archivo' }}
      </button>
      <button mat-button type="button" erpAtajo="P" (click)="plantilla()">
        <mat-icon>download</mat-icon> Descargar plantilla
      </button>
      @if (vista(); as v) {
        <div class="tarjetas" aria-label="Resumen del archivo">
          <div class="tarjeta">
            <span>Productos</span><strong>{{ v.validas }} de {{ v.lineas.length }}</strong>
          </div>
          <div class="tarjeta"><span>Sin IVA</span><strong>{{ pesos(v.totalSinIva) }}</strong></div>
          <div class="tarjeta"><span>IVA</span><strong>{{ pesos(v.totalIva) }}</strong></div>
          <div class="tarjeta"><span>Total</span><strong>{{ pesos(v.total) }}</strong></div>
        </div>
      }
    </div>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (creada(); as c) {
      <div class="hecho" role="status">
        <mat-icon>check_circle</mat-icon>
        Se creó la remisión {{ c.ref }} con {{ c.lineas }}
        {{ c.lineas === 1 ? 'producto' : 'productos' }}
        @if (c.omitidas) {
          ({{ c.omitidas }} {{ c.omitidas === 1 ? 'fila omitida' : 'filas omitidas' }})
        }.
        <button mat-button type="button" (click)="abierta.set(c)">Abrir</button>
        <button mat-button type="button" erpAtajo="O" (click)="otro()">Cargar otro archivo</button>
      </div>
    } @else if (vista(); as v) {
      <div class="datos">
        <div class="dato" [class.mal]="!v.fecha">
          <span>Fecha</span>
          <strong>{{ v.fecha ? fechaCorta(v.fecha) : v.fechaTexto || '—' }}</strong>
          @if (v.mensajeFecha) {
            <small>{{ v.mensajeFecha }}</small>
          }
        </div>
        <div class="dato ancho" [class.mal]="!v.tercero.id">
          <span>Cliente</span>
          <strong>{{ v.tercero.nombre ?? v.tercero.nombreArchivo }} · {{ v.tercero.documento || 'sin documento' }}</strong>
          @if (v.tercero.mensaje) {
            <small>{{ v.tercero.mensaje }}</small>
          } @else if (v.tercero.nombreArchivo && v.tercero.nombreArchivo !== v.tercero.nombre) {
            <small class="tenue">En el archivo: {{ v.tercero.nombreArchivo }}</small>
          }
        </div>
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Condición de pago</mat-label>
          <mat-select [(ngModel)]="idCondicion" required>
            @for (c of opciones().condiciones; track c.id) {
              <mat-option [value]="c.id">{{ c.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Modo de pago</mat-label>
          <mat-select [(ngModel)]="idModo">
            <mat-option [value]="null">Predeterminado</mat-option>
            @for (m of opciones().modos; track m.id) {
              <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>Ref. del cliente</mat-label>
          <input matInput maxlength="255" [(ngModel)]="refTercero" />
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic" class="nota">
          <mat-label>Nota pública</mat-label>
          <input matInput [(ngModel)]="notaPublica" />
        </mat-form-field>
        <button
          mat-flat-button
          type="button"
          erpAtajo="G"
          [disabled]="!sePuedeGuardar() || ocupado()"
          (click)="guardar()"
        >
          <mat-icon>save</mat-icon> Crear remisión
        </button>
      </div>
      @if (v.validas < v.lineas.length) {
        <div class="aviso" role="status">
          <mat-icon>warning</mat-icon>
          {{ v.lineas.length - v.validas }} de {{ v.lineas.length }} filas tienen errores y no se
          guardarán. Corrija el archivo y vuelva a elegirlo, o cree la remisión sin ellas.
        </div>
      }
      <div class="contenedor-grilla">
        <ejs-grid
          #grilla
          erpVistaGrilla="bodega-cargue-remisiones"
          #vistaG="vistaGrilla"
          [dataSource]="v.lineas"
          locale="es"
          height="100%"
          [allowSorting]="true"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaG"
              [filtrosActivos]="0"
              [exportable]="false"
              (quitarFiltros)="grilla.clearFiltering()"
            />
          </ng-template>
          <e-columns>
            <e-column field="fila" headerText="Fila" width="70" textAlign="Right" />
            <e-column field="referencia" headerText="Ref." width="130" />
            <e-column field="producto" headerText="Producto" width="230" />
            <e-column field="mensaje" headerText="Revisión" width="300">
              <ng-template #template let-f>
                @if (f.valida) {
                  <span class="ok"><mat-icon inline>check</mat-icon> Lista</span>
                } @else {
                  <span class="mal"><mat-icon inline>error</mat-icon> {{ f.mensaje }}</span>
                }
              </ng-template>
            </e-column>
            <e-column field="cantidad" headerText="Cantidad" width="100" textAlign="Right" />
            <e-column field="precio" headerText="Valor bruto" width="130" textAlign="Right">
              <ng-template #template let-f>{{ pesosSiNumero(f.precio) }}</ng-template>
            </e-column>
            <e-column field="descuento" headerText="% Desc." width="90" textAlign="Right" />
            <e-column field="iva" headerText="% IVA" width="80" textAlign="Right" />
            <e-column field="totalSinIva" headerText="Total sin IVA" width="140" textAlign="Right">
              <ng-template #template let-f>{{ pesos(f.totalSinIva) }}</ng-template>
            </e-column>
            <e-column field="totalIva" headerText="IVA" width="120" textAlign="Right">
              <ng-template #template let-f>{{ pesos(f.totalIva) }}</ng-template>
            </e-column>
            <e-column field="total" headerText="Total" width="140" textAlign="Right">
              <ng-template #template let-f>{{ pesos(f.total) }}</ng-template>
            </e-column>

          </e-columns>
        </ejs-grid>
      </div>
    } @else if (!ocupado()) {
      <p class="tenue">
        Elija la plantilla de Excel llena (.xlsx): en B1 la fecha (dd/mm/aaaa), en la fila 5 el
        cliente con su NIT o cédula en B5, y desde la fila 7 cada producto con su referencia,
        cantidad, valor bruto sin IVA, % de descuento y % de impuestos. Se crea una remisión de
        salida en borrador.
      </p>
    }

    @if (abierta(); as a) {
      <erp-panel-lateral [titulo]="a.ref" subtitulo="Remisiones de salida" (cerrar)="abierta.set(null)">
        <erp-ficha-remision
          tipo="salida"
          [id]="a.id"
          (cambiada)="abierta.set({ id: a.id, ref: $event.ref, lineas: a.lineas, omitidas: a.omitidas })"
          (eliminada)="abierta.set(null); otro()"
        />
      </erp-panel-lateral>
    }
  `,
  styles: `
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
    .oculto { display: none; }
    .tarjetas { display: flex; gap: 0.5rem; margin-left: auto; flex-wrap: wrap; }
    .tarjeta, .dato {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta span, .dato span { font-size: 0.75rem; color: var(--mat-sys-on-surface-variant); }
    .tarjeta strong { font-size: 1.1rem; text-align: right; }
    .datos { display: flex; align-items: center; flex-wrap: wrap; gap: 0.75rem; }
    .dato.ancho { min-width: 16rem; }
    .dato.mal { border-color: var(--mat-sys-error); }
    .dato small { color: var(--mat-sys-error); }
    .dato small.tenue { color: var(--mat-sys-on-surface-variant); }
    .nota { flex: 1; min-width: 14rem; }
    .error, .aviso, .hecho { display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; }
    .error, .mal { color: var(--mat-sys-error); }
    .aviso, .tenue { color: var(--mat-sys-on-surface-variant); }
    .ok { color: var(--mat-sys-primary); }
    .contenedor-grilla { flex: 1; min-height: 0; }
  `,
})
export class CargueRemisiones {
  private readonly api = inject(CargueRemisionesApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly archivo = signal<File | null>(null);
  protected readonly vista = signal<VistaCargue | null>(null);
  protected readonly opciones = signal<OpcionesRemision>({ condiciones: [], modos: [] });
  protected readonly creada = signal<{
    id: number;
    ref: string;
    lineas: number;
    omitidas: number;
  } | null>(null);
  protected readonly abierta = signal<{
    id: number;
    ref: string;
    lineas: number;
    omitidas: number;
  } | null>(null);
  protected idCondicion: number | null = null;
  protected idModo: number | null = null;
  protected refTercero = '';
  protected notaPublica = '';

  protected readonly sePuedeGuardar = computed(() => {
    const v = this.vista();
    return !!v && !!v.fecha && !!v.tercero.id && v.validas > 0;
  });
  protected readonly pesos = (v: string) => formatoPesos(v);
  protected readonly pesosSiNumero = (v: string) => (/^-?\d+(\.\d+)?$/.test(v) ? formatoPesos(v) : v);
  protected readonly fechaCorta = (f: string) => f.split('-').reverse().join('/');

  constructor() {
    inject(Syncfusion).preparar();
    void this.api
      .opciones()
      .then((o) => this.opciones.set(o))
      .catch((e: unknown) => this.error.set(mensajeDeError(e)));
  }

  protected async plantilla(): Promise<void> {
    try {
      await this.api.plantilla();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async elegir(entrada: HTMLInputElement): Promise<void> {
    const f = entrada.files?.[0];
    if (!f) return;
    this.archivo.set(f);
    this.creada.set(null);
    this.vista.set(null);
    this.error.set(null);
    this.ocupado.set(true);
    try {
      const v = await this.api.leer(f);
      this.idCondicion = v.tercero.idCondicion;
      this.idModo = v.tercero.idModo;
      this.refTercero = '';
      this.notaPublica = '';
      this.vista.set(v);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const f = this.archivo();
    const v = this.vista();
    if (!f || !v || !this.sePuedeGuardar() || this.ocupado() || this.creada()) return;
    if (!this.idCondicion) {
      this.error.set('Elija la condición de pago.');
      return;
    }
    const omitidas = v.lineas.length - v.validas;
    const seguir = await confirmar(this.dialogo, {
      titulo: 'Crear la remisión',
      mensaje:
        `Se creará una remisión de salida en borrador para ${v.tercero.nombre ?? ''} con ` +
        `${v.validas} ${v.validas === 1 ? 'producto' : 'productos'} por ${this.pesos(v.total)}.` +
        (omitidas ? ` Las ${omitidas} filas con errores no se guardan.` : ''),
      aceptar: 'Crear remisión',
    });
    if (!seguir) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.guardar(f, {
        idCondicion: this.idCondicion,
        idModo: this.idModo,
        refTercero: this.refTercero,
        notaPublica: this.notaPublica,
      });
      this.creada.set(r);
      this.abierta.set(r);
      this.aviso.open(`Remisión ${r.ref} creada.`, 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected otro(): void {
    this.creada.set(null);
    this.vista.set(null);
    this.archivo.set(null);
    this.error.set(null);
  }
}
