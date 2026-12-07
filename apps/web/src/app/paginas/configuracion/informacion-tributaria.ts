import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  FilterService,
  GridModule,
  PageService,
  type RecordClickEventArgs,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type CampoTributario,
  datosDeFormulario,
  faltante,
  type FilaTributaria,
  filtrar,
  SECCIONES_TRIBUTARIAS,
  type SeccionTributariaDef,
} from './informacion-tributaria-secciones';
import { type PantallaTributaria, TributariaApi } from './tributaria-api';

/** Registro abierto en el panel: id null = nuevo. */
interface Edicion {
  def: SeccionTributariaDef;
  id: number | null;
  titulo: string;
  valores: Record<string, string>;
}

/**
 * Fila de la grilla de una sección: `t<i>` el texto de la columna i (como se muestra) y, en las
 * columnas numéricas, `n<i>` su número (para ordenar y filtrar; null si no es un número).
 */
type FilaGrilla = Record<string, string | number | null> & { original: FilaTributaria };

/** Texto con formato es-CO ("1.234,5") → número; null si no lo es. */
function aNumero(t: string): number | null {
  const limpio = t
    .replace(/\./g, '')
    .replace(',', '.')
    .replace(/[^\d.-]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(limpio)) return null;
  return Number(limpio);
}

/**
 * Información tributaria (reemplaza integros_global_conf_tributaria.php): periodicidad de IVA e
 * ICA, UVT, salario mínimo, actividades económicas, actividades ICA, conceptos de retención y
 * ReteICA por ciudad. Cada sección es una grilla (filtro por columna, ordenar, vista configurable,
 * exportar); clic o Enter en una fila → el panel para editarla. Atajos: P, U, S, C, I, R, T cambian
 * de sección; N nuevo; B buscar; G ir a la grilla y ↑/↓ entre filas; F filtrar. C y T son de las
 * secciones, así que Columnas y Vista de la barra de la grilla quedan sin letra (clic). En el
 * panel: G guardar (o Ctrl+S), E eliminar, Esc cerrar.
 */
