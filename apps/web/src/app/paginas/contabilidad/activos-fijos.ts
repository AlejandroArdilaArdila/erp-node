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
import { MatCheckboxModule } from '@angular/material/checkbox';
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
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { InputMoneda } from '../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type ActivoFijoFila,
  ActivosFijosApi,
  type CatalogosActivoFijo,
  type CuotaActivo,
  type EntradaActivoFijo,
  type FichaActivoFijo,
  METODOS_ACTIVO,
  type MetodoActivo,
} from './activos-fijos-api';
import { pesosLibro } from './contabilidad-api';

/** Formulario del panel (texto en los campos; id null = activo nuevo). */
interface Formulario {
  id: number | null;
  ref: string;
  label: string;
  descripcion: string;
  fechaIngreso: string;
  vidaUtil: string;
  valor: string;
  salvamento: string;
  idResponsable: number | null;
  idCentroCosto: number | null;
  cuentaActivo: string;
  cuentaDepAcumulada: string;
  cuentaGasto: string;
  esVehiculo: boolean;
  idVehiculo: number | null;
  esInmueble: boolean;
  idInmueble: number | null;
  aplicaPoliza: boolean;
  idPoliza: number | null;
  esMaquinaria: boolean;
  esComputo: boolean;
  metodo: MetodoActivo;
  capacidad: string;
  unidad: string;
  fechaInicioDeprec: string;
  activo: boolean;
}
type CampoCuenta = 'cuentaActivo' | 'cuentaDepAcumulada' | 'cuentaGasto';

const vacio = (): Formulario => ({
  id: null,
  ref: '',
  label: '',
  descripcion: '',
  fechaIngreso: '',
  vidaUtil: '',
  valor: '',
  salvamento: '0',
  idResponsable: null,
  idCentroCosto: null,
  cuentaActivo: '',
  cuentaDepAcumulada: '',
  cuentaGasto: '',
  esVehiculo: false,
  idVehiculo: null,
  esInmueble: false,
  idInmueble: null,
  aplicaPoliza: false,
  idPoliza: null,
  esMaquinaria: false,
  esComputo: false,
  metodo: 'linea_recta',
  capacidad: '',
  unidad: '',
  fechaInicioDeprec: '',
  activo: true,
});

type FilaVista = Omit<ActivoFijoFila, 'valor' | 'depreciacionContabilizada' | 'valorLibros'> & {
  valor: number;
  depreciacionContabilizada: number;
  valorLibros: number;
};
type CuotaVista = CuotaActivo & { estadoTexto: string };

const pesos = (v: string | number | null) => (v === null ? '' : pesosLibro(v));

/**
 * Activos fijos (reemplaza activosfijos_list.php de integros): grilla de activos con su
 * depreciación contabilizada; clic o Enter en uno → panel con su ficha y, debajo, el cronograma de
 * depreciación (que se calcula al guardar). Las cuotas se contabilizan en Cierre fiscal ›
 * Depreciaciones; con alguna contabilizada (o con unidades de producción) ya no se cambia lo que
 * define el cronograma. Ver con integros.activosfijos.read; crear y editar con
 * integros.activosfijos.write.
 *
 * Teclas: N nuevo activo; en el panel G o Ctrl+S guardar, Esc cerrar; en la grilla, las de toda
 * grilla (F filtrar, C columnas, T vista, R recargar, E/L exportar).
 */
@Component({
  selector: 'erp-activos-fijos',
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
    MatCheckboxModule,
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
    <div class="barra">
      <span class="ayuda">Clic o Enter en un activo para ver su ficha y su cronograma.</span>
      <span class="espacio"></span>
      @if (puedeEscribir()) {
        <button mat-flat-button erpAtajo="N" type="button" (click)="nuevo()">
          <mat-icon>add</mat-icon> Nuevo activo
        </button>
      }
    </div>
    @if (puedeEscribir() && catalogos() && !catalogos()?.mascara) {
      <div class="aviso" role="status">
        <mat-icon>info</mat-icon>
        Para crear activos falta la numeración: configure la máscara de los activos fijos
        (INTEGROS_ACTIVOSFIJOS_MASCARA, por ejemplo {{ ejemploMascara }}) en la configuración del módulo Integros.
      </div>
    }
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla">
      <ejs-grid
        erpVistaGrilla="activos-fijos"
        #vista="vistaGrilla"
        aria-label="Activos fijos (Enter abre la ficha)"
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
            (excel)="vista.exportar('excel', filas(), 'activos-fijos')"
            (csv)="vista.exportar('csv', filas(), 'activos-fijos')"
            (recargar)="cargar()"
            (quitarFiltros)="filtros.limpiar()"
          />
        </ng-template>
        <e-columns>
          <e-column field="id" [isPrimaryKey]="true" [visible]="false" [showInColumnChooser]="false" />
          <e-column field="ref" headerText="Referencia" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="ref" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="label" headerText="Nombre" width="240">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="label" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="tipos" headerText="Tipo" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="tipos" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="metodoTexto" headerText="Método" width="150">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="metodoTexto" tipo="lista" [filtros]="filtros" [opciones]="opcionesMetodo" />
            </ng-template>
          </e-column>
          <e-column field="responsable" headerText="Responsable" width="180">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="responsable" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="centroCosto" headerText="Centro de costo" width="160" [visible]="hayCentros()">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="centroCosto" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="fechaIngreso" headerText="Ingreso" width="120">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fechaIngreso" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="vidaUtil" headerText="Vida útil (meses)" width="130" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="vidaUtil" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="valor" headerText="Valor" width="160" textAlign="Right">
            <ng-template #template let-a>{{ pesos(a.valor) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valor" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="depreciacionContabilizada" headerText="Dep. contabilizada" width="160" textAlign="Right">
            <ng-template #template let-a>{{ pesos(a.depreciacionContabilizada) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="depreciacionContabilizada" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="valorLibros" headerText="Valor en libros" width="160" textAlign="Right">
            <ng-template #template let-a>{{ pesos(a.valorLibros) }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="valorLibros" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="contabilizados" headerText="Cuotas contab." width="120" textAlign="Right">
            <ng-template #template let-a>{{ a.contabilizados }} / {{ a.periodos }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="contabilizados" tipo="numero" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="creador" headerText="Creado por" width="160" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="creador" tipo="texto" [filtros]="filtros" />
            </ng-template>
          </e-column>
          <e-column field="estadoTexto" headerText="Estado" width="110">
            <ng-template #template let-a>
              <span [class]="'chip ' + (a.estado === 1 ? 'activo' : 'inactivo')">{{ a.estadoTexto }}</span>
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="estadoTexto" tipo="lista" [filtros]="filtros" [opciones]="opcionesEstado" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>

    @if (f(); as f) {
      <erp-panel-lateral
        [titulo]="f.id === null ? 'Nuevo activo fijo' : f.ref + ' · ' + f.label"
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
          @if (bloqueo(); as b) {
            <div class="aviso"><mat-icon>lock</mat-icon> {{ b }}</div>
          }
          <mat-form-field>
            <mat-label>Nombre del activo</mat-label>
            <input matInput name="label" required maxlength="255" data-primero [(ngModel)]="f.label" [disabled]="soloLectura()" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Descripción</mat-label>
            <textarea matInput name="descripcion" rows="2" [(ngModel)]="f.descripcion" [disabled]="soloLectura()"></textarea>
          </mat-form-field>
          <div class="fila">
            <mat-form-field>
              <mat-label>Fecha de ingreso</mat-label>
              <input matInput type="date" name="fechaIngreso" [(ngModel)]="f.fechaIngreso" [disabled]="soloLectura() || !!bloqueo()" />
              <mat-hint>Vacía: hoy</mat-hint>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Responsable</mat-label>
              <mat-select name="idResponsable" [(ngModel)]="f.idResponsable" [disabled]="soloLectura()">
                <mat-option [value]="null">Sin responsable</mat-option>
                @for (o of catalogos()?.responsables ?? []; track o.id) {
                  <mat-option [value]="o.id">{{ o.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          @if (hayCentros()) {
            <mat-form-field>
              <mat-label>Centro de costo</mat-label>
              <mat-select name="idCentroCosto" [(ngModel)]="f.idCentroCosto" [disabled]="soloLectura()" [required]="!!catalogos()?.centroCostoObligatorio">
                @if (!catalogos()?.centroCostoObligatorio) {
                  <mat-option [value]="null">Sin centro de costo</mat-option>
                }
                @for (o of catalogos()?.centrosCosto ?? []; track o.id) {
                  <mat-option [value]="o.id">{{ o.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }

          <h3>Depreciación</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Valor del activo</mat-label>
              <input matInput erpMoneda name="valor" required [(ngModel)]="f.valor" [disabled]="soloLectura() || !!bloqueo()" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Valor de salvamento</mat-label>
              <input matInput erpMoneda name="salvamento" [(ngModel)]="f.salvamento" [disabled]="soloLectura() || !!bloqueo()" />
            </mat-form-field>
          </div>
          <div class="fila">
            <mat-form-field>
              <mat-label>Vida útil (meses)</mat-label>
              <input matInput type="number" min="1" max="1200" step="1" class="derecha" name="vidaUtil" required [(ngModel)]="f.vidaUtil" [disabled]="soloLectura() || !!bloqueo()" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Método</mat-label>
              <mat-select name="metodo" required [(ngModel)]="f.metodo" [disabled]="soloLectura() || !!bloqueo()">
                @for (m of metodos; track m.valor) {
                  <mat-option [value]="m.valor">{{ m.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          <div class="fila">
            <mat-form-field>
              <mat-label>Inicio de la depreciación</mat-label>
              <input matInput type="date" name="fechaInicioDeprec" [(ngModel)]="f.fechaInicioDeprec" [disabled]="soloLectura() || !!bloqueo()" />
              <mat-hint>Vacía: el mes de ingreso</mat-hint>
            </mat-form-field>
            @if (f.metodo === 'por_produccion') {
              <div class="fila">
                <mat-form-field>
                  <mat-label>Capacidad total</mat-label>
                  <input matInput erpMoneda name="capacidad" required [(ngModel)]="f.capacidad" [disabled]="soloLectura() || !!bloqueo()" />
                </mat-form-field>
                <mat-form-field>
                  <mat-label>Unidad</mat-label>
                  <input matInput name="unidad" maxlength="30" [(ngModel)]="f.unidad" [disabled]="soloLectura()" placeholder="Horas, km…" />
                </mat-form-field>
              </div>
            }
          </div>

          <h3>Cuentas contables</h3>
          @for (c of camposCuenta; track c.campo) {
            <mat-form-field>
              <mat-label>{{ c.etiqueta }}</mat-label>
              <input
                matInput
                [name]="c.campo"
                required
                [ngModel]="textoCuenta()[c.campo]"
                (ngModelChange)="escribirCuenta(c.campo, $event)"
                (focus)="$any($event.target).select()"
                [matAutocomplete]="ac"
                [disabled]="soloLectura()"
                placeholder="Código o nombre"
              />
              <mat-autocomplete #ac="matAutocomplete" (optionSelected)="elegirCuenta(c.campo, $event.option.value)">
                @for (o of opcionesCuenta(c.campo); track o.codigo) {
                  <mat-option [value]="o">{{ o.codigo }} · {{ o.nombre }}</mat-option>
                }
              </mat-autocomplete>
              @if (c.prefijos) {
                <mat-hint>Sugeridas: {{ c.prefijos.join(', ') }}…</mat-hint>
              }
            </mat-form-field>
          }

          <h3>Características</h3>
          <div class="marcas">
            <mat-checkbox name="esVehiculo" [(ngModel)]="f.esVehiculo" [disabled]="soloLectura()">Vehículo</mat-checkbox>
            <mat-checkbox name="esInmueble" [(ngModel)]="f.esInmueble" [disabled]="soloLectura()">Inmueble</mat-checkbox>
            <mat-checkbox name="aplicaPoliza" [(ngModel)]="f.aplicaPoliza" [disabled]="soloLectura()">Aplica póliza</mat-checkbox>
            <mat-checkbox name="esMaquinaria" [(ngModel)]="f.esMaquinaria" [disabled]="soloLectura()">Maquinaria y equipo</mat-checkbox>
            <mat-checkbox name="esComputo" [(ngModel)]="f.esComputo" [disabled]="soloLectura()">Equipo de cómputo</mat-checkbox>
            <mat-checkbox name="activo" [(ngModel)]="f.activo" [disabled]="soloLectura()">Activo</mat-checkbox>
          </div>
          @if (f.esVehiculo) {
            <mat-form-field>
              <mat-label>Vehículo</mat-label>
              <mat-select name="idVehiculo" [(ngModel)]="f.idVehiculo" [disabled]="soloLectura()">
                <mat-option [value]="null">Sin vehículo asociado</mat-option>
                @for (o of catalogos()?.vehiculos ?? []; track o.id) {
                  <mat-option [value]="o.id">{{ o.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          @if (f.esInmueble) {
            <mat-form-field>
              <mat-label>Inmueble</mat-label>
              <mat-select name="idInmueble" [(ngModel)]="f.idInmueble" [disabled]="soloLectura()">
                <mat-option [value]="null">Sin inmueble asociado</mat-option>
                @for (o of catalogos()?.inmuebles ?? []; track o.id) {
                  <mat-option [value]="o.id">{{ o.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          @if (f.aplicaPoliza) {
            <mat-form-field>
              <mat-label>Póliza</mat-label>
              <mat-select name="idPoliza" [(ngModel)]="f.idPoliza" [disabled]="soloLectura()">
                <mat-option [value]="null">Sin póliza asociada</mat-option>
                @for (o of catalogos()?.polizas ?? []; track o.id) {
                  <mat-option [value]="o.id">{{ o.nombre }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          }

          <div class="acciones">
            <span class="espacio"></span>
            <button mat-button type="button" (click)="cerrar()">Cerrar</button>
            @if (!soloLectura()) {
              <button mat-flat-button type="submit" erpAtajo="G" [disabled]="ocupado()">
                <mat-icon>save</mat-icon> Guardar
              </button>
            }
          </div>
          <p class="teclas">
            @if (!soloLectura()) {
              G o Ctrl+S guardar ·
            }
            Esc cerrar
          </p>
        </form>

        @if (f.id !== null) {
          <h3>Cronograma de depreciación</h3>
          @if (cuotas().length === 0) {
            <p class="ayuda">El activo no tiene cronograma: guárdelo para calcularlo.</p>
          } @else {
            <div class="resumen">
              <span>{{ cuotas().length }} cuotas</span>
              <span>Contabilizadas: {{ contabilizadas() }}</span>
              <span>Total: {{ pesos(totalCronograma()) }}</span>
            </div>
            <div class="grilla-cronograma">
              <ejs-grid
                erpVistaGrilla="activos-fijos-cronograma"
                #vistaC="vistaGrilla"
                [dataSource]="cuotasVista()"
                locale="es"
                height="100%"
                [allowPaging]="true"
                [pageSettings]="{ pageSize: 24, pageSizes: [12, 24, 60, 120] }"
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
                    [vista]="vistaC"
                    [filtrosActivos]="filtrosC.filtros().size"
                    [exportable]="true"
                    (excel)="vistaC.exportar('excel', cuotasVista(), 'cronograma-' + f.ref)"
                    (csv)="vistaC.exportar('csv', cuotasVista(), 'cronograma-' + f.ref)"
                    [ocupado]="ocupado()"
                    (recargar)="recargarFicha()"
                    (quitarFiltros)="filtrosC.limpiar()"
                  />
                </ng-template>
                <e-columns>
                  <e-column field="periodo" headerText="Cuota" width="80" textAlign="Right">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="periodo" tipo="numero" [filtros]="filtrosC" />
                    </ng-template>
                  </e-column>
                  <e-column field="fechaFin" headerText="Hasta" width="110">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="fechaFin" tipo="texto" [filtros]="filtrosC" />
                    </ng-template>
                  </e-column>
                  <e-column field="valorLibrosInicio" headerText="En libros al inicio" width="150" textAlign="Right">
                    <ng-template #template let-c>{{ pesos(c.valorLibrosInicio) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="valorLibrosInicio" tipo="numero" [filtros]="filtrosC" />
                    </ng-template>
                  </e-column>
                  <e-column field="depreciacionPeriodo" headerText="Depreciación" width="140" textAlign="Right">
                    <ng-template #template let-c>{{ pesos(c.depreciacionPeriodo) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="depreciacionPeriodo" tipo="numero" [filtros]="filtrosC" />
                    </ng-template>
                  </e-column>
                  <e-column field="depreciacionAcumulada" headerText="Acumulada" width="150" textAlign="Right">
                    <ng-template #template let-c>{{ pesos(c.depreciacionAcumulada) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="depreciacionAcumulada" tipo="numero" [filtros]="filtrosC" />
                    </ng-template>
                  </e-column>
                  <e-column field="valorLibrosFin" headerText="En libros al final" width="150" textAlign="Right">
                    <ng-template #template let-c>{{ pesos(c.valorLibrosFin) }}</ng-template>
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="valorLibrosFin" tipo="numero" [filtros]="filtrosC" />
                    </ng-template>
                  </e-column>
                  <e-column field="unidades" headerText="Unidades" width="110" textAlign="Right" [visible]="f.metodo === 'por_produccion'">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="unidades" tipo="numero" [filtros]="filtrosC" />
                    </ng-template>
                  </e-column>
                  <e-column field="estadoTexto" headerText="Estado" width="130">
                    <ng-template #filterTemplate>
                      <erp-filtro-columna campo="estadoTexto" tipo="lista" [filtros]="filtrosC" [opciones]="opcionesCuota" />
                    </ng-template>
                  </e-column>
                </e-columns>
              </ejs-grid>
            </div>
            <p class="ayuda">Las cuotas se contabilizan en Contabilidad › Cierre fiscal › Depreciaciones.</p>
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
      height: calc(100vh - 14rem);
      min-height: 24rem;
    }
    .barra,
    .acciones,
    .resumen {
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
    .grilla-cronograma {
      height: 30rem;
    }
    .error,
    .aviso,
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
    .aviso {
      background: var(--mat-sys-surface-container-high);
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
    .formulario h3,
    h3 {
      margin: 0.75rem 0 0.25rem;
      font-size: 0.95rem;
    }
    .fila {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
    }
    .marcas {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      margin-bottom: 0.5rem;
    }
    .derecha {
      text-align: right;
    }
    .chip {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      font-weight: 600;
    }
    .chip.activo {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.inactivo {
      background: var(--mat-sys-surface-container-high);
    }
  `,
})
export class ActivosFijos implements OnInit {
  private readonly api = inject(ActivosFijosApi);
  private readonly sesion = inject(SesionService);

  protected readonly pesos = pesos;
  protected readonly ejemploMascara = 'AF{mm}{yy}-{0000000}';
  protected readonly metodos = METODOS_ACTIVO;
  protected readonly filtros = new FiltrosGrilla();
  protected readonly filtrosC = new FiltrosGrilla();
  protected readonly sinVentana = (): string | null => null;
  protected readonly opcionesMetodo: OpcionFiltro[] = [
    'Línea recta',
    'Suma dígitos',
    'Saldo decreciente',
    'Por producción',
  ].map((t) => ({ valor: t, texto: t }));
  protected readonly opcionesEstado: OpcionFiltro[] = ['Activo', 'Inactivo'].map((t) => ({
    valor: t,
    texto: t,
  }));
  protected readonly opcionesCuota: OpcionFiltro[] = ['Contabilizada', 'Pendiente'].map((t) => ({
    valor: t,
    texto: t,
  }));

  protected readonly puedeEscribir = computed(() => this.sesion.tiene('integros.activosfijos.write'));
  protected readonly soloLectura = computed(() => !this.puedeEscribir());
  protected readonly activos = signal<ActivoFijoFila[]>([]);
  protected readonly catalogos = signal<CatalogosActivoFijo | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly errorPanel = signal<string | null>(null);
  protected readonly mensaje = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly f = signal<Formulario | null>(null);
  protected readonly cuotas = signal<CuotaActivo[]>([]);
  protected readonly bloqueo = signal<string | null>(null);
  /** Lo escrito en cada caja de cuenta (código · nombre al elegir). */
  protected readonly textoCuenta = signal<Record<CampoCuenta, string>>({
    cuentaActivo: '',
    cuentaDepAcumulada: '',
    cuentaGasto: '',
  });

  protected readonly hayCentros = computed(() => (this.catalogos()?.centrosCosto.length ?? 0) > 0);
  protected readonly camposCuenta = [
    { campo: 'cuentaActivo' as const, etiqueta: 'Cuenta del activo', prefijos: null },
    {
      campo: 'cuentaDepAcumulada' as const,
      etiqueta: 'Depreciación acumulada (activo)',
      prefijos: ['1592', '1597'],
    },
    {
      campo: 'cuentaGasto' as const,
      etiqueta: 'Gasto de depreciación',
      prefijos: ['5160', '5165'],
    },
  ];

  protected readonly filas = computed<FilaVista[]>(() =>
    this.activos()
      .map((a) => ({
        ...a,
        valor: Number(a.valor),
        depreciacionContabilizada: Number(a.depreciacionContabilizada),
        valorLibros: Number(a.valorLibros),
      }))
      .filter((a) => this.filtros.cumple(a as unknown as Record<string, unknown>)),
  );
  protected readonly cuotasVista = computed<CuotaVista[]>(() =>
    this.cuotas()
      .map((c) => ({ ...c, estadoTexto: c.estado === 1 ? 'Contabilizada' : 'Pendiente' }))
      .filter((c) => this.filtrosC.cumple(c as unknown as Record<string, unknown>)),
  );
  protected readonly contabilizadas = computed(
    () => this.cuotas().filter((c) => c.estado === 1).length,
  );
  protected readonly totalCronograma = computed(() =>
    this.cuotas().reduce((s, c) => s + Math.round(Number(c.depreciacionPeriodo ?? 0) * 100), 0) / 100,
  );

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const [activos, catalogos] = await Promise.all([this.api.lista(), this.api.catalogos()]);
      this.activos.set(activos);
      this.catalogos.set(catalogos);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected opcionesCuenta(campo: CampoCuenta): Array<{ codigo: string; nombre: string }> {
    const todas = this.catalogos()?.cuentas ?? [];
    const q = this.textoCuenta()[campo].trim().toLowerCase();
    const prefijos = this.camposCuenta.find((c) => c.campo === campo)?.prefijos ?? null;
    const base =
      prefijos && q === ''
        ? todas.filter((c) => prefijos.some((p) => c.codigo.startsWith(p)))
        : todas;
    return base
      .filter((c) => q === '' || c.codigo.startsWith(q) || c.nombre.toLowerCase().includes(q))
      .slice(0, 40);
  }

  protected escribirCuenta(campo: CampoCuenta, v: unknown): void {
    if (typeof v !== 'string') return;
    this.textoCuenta.update((t) => ({ ...t, [campo]: v }));
    const f = this.f();
    if (f) f[campo] = '';
  }

  protected elegirCuenta(campo: CampoCuenta, c: { codigo: string; nombre: string }): void {
    this.textoCuenta.update((t) => ({ ...t, [campo]: `${c.codigo} · ${c.nombre}` }));
    const f = this.f();
    if (f) f[campo] = c.codigo;
  }

  private nombreCuenta(codigo: string): string {
    if (!codigo) return '';
    const c = this.catalogos()?.cuentas.find((x) => x.codigo === codigo);
    return c ? `${c.codigo} · ${c.nombre}` : codigo;
  }

  private mostrar(ficha: FichaActivoFijo): void {
    const a = ficha.activo;
    this.f.set({
      id: a.id,
      ref: a.ref,
      label: a.label,
      descripcion: a.descripcion,
      fechaIngreso: a.fechaIngreso ?? '',
      vidaUtil: String(a.vidaUtil),
      valor: a.valor,
      salvamento: a.salvamento,
      idResponsable: a.idResponsable,
      idCentroCosto: a.idCentroCosto,
      cuentaActivo: a.cuentaActivo,
      cuentaDepAcumulada: a.cuentaDepAcumulada,
      cuentaGasto: a.cuentaGasto,
      esVehiculo: a.esVehiculo === 1,
      idVehiculo: a.idVehiculo > 0 ? a.idVehiculo : null,
      esInmueble: a.esInmueble === 1,
      idInmueble: a.idInmueble > 0 ? a.idInmueble : null,
      aplicaPoliza: a.aplicaPoliza === 1,
      idPoliza: a.idPoliza > 0 ? a.idPoliza : null,
      esMaquinaria: a.esMaquinaria === 1,
      esComputo: a.esComputo === 1,
      metodo: a.metodo,
      capacidad: a.capacidad ?? '',
      unidad: a.unidad ?? '',
      fechaInicioDeprec: a.fechaInicioDeprec ?? '',
      activo: a.estado === 1,
    });
    this.textoCuenta.set({
      cuentaActivo: this.nombreCuenta(a.cuentaActivo),
      cuentaDepAcumulada: this.nombreCuenta(a.cuentaDepAcumulada),
      cuentaGasto: this.nombreCuenta(a.cuentaGasto),
    });
    this.cuotas.set(ficha.cronograma);
    this.bloqueo.set(ficha.bloqueo);
  }

  protected nuevo(): void {
    if (!this.puedeEscribir()) return;
    this.errorPanel.set(null);
    this.mensaje.set(null);
    this.cuotas.set([]);
    this.bloqueo.set(null);
    this.filtrosC.limpiar();
    this.textoCuenta.set({ cuentaActivo: '', cuentaDepAcumulada: '', cuentaGasto: '' });
    this.f.set(vacio());
  }

  protected async abrir(e: RecordClickEventArgs): Promise<void> {
    const a = e.rowData as FilaVista | undefined;
    if (!a) return;
    this.errorPanel.set(null);
    this.mensaje.set(null);
    this.filtrosC.limpiar();
    this.ocupado.set(true);
    try {
      this.mostrar(await this.api.ficha(a.id));
    } catch (err) {
      this.error.set(mensajeDeError(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** Vuelve a leer la ficha y el cronograma (p. ej. tras contabilizar en el cierre fiscal). */
  protected async recargarFicha(): Promise<void> {
    const id = this.f()?.id;
    if (!id || this.ocupado()) return;
    this.ocupado.set(true);
    try {
      this.mostrar(await this.api.ficha(id));
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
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

  private entrada(f: Formulario): EntradaActivoFijo {
    return {
      label: f.label.trim(),
      descripcion: f.descripcion,
      fechaIngreso: f.fechaIngreso || null,
      vidaUtil: Number(f.vidaUtil),
      valor: f.valor,
      salvamento: f.salvamento || '0',
      idResponsable: f.idResponsable,
      idCentroCosto: f.idCentroCosto,
      cuentaActivo: f.cuentaActivo,
      cuentaDepAcumulada: f.cuentaDepAcumulada,
      cuentaGasto: f.cuentaGasto,
      esVehiculo: f.esVehiculo,
      idVehiculo: f.esVehiculo ? f.idVehiculo : null,
      esInmueble: f.esInmueble,
      idInmueble: f.esInmueble ? f.idInmueble : null,
      aplicaPoliza: f.aplicaPoliza,
      idPoliza: f.aplicaPoliza ? f.idPoliza : null,
      esMaquinaria: f.esMaquinaria,
      esComputo: f.esComputo,
      metodo: f.metodo,
      capacidad: f.metodo === 'por_produccion' && f.capacidad !== '' ? f.capacidad : null,
      unidad: f.metodo === 'por_produccion' ? f.unidad : '',
      fechaInicioDeprec: f.fechaInicioDeprec || null,
      activo: f.activo,
    };
  }

  protected async guardar(): Promise<void> {
    const f = this.f();
    if (!f || this.ocupado() || this.soloLectura()) return;
    this.errorPanel.set(null);
    this.mensaje.set(null);
    const faltan = [
      [f.label.trim() === '', 'el nombre'],
      [f.valor === '', 'el valor'],
      [f.vidaUtil === '', 'la vida útil'],
      [f.cuentaActivo === '', 'la cuenta del activo'],
      [f.cuentaDepAcumulada === '', 'la cuenta de depreciación acumulada'],
      [f.cuentaGasto === '', 'la cuenta de gasto'],
    ]
      .filter(([falta]) => falta)
      .map(([, que]) => que);
    if (faltan.length) {
      this.errorPanel.set(`Falta ${faltan.join(', ')} (elija las cuentas de la lista).`);
      return;
    }
    this.ocupado.set(true);
    try {
      const r =
        f.id === null
          ? await this.api.crear(this.entrada(f))
          : await this.api.actualizar(f.id, this.entrada(f));
      this.mostrar(r);
      this.mensaje.set(r.mensaje);
      this.activos.set(await this.api.lista());
    } catch (e) {
      this.errorPanel.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