@Component({
  selector: 'erp-informacion-tributaria',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    InputMoneda,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="secciones">
      <mat-button-toggle-group
        [value]="seccion()"
        (change)="cambiarSeccion($event.value)"
        aria-label="Sección"
        hideSingleSelectionIndicator
      >
        <mat-button-toggle value="periodicidad" erpAtajo="P">Periodicidad</mat-button-toggle>
        @for (s of secciones; track s.clave) {
          <mat-button-toggle [value]="s.clave" [erpAtajo]="s.atajo">{{
            s.titulo
          }}</mat-button-toggle>
        }
      </mat-button-toggle-group>
    </nav>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (p(); as p) {
      @if (seccion() === 'periodicidad') {
        <section class="periodicidad">
          <p class="descripcion">
            Cada cuánto se declaran el IVA y el ICA. Define los periodos de las retenciones que le
            practicaron a la empresa.
          </p>
          <div class="fila-campos">
            <mat-form-field>
              <mat-label>Periodicidad IVA</mat-label>
              <mat-select [(ngModel)]="iva" erpAtajo="V">
                <mat-option value="1">Bimestral</mat-option>
                <mat-option value="2">Cuatrimestral</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Periodicidad ICA</mat-label>
              <mat-select [(ngModel)]="ica" erpAtajo="A">
                <mat-option value="1">Bimestral</mat-option>
                <mat-option value="2">Anual</mat-option>
              </mat-select>
            </mat-form-field>
          </div>
          <button
            mat-flat-button
            erpAtajo="G"
            [disabled]="ocupado() || (iva === p.periodicidad.iva && ica === p.periodicidad.ica)"
            (click)="guardarPeriodicidad()"
          >
            <mat-icon>save</mat-icon> Guardar
          </button>
        </section>
      } @else if (def(); as d) {
        <section class="seccion">
          <div class="barra">
            <p class="descripcion">{{ d.descripcion }}</p>
            @if (d.clave === 'retenciones') {
              <span class="uvt" [class.sin-uvt]="!p.uvtActual">
                UVT {{ p.anioActual }}:
                {{ p.uvtActual ? p.uvtActual.toLocaleString('es-CO') : 'sin definir' }}
              </span>
            }
            <mat-form-field class="buscar" subscriptSizing="dynamic">
              <mat-icon matPrefix>search</mat-icon>
              <input matInput placeholder="Buscar" erpAtajo="B" [(ngModel)]="buscar" />
            </mat-form-field>
            <button mat-flat-button erpAtajo="N" (click)="nuevo(d)">
              <mat-icon>add</mat-icon> Nuevo
            </button>
          </div>
          @for (sec of [d]; track sec.clave) {
            <div class="contenedor-grilla">
              <ejs-grid
                [erpVistaGrilla]="'informacion-tributaria-' + sec.clave"
                #vista="vistaGrilla"
                [dataSource]="filasGrilla()"
                locale="es"
                height="100%"
                [allowPaging]="true"
                [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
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
                (clicFila)="abrirFila(sec, $event)"
              >
                <ng-template #toolbarTemplate>
                  <erp-barra-grilla
                    [vista]="vista"
                    [filtrosActivos]="filtros.filtros().size"
                    [exportable]="true"
                    (excel)="exportar(vista, sec, 'excel')"
                    (csv)="exportar(vista, sec, 'csv')"
                    (recargar)="recargar()"
                    (quitarFiltros)="filtros.limpiar()"
                  />
                </ng-template>
                <e-columns>
                  @for (c of sec.columnas; track c.etiqueta; let i = $index) {
                    @if (c.derecha) {
                      <e-column
                        [field]="'n' + i"
                        [headerText]="c.etiqueta"
                        width="150"
                        textAlign="Right"
                        type="number"
                      >
                        <ng-template #template let-f>{{ f['t' + i] }}</ng-template>
                        <ng-template #filterTemplate>
                          <erp-filtro-columna [campo]="'n' + i" tipo="numero" [filtros]="filtros" />
                        </ng-template>
                      </e-column>
                    } @else {
                      <e-column [field]="'t' + i" [headerText]="c.etiqueta" width="220">
                        <ng-template #filterTemplate>
                          <erp-filtro-columna [campo]="'t' + i" tipo="texto" [filtros]="filtros" />
                        </ng-template>
                      </e-column>
                    }
                  }
                </e-columns>
              </ejs-grid>
            </div>
          }
          <span class="conteo">{{ filasGrilla().length }} de {{ d.filas(p).length }}</span>
        </section>
      }
    } @else if (!error()) {
      <p class="cargando">Cargando…</p>
    }

    @if (edicion(); as e) {
      <erp-panel-lateral
        [titulo]="e.titulo"
        [subtitulo]="e.def.titulo"
        (cerrar)="edicion.set(null)"
      >
        <form class="formulario" (ngSubmit)="guardar()" (keydown.control.s)="atajoGuardar($event)">
          @if (errorPanel(); as m) {
            <div class="error" role="alert"><mat-icon>error</mat-icon> {{ m }}</div>
          }
          @for (c of e.def.campos; track c.clave; let primero = $first) {
            <mat-form-field>
              <mat-label>{{ c.etiqueta }}</mat-label>
              @switch (c.tipo) {
                @case ('moneda') {
                  <input
                    matInput
                    erpMoneda
                    [name]="c.clave"
                    [required]="c.requerido"
                    [(ngModel)]="e.valores[c.clave]"
                    [attr.data-primero]="primero ? '' : null"
                  />
                }
                @case ('lista') {
                  <mat-select [name]="c.clave" [(ngModel)]="e.valores[c.clave]">
                    @for (o of opciones(c); track o.valor) {
                      <mat-option [value]="'' + o.valor">{{ o.texto }}</mat-option>
                    }
                  </mat-select>
                }
                @case ('cuenta') {
                  <input
                    matInput
                    [name]="c.clave"
                    [required]="c.requerido"
                    [(ngModel)]="e.valores[c.clave]"
                    (ngModelChange)="buscarCuenta($event)"
                    [matAutocomplete]="puc"
                    inputmode="numeric"
                    [attr.data-primero]="primero ? '' : null"
                  />
                  <mat-autocomplete #puc="matAutocomplete">
                    @for (x of cuentas(); track x.codigo) {
                      <mat-option [value]="x.codigo">{{ x.codigo }} · {{ x.nombre }}</mat-option>
                    }
                  </mat-autocomplete>
                }
                @case ('ciudad') {
                  <input
                    matInput
                    [name]="c.clave + '-texto'"
                    [required]="c.requerido"
                    [ngModel]="ciudadTexto()"
                    (ngModelChange)="buscarCiudad($event)"
                    [matAutocomplete]="ciu"
                    [attr.data-primero]="primero ? '' : null"
                  />
                  <mat-autocomplete
                    #ciu="matAutocomplete"
                    (optionSelected)="elegirCiudad(e, c, $event.option.value)"
                  >
                    @for (x of ciudades(); track x.id) {
                      <mat-option [value]="x">{{ x.nombre }}</mat-option>
                    }
                  </mat-autocomplete>
                }
                @default {
                  <input
                    matInput
                    [name]="c.clave"
                    [required]="c.requerido"
                    [(ngModel)]="e.valores[c.clave]"
                    [inputMode]="c.tipo === 'texto' ? 'text' : 'decimal'"
                    [class.derecha]="c.tipo !== 'texto'"
                    [attr.data-primero]="primero ? '' : null"
                  />
                }
              }
              @if (c.ayuda) {
                <mat-hint>{{ c.ayuda }}</mat-hint>
              }
            </mat-form-field>
          }
          <div class="acciones">
            @if (e.id !== null) {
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
            <span class="espacio"></span>
            <button mat-button type="button" (click)="edicion.set(null)">Cancelar</button>
            <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
          <p class="teclas">G o Ctrl+S guardar · E eliminar · Esc cerrar</p>
        </form>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .secciones {
      overflow-x: auto;
    }
    .descripcion {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      flex: 1;
      min-width: 16rem;
    }
    .periodicidad {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      align-items: flex-start;
    }
    .fila-campos {
      display: flex;
      gap: 1rem;
      flex-wrap: wrap;
    }
    .barra {
      display: flex;
      align-items: center;
      gap: 1rem;
      flex-wrap: wrap;
      margin-bottom: 0.75rem;
    }
    .buscar {
      width: 16rem;
    }
    .uvt {
      padding: 0.25rem 0.6rem;
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
      white-space: nowrap;
    }
    .uvt.sin-uvt {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor-grilla {
      height: calc(100dvh - 22rem);
      min-height: 20rem;
    }
    ejs-grid ::ng-deep .e-row {
      cursor: pointer;
    }
    .conteo {
      display: block;
      margin-top: 0.4rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .formulario input.derecha {
      text-align: right;
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin-top: 0.5rem;
    }
    .espacio {
      flex: 1;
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
export class InformacionTributaria implements OnInit {
  private readonly api = inject(TributariaApi);
  private readonly dialogo = inject(MatDialog);

  protected readonly secciones = SECCIONES_TRIBUTARIAS;
  protected readonly p = signal<PantallaTributaria | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly seccion = signal<string>('periodicidad');
  protected readonly edicion = signal<Edicion | null>(null);
  protected readonly cuentas = signal<Array<{ codigo: string; nombre: string }>>([]);
  protected readonly ciudades = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly ciudadTexto = signal('');
  private readonly buscarTexto = signal('');
  protected readonly filtros = new FiltrosGrilla();
  /** Las filas no tienen ventana propia: Ctrl+Enter y doble clic abren el panel. */
  protected readonly sinVentana = (): string | null => null;
  protected iva = '1';
  protected ica = '1';

  protected get buscar(): string {
    return this.buscarTexto();
  }
  protected set buscar(v: string) {
    this.buscarTexto.set(v);
  }

  protected readonly def = computed(
    () => this.secciones.find((s) => s.clave === this.seccion()) ?? null,
  );
  protected readonly visibles = computed(() => {
    const d = this.def();
    const p = this.p();
    return d && p ? filtrar(d, d.filas(p), this.buscarTexto()) : [];
  });

  /** Lo buscado y los filtros de las columnas, con los textos y números de cada columna. */
  protected readonly filasGrilla = computed<FilaGrilla[]>(() => {
    const d = this.def();
    if (!d) return [];
    return this.visibles()
      .map((f) => {
        const fila: FilaGrilla = { original: f } as FilaGrilla;
        d.columnas.forEach((c, i) => {
          const t = c.valor(f);
          fila[`t${i}`] = t;
          if (c.derecha) fila[`n${i}`] = aNumero(t);
        });
        return fila;
      })
      .filter((f) => this.filtros.cumple(f));
  });

  async ngOnInit(): Promise<void> {
    try {
      this.aplicar(await this.api.pantalla());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private aplicar(p: PantallaTributaria): void {
    this.p.set(p);
    this.iva = p.periodicidad.iva;
    this.ica = p.periodicidad.ica;
  }

  protected cambiarSeccion(s: string): void {
    this.seccion.set(s);
    this.buscarTexto.set('');
    this.filtros.limpiar();
  }

  protected async recargar(): Promise<void> {
    this.error.set(null);
    try {
      this.aplicar(await this.api.pantalla());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected abrirFila(d: SeccionTributariaDef, e: RecordClickEventArgs): void {
    const f = (e.rowData as FilaGrilla | undefined)?.original;
    if (f) this.abrir(d, f);
  }

  /** Exporta lo filtrado con los textos de las columnas (los números, como número). */
  protected exportar(vista: VistaGrilla, d: SeccionTributariaDef, formato: 'excel' | 'csv'): void {
    void vista.exportar(
      formato,
      this.filasGrilla().map(({ original: _o, ...f }) => f),
      `informacion-tributaria-${d.clave}`,
    );
  }

  protected opciones(c: CampoTributario) {
    const p = this.p();
    return p && c.opciones ? c.opciones(p) : [];
  }

  protected async guardarPeriodicidad(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.aplicar(await this.api.periodicidad(this.iva, this.ica));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected nuevo(d: SeccionTributariaDef): void {
    const p = this.p();
    if (!p) return;
    this.abrirEdicion({
      def: d,
      id: null,
      titulo: `Nuevo: ${d.singular}`,
      valores: d.formulario(null, p),
    });
  }

  protected abrir(d: SeccionTributariaDef, f: FilaTributaria): void {
    const p = this.p();
    if (!p) return;
    this.abrirEdicion({ def: d, id: f.id, titulo: d.nombre(f), valores: d.formulario(f, p) });
    this.ciudadTexto.set(typeof f['ciudad'] === 'string' ? f['ciudad'] : '');
  }

  private abrirEdicion(e: Edicion): void {
    this.errorPanel.set(null);
    this.cuentas.set([]);
    this.ciudades.set([]);
    this.ciudadTexto.set('');
    this.edicion.set(e);
    // Foco en el primer campo del panel.
    setTimeout(() =>
      document.querySelector<HTMLElement>('erp-panel-lateral [data-primero]')?.focus(),
    );
  }

  protected async buscarCuenta(q: string): Promise<void> {
    const texto = (q ?? '').trim();
    if (texto.length < 2) {
      this.cuentas.set([]);
      return;
    }
    try {
      this.cuentas.set(await this.api.cuentas(texto));
    } catch {
      this.cuentas.set([]);
    }
  }

  protected async buscarCiudad(q: string | { id: number; nombre: string }): Promise<void> {
    if (typeof q !== 'string') return;
    this.ciudadTexto.set(q);
    const e = this.edicion();
    if (e) e.valores['idCiudad'] = '';
    if (q.trim().length < 2) {
      this.ciudades.set([]);
      return;
    }
    try {
      this.ciudades.set(await this.api.ciudades(q.trim()));
    } catch {
      this.ciudades.set([]);
    }
  }

  protected elegirCiudad(e: Edicion, c: CampoTributario, x: { id: number; nombre: string }): void {
    e.valores[c.clave] = String(x.id);
    this.ciudadTexto.set(x.nombre);
  }

  protected atajoGuardar(ev: Event): void {
    ev.preventDefault();
    void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const e = this.edicion();
    if (!e || this.ocupado()) return;
    const falta = faltante(e.def.campos, e.valores);
    if (falta) {
      this.errorPanel.set(`Falta: ${falta.etiqueta}.`);
      return;
    }
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      this.aplicar(
        await this.api.guardar(e.def.clave, e.id, datosDeFormulario(e.def.campos, e.valores)),
      );
      this.edicion.set(null);
    } catch (err) {
      this.errorPanel.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async eliminar(): Promise<void> {
    const e = this.edicion();
    if (!e || e.id === null) return;
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar ${e.def.singular}`,
      mensaje: `¿Eliminar «${e.titulo}»? Queda registrado en la auditoría.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.errorPanel.set(null);
    try {
      this.aplicar(await this.api.borrar(e.def.clave, e.id));
      this.edicion.set(null);
    } catch (err) {
      this.errorPanel.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }
}
