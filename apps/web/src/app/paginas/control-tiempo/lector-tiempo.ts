import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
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
import { FiltroColumnaComponente, type OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { FiltrosGrilla } from '../../nucleo/grilla/filtros';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type ComandoLector,
  type EmpleadoLector,
  type HistorialLector,
  LectorApi,
  type ResultadoFotoLote,
} from './tiempo-api';

const SI = 'Sí';
const NO = 'No';
const siNo = (v: boolean) => (v ? SI : NO);

type Fila = EmpleadoLector & {
  nombre: string;
  sincronizadoTexto: string;
  huellaTexto: string;
  rostroTexto: string;
  pinTexto: string;
  adminTexto: string;
};

const aFila = (e: EmpleadoLector): Fila => ({
  ...e,
  nombre: `${e.apellidos} ${e.nombres}`.trim() || e.login,
  sincronizadoTexto: e.numero === '' ? 'Sin vincular' : siNo(e.sincronizado),
  huellaTexto: siNo(e.tieneHuella),
  rostroTexto: siNo(e.tieneRostro),
  pinTexto: siNo(e.tienePin),
  adminTexto: siNo(e.esAdmin),
});

const TIPOS_COMANDO: Record<string, string> = {
  sync_usuario: 'Sincronizar',
  eliminar_usuario: 'Eliminar del lector',
  enroll_huella: 'Enrolar huella',
  eliminar_huella: 'Eliminar huella',
  enroll_rostro: 'Enrolar rostro',
  eliminar_rostro: 'Eliminar rostro',
  test_ping: 'Probar red',
  test_conexion: 'Probar conexión',
  configurar_prompt: 'Configurar mensajes',
  importar_eventos: 'Importar eventos',
};
const ESTADOS_COMANDO: Record<string, string> = {
  pendiente: 'Pendiente',
  en_proceso: 'En proceso',
  completado: 'Completado',
  error: 'Error',
};

/** Espera de la respuesta del agente: 40 consultas cada 2 s, como el ERP actual. */
const INTENTOS_ESPERA = 40;
const PAUSA_ESPERA_MS = 2000;

/**
 * Control de tiempo · Lector biométrico (reemplaza custom/integrostime/dispositivo_list.php y
 * dispositivo_comandos_list.php): los empleados con su estado en el lector y la cola de comandos.
 * Nada habla directo con el lector: cada acción deja un comando que el agente local lleva al
 * equipo; la pantalla espera su respuesta. Clic (o Enter) en un empleado abre su panel.
 */
@Component({
  selector: 'erp-lector-tiempo',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DatePipe,
    DecimalPipe,
    FiltroColumnaComponente,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    PanelLateral,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>sensor_door</mat-icon> Lector biométrico</h1>
      <mat-button-toggle-group [value]="vista()" (change)="cambiarVista($event.value)" aria-label="Vista">
        <mat-button-toggle value="empleados" erpAtajo="E">Empleados</mat-button-toggle>
        <mat-button-toggle value="comandos" erpAtajo="O">Comandos recientes</mat-button-toggle>
      </mat-button-toggle-group>
      <div class="tarjetas" aria-label="Resumen">
        <div class="tarjeta"><span>Empleados</span><strong>{{ cuenta().total | number }}</strong></div>
        <div class="tarjeta"><span>Vinculados</span><strong>{{ cuenta().vinculados | number }}</strong></div>
        <div class="tarjeta"><span>En el lector</span><strong>{{ cuenta().sincronizados | number }}</strong></div>
        <div class="tarjeta"><span>Con rostro</span><strong>{{ cuenta().rostro | number }}</strong></div>
        @if (soportaHuella()) {
          <div class="tarjeta"><span>Con huella</span><strong>{{ cuenta().huella | number }}</strong></div>
        }
        <div class="tarjeta" [class.alerta]="cuenta().pendientes > 0">
          <span>Comandos pendientes</span><strong>{{ cuenta().pendientes | number }}</strong>
        </div>
      </div>
    </header>
    <p class="nota">
      <mat-icon>info</mat-icon>
      Cada acción deja un comando en la cola; el agente local que corre en la red del local lo
      lleva al lector. Si los comandos se quedan en "Pendiente", revisa que el agente esté encendido.
    </p>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (vista() === 'empleados') {
      <div class="contenedor-grilla" [class.cargando]="cargando()">
        <ejs-grid
          #grilla
          erpVistaGrilla="tiempo-lector"
          #vistaE="vistaGrilla"
          [dataSource]="filtradas()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
          [allowSorting]="true"
          [allowMultiSorting]="false"
          [allowFiltering]="true"
          [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
          gridLines="Both"
          [enableHover]="true"
          [urlFila]="sinVentana"
          (clicFila)="abrirFila($event)"
          (rowSelected)="contarSeleccion()"
          (rowDeselected)="contarSeleccion()"
          (dataBound)="contarSeleccion()"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaE"
              [filtrosActivos]="filtros.filtros().size"
              (excel)="exportar(vistaE, 'excel')"
              (csv)="exportar(vistaE, 'csv')"
              (recargar)="cargar()"
              (quitarFiltros)="filtros.limpiar()"
            >
              @if (puedeEscribir()) {
                <span class="seleccion">{{ seleccionados() }} seleccionados</span>
                <button
                  mat-button
                  erpAtajo="S"
                  [disabled]="seleccionados() === 0 || ocupado()"
                  (click)="sincronizarSeleccion()"
                  matTooltip="Vincula a quien no tenga número y encola su sincronización"
                >
                  <mat-icon>sync</mat-icon> Sincronizar seleccionados
                </button>
                <button
                  mat-button
                  erpAtajo="L"
                  [disabled]="ocupado()"
                  (click)="zip.click()"
                  matTooltip="Un .zip con una foto por empleado, nombrada por su Nro Empleado (123.jpg)"
                >
                  <mat-icon>photo_library</mat-icon> Fotos por lote
                </button>
                <input #zip hidden type="file" accept=".zip,application/zip" (change)="subirLote(zip)" />
              }
            </erp-barra-grilla>
          </ng-template>
          <e-columns>
            <e-column type="checkbox" width="50" [visible]="puedeEscribir()" />
            <e-column field="idUsuario" [isPrimaryKey]="true" headerText="Id" width="80" textAlign="Right" [visible]="false" />
            <e-column field="nombre" headerText="Empleado" width="250">
              <ng-template #template let-f>
                <span class="empleado">
                  @if (f.tieneFoto) {
                    <img class="avatar" [src]="urlFoto(f.idUsuario)" alt="" loading="lazy" />
                  } @else {
                    <mat-icon class="avatar sin-foto">person</mat-icon>
                  }
                  {{ f.nombre }}
                </span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="nombre" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="cargo" headerText="Cargo" width="160">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="cargo" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="email" headerText="Correo" width="200" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="email" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="celular" headerText="Celular" width="120" [visible]="false">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="celular" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="numero" headerText="Nro Empleado" width="120" textAlign="Right">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="numero" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
            <e-column field="sincronizadoTexto" headerText="En el lector" width="120" textAlign="Center">
              <ng-template #template let-f>
                <span class="estado" [attr.data-estado]="f.numero === '' ? 'sin' : f.sincronizado ? 'si' : 'no'">
                  {{ f.sincronizadoTexto }}
                </span>
              </ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="sincronizadoTexto" tipo="lista" [filtros]="filtros" [opciones]="opcionesSync" />
              </ng-template>
            </e-column>
            <e-column field="rostroTexto" headerText="Rostro" width="90" textAlign="Center">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="rostroTexto" tipo="lista" [filtros]="filtros" [opciones]="opcionesSiNo" />
              </ng-template>
            </e-column>
            <e-column field="huellaTexto" headerText="Huella" width="90" textAlign="Center" [visible]="soportaHuella()">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="huellaTexto" tipo="lista" [filtros]="filtros" [opciones]="opcionesSiNo" />
              </ng-template>
            </e-column>
            <e-column field="pinTexto" headerText="PIN" width="80" textAlign="Center">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="pinTexto" tipo="lista" [filtros]="filtros" [opciones]="opcionesSiNo" />
              </ng-template>
            </e-column>
            <e-column field="adminTexto" headerText="Admin" width="80" textAlign="Center">
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="adminTexto" tipo="lista" [filtros]="filtros" [opciones]="opcionesSiNo" />
              </ng-template>
            </e-column>
            <e-column field="fechaSync" headerText="Última sincronización" width="170">
              <ng-template #template let-f>{{ f.fechaSync ? (f.fechaSync | date: 'dd/MM/yyyy HH:mm') : '' }}</ng-template>
              <ng-template #filterTemplate>
                <erp-filtro-columna campo="fechaSync" tipo="texto" [filtros]="filtros" />
              </ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
    } @else {
      <div class="contenedor-grilla" [class.cargando]="cargando()">
        <ejs-grid
          erpVistaGrilla="tiempo-lector-comandos"
          #vistaC="vistaGrilla"
          [dataSource]="comandos()"
          locale="es"
          height="100%"
          [allowPaging]="true"
          [pageSettings]="{ pageSize: 100, pageSizes: [50, 100, 200, 500] }"
          [allowSorting]="true"
          [allowResizing]="true"
          [allowReordering]="true"
          [showColumnChooser]="true"
          gridLines="Both"
          [enableHover]="true"
        >
          <ng-template #toolbarTemplate>
            <erp-barra-grilla
              [vista]="vistaC"
              [filtrosActivos]="0"
              [exportable]="false"
              (recargar)="cargarComandos()"
              (quitarFiltros)="cargarComandos()"
            />
          </ng-template>
          <e-columns>
            <e-column field="id" headerText="#" width="80" textAlign="Right" />
            <e-column field="fechaCreacion" headerText="Fecha" width="150">
              <ng-template #template let-c>{{ c.fechaCreacion | date: 'dd/MM/yyyy HH:mm:ss' }}</ng-template>
            </e-column>
            <e-column field="empleado" headerText="Empleado" width="220" />
            <e-column field="tipo" headerText="Tipo" width="160">
              <ng-template #template let-c>{{ tipoComando(c.tipo) }}</ng-template>
            </e-column>
            <e-column field="numero" headerText="Nro Empleado" width="120" textAlign="Right" />
            <e-column field="estado" headerText="Estado" width="120" textAlign="Center">
              <ng-template #template let-c>
                <span class="estado" [attr.data-estado]="c.estado">{{ estadoComando(c.estado) }}</span>
              </ng-template>
            </e-column>
            <e-column field="resultado" headerText="Resultado" width="420" [clipMode]="'EllipsisWithTooltip'" />
            <e-column field="fechaProcesado" headerText="Procesado" width="150">
              <ng-template #template let-c>{{ c.fechaProcesado ? (c.fechaProcesado | date: 'dd/MM/yyyy HH:mm:ss') : '' }}</ng-template>
            </e-column>
          </e-columns>
        </ejs-grid>
      </div>
    }

    @if (abierto(); as f) {
      <erp-panel-lateral [titulo]="f.nombre" subtitulo="Lector biométrico" (cerrar)="cerrarPanel()">
        <div class="panel">
          <div class="ficha">
            @if (f.tieneFoto) {
              <img class="foto" [src]="urlFoto(f.idUsuario)" alt="Foto de rostro" />
            } @else {
              <div class="foto sin-foto"><mat-icon>person</mat-icon></div>
            }
            <dl>
              <dt>Nro Empleado</dt><dd>{{ f.numero || 'Sin vincular' }}</dd>
              <dt>En el lector</dt><dd>{{ f.numero === '' ? 'No' : f.sincronizadoTexto }}</dd>
              <dt>Rostro</dt><dd>{{ f.rostroTexto }}</dd>
              @if (soportaHuella()) {
                <dt>Huella</dt><dd>{{ f.huellaTexto }}</dd>
              }
              <dt>PIN</dt><dd>{{ f.pinTexto }}</dd>
              <dt>Última sincronización</dt><dd>{{ f.fechaSync ? (f.fechaSync | date: 'dd/MM/yyyy HH:mm') : '—' }}</dd>
            </dl>
          </div>

          @if (espera(); as w) {
            <div class="espera" [attr.data-estado]="w.estado" role="status">
              <mat-icon>{{ w.estado === 'completado' ? 'check_circle' : w.estado === 'error' ? 'error' : 'hourglass_top' }}</mat-icon>
              {{ w.texto }}
            </div>
          }

          @if (puedeEscribir()) {
            @if (f.numero === '') {
              <section>
                <h3>Vincular con el lector</h3>
                <div class="fila">
                  <mat-form-field>
                    <mat-label>Nro Empleado</mat-label>
                    <input matInput erpAtajo="N" [(ngModel)]="numero" maxlength="32" placeholder="vacío = automático" />
                  </mat-form-field>
                  <button mat-flat-button erpAtajo="V" [disabled]="ocupado()" (click)="vincular(f)">
                    <mat-icon>link</mat-icon> Vincular
                  </button>
                </div>
              </section>
            } @else {
              <section class="acciones">
                <button mat-flat-button erpAtajo="S" [disabled]="ocupado()" (click)="sincronizar(f)">
                  <mat-icon>sync</mat-icon> Sincronizar
                </button>
                @if (soportaHuella()) {
                  <mat-form-field class="dedo">
                    <mat-label>Dedo</mat-label>
                    <mat-select [(ngModel)]="dedo">
                      @for (d of dedos; track d) {
                        <mat-option [value]="d">{{ d }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                  <button mat-stroked-button erpAtajo="U" [disabled]="ocupado()" (click)="huella(f)" matTooltip="El empleado pone el dedo en el lector cuando lo pida">
                    <mat-icon>fingerprint</mat-icon> Enrolar huella
                  </button>
                }
                <button
                  mat-stroked-button
                  erpAtajo="F"
                  [disabled]="ocupado() || !f.sincronizado"
                  (click)="foto.click()"
                  [matTooltip]="f.sincronizado ? 'JPEG o PNG; se reduce para el lector' : 'Primero sincroniza al empleado'"
                >
                  <mat-icon>photo_camera</mat-icon> Subir rostro
                </button>
                <input #foto hidden type="file" accept="image/jpeg,image/png" (change)="subirRostro(f, foto)" />
                <button mat-stroked-button class="peligro" erpAtajo="D" [disabled]="ocupado()" (click)="desvincular(f)">
                  <mat-icon>person_remove</mat-icon> Desvincular
                </button>
              </section>
              <section>
                <h3>Acceso en el lector</h3>
                <div class="fila">
                  <mat-form-field>
                    <mat-label>Nuevo PIN</mat-label>
                    <input matInput erpAtajo="P" [(ngModel)]="pin" maxlength="8" inputmode="numeric" autocomplete="off" placeholder="4 a 8 dígitos" />
                  </mat-form-field>
                  <button mat-stroked-button [disabled]="ocupado() || !pinValido()" (click)="cambiarPin(f, pin.trim())">
                    <mat-icon>password</mat-icon> Guardar PIN
                  </button>
                  @if (f.tienePin) {
                    <button mat-button [disabled]="ocupado()" (click)="cambiarPin(f, '')">Quitar PIN</button>
                  }
                </div>
                <mat-slide-toggle [checked]="f.esAdmin" [disabled]="ocupado()" (change)="cambiarAdmin(f, $event.checked)">
                  Administrador del lector (entra al menú del equipo)
                </mat-slide-toggle>
              </section>
            }
          }

          <section>
            <h3>Historial del día</h3>
            <div class="fila">
              <mat-form-field>
                <mat-label>Fecha</mat-label>
                <input matInput type="date" erpAtajo="H" [(ngModel)]="fechaHistorial" (change)="cargarHistorial(f)" />
              </mat-form-field>
            </div>
            @if (historial(); as h) {
              <h4>Marcaciones ({{ h.marcaciones.length }})</h4>
              @if (h.marcaciones.length === 0) {
                <p class="vacio">Sin marcaciones.</p>
              } @else {
                <table>
                  <tr><th>Hora</th><th>Tipo</th><th>Origen</th><th>Alerta</th></tr>
                  @for (m of h.marcaciones; track m.id) {
                    <tr>
                      <td>{{ m.fechaHora.slice(11, 16) }}</td>
                      <td>{{ nombreTipo(h, m.tipo) }}</td>
                      <td>{{ m.origen }}</td>
                      <td>{{ m.alerta ? m.motivoAlerta : '' }}</td>
                    </tr>
                  }
                </table>
              }
              <h4>Intentos ({{ h.intentos.length }})</h4>
              @if (h.intentos.length === 0) {
                <p class="vacio">Sin intentos.</p>
              } @else {
                <table>
                  <tr><th>Hora</th><th>Tipo</th><th>Resultado</th></tr>
                  @for (i of h.intentos; track i.id) {
                    <tr [class.rechazo]="!i.exitoso">
                      <td>{{ i.fechaHora.slice(11, 16) }}</td>
                      <td>{{ i.tipo === null ? '—' : nombreTipo(h, i.tipo) }}</td>
                      <td>{{ i.exitoso ? 'Registrada' : i.motivoRechazo }}</td>
                    </tr>
                  }
                </table>
              }
            }
          </section>
        </div>
      </erp-panel-lateral>
    }

    @if (lote(); as l) {
      <erp-panel-lateral titulo="Fotos por lote" subtitulo="Lector biométrico" (cerrar)="lote.set(null)">
        <div class="panel">
          <p>
            {{ cuentaLote().ok }} guardadas · {{ cuentaLote().encoladas }} encoladas para el lector ·
            {{ cuentaLote().pendientes }} se envían al sincronizar · {{ cuentaLote().errores }} con error
          </p>
          <table>
            <tr><th>Archivo</th><th>Nro</th><th>Resultado</th></tr>
            @for (r of l; track r.archivo) {
              <tr [class.rechazo]="!r.ok">
                <td>{{ r.archivo }}</td>
                <td>{{ r.numero }}</td>
                <td>
                  {{ !r.ok ? r.error : r.idComando ? 'Comando #' + r.idComando + ' encolado' : 'Guardada; se envía al sincronizar' }}
                </td>
              </tr>
            }
          </table>
        </div>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-left: auto;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta.alerta {
      border-color: var(--mat-sys-error);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      flex: none;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .seleccion {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
      padding: 0 0.5rem;
    }
    .empleado {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
    }
    .avatar {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      object-fit: cover;
      flex: none;
    }
    .sin-foto {
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .estado {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      white-space: nowrap;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado[data-estado='si'],
    .estado[data-estado='completado'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='no'],
    .estado[data-estado='pendiente'],
    .estado[data-estado='en_proceso'] {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .estado[data-estado='error'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .panel {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      padding: 1rem;
    }
    .ficha {
      display: flex;
      gap: 1rem;
      align-items: flex-start;
    }
    .foto {
      width: 120px;
      height: 120px;
      object-fit: cover;
      flex: none;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .foto mat-icon {
      font-size: 3rem;
      width: 3rem;
      height: 3rem;
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.2rem 0.75rem;
      margin: 0;
      font-size: 0.9rem;
    }
    dt {
      color: var(--mat-sys-on-surface-variant);
    }
    dd {
      margin: 0;
    }
    h3 {
      margin: 0 0 0.5rem;
      font-size: 1rem;
    }
    h4 {
      margin: 0.5rem 0 0.25rem;
      font-size: 0.9rem;
    }
    .fila,
    .acciones {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }
    .dedo {
      width: 7rem;
    }
    .peligro:not([disabled]) {
      color: var(--mat-sys-error);
    }
    .espera {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .espera[data-estado='completado'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .espera[data-estado='error'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.85rem;
    }
    th,
    td {
      text-align: left;
      padding: 0.2rem 0.4rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    tr.rechazo td {
      color: var(--mat-sys-error);
    }
    .vacio {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class LectorTiempo {
  private readonly api = inject(LectorApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly filtros = new FiltrosGrilla();
  protected readonly opcionesSiNo: OpcionFiltro[] = [
    { valor: SI, texto: SI },
    { valor: NO, texto: NO },
  ];
  protected readonly opcionesSync: OpcionFiltro[] = [
    { valor: SI, texto: 'Sí' },
    { valor: NO, texto: 'No' },
    { valor: 'Sin vincular', texto: 'Sin vincular' },
  ];
  protected readonly dedos = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  protected readonly vista = signal<'empleados' | 'comandos'>('empleados');
  private readonly filas = signal<Fila[]>([]);
  protected readonly filtradas = computed(() =>
    this.filas().filter((f) => this.filtros.cumple(f as unknown as Record<string, unknown>)),
  );
  protected readonly comandos = signal<ComandoLector[]>([]);
  protected readonly soportaHuella = signal(true);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly seleccionados = signal(0);
  protected readonly abierto = signal<Fila | null>(null);
  protected readonly historial = signal<HistorialLector | null>(null);
  protected readonly espera = signal<{ estado: string; texto: string } | null>(null);
  protected readonly lote = signal<ResultadoFotoLote[] | null>(null);
  protected readonly puedeEscribir = computed(() =>
    this.sesion.tiene('integrostime.dispositivo.write'),
  );
  protected readonly cuenta = computed(() => {
    const f = this.filas();
    return {
      total: f.length,
      vinculados: f.filter((e) => e.numero !== '').length,
      sincronizados: f.filter((e) => e.sincronizado).length,
      rostro: f.filter((e) => e.tieneRostro).length,
      huella: f.filter((e) => e.tieneHuella).length,
      pendientes: this.comandos().filter((c) => c.estado === 'pendiente' || c.estado === 'en_proceso')
        .length,
    };
  });
  protected readonly cuentaLote = computed(() => {
    const l = this.lote() ?? [];
    return {
      ok: l.filter((r) => r.ok).length,
      encoladas: l.filter((r) => r.ok && r.idComando).length,
      pendientes: l.filter((r) => r.ok && r.pendienteSync).length,
      errores: l.filter((r) => !r.ok).length,
    };
  });

  protected numero = '';
  protected pin = '';
  protected dedo = 1;
  protected fechaHistorial = '';
  /** Cambia la URL de las fotos para no mostrar la anterior desde la caché. */
  private versionFotos = Date.now();
  private activo = true;
  protected readonly sinVentana = (): string | null => null;

  constructor() {
    inject(Syncfusion).preparar();
    inject(DestroyRef).onDestroy(() => (this.activo = false));
    void this.cargar();
  }

  protected urlFoto(id: number): string {
    return this.api.urlFoto(id, this.versionFotos);
  }

  protected tipoComando(t: string): string {
    return TIPOS_COMANDO[t] ?? t;
  }

  protected estadoComando(e: string): string {
    return ESTADOS_COMANDO[e] ?? e;
  }

  protected nombreTipo(h: HistorialLector, tipo: number): string {
    return h.tipos.find((t) => t.id === tipo)?.descripcion ?? String(tipo);
  }

  protected pinValido(): boolean {
    return /^\d{4,8}$/.test(this.pin.trim());
  }

  protected cambiarVista(v: 'empleados' | 'comandos'): void {
    this.vista.set(v);
    if (v === 'comandos') void this.cargarComandos();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [r, comandos] = await Promise.all([this.api.empleados(), this.api.comandos(100)]);
      this.soportaHuella.set(r.soportaHuella);
      this.filas.set(r.empleados.map(aFila));
      this.comandos.set(comandos);
      const abierto = this.abierto();
      if (abierto) {
        this.abierto.set(this.filas().find((f) => f.idUsuario === abierto.idUsuario) ?? null);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  async cargarComandos(): Promise<void> {
    this.cargando.set(true);
    try {
      this.comandos.set(await this.api.comandos(100));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected contarSeleccion(): void {
    this.seleccionados.set(this.grilla()?.getSelectedRecords().length ?? 0);
  }

  protected abrirFila(e: RecordClickEventArgs): void {
    const f = e.rowData as Fila | undefined;
    if (!f) return;
    this.numero = '';
    this.pin = '';
    this.espera.set(null);
    this.historial.set(null);
    this.fechaHistorial = new Date().toLocaleDateString('en-CA');
    this.abierto.set(f);
    void this.cargarHistorial(f);
  }

  protected cerrarPanel(): void {
    this.abierto.set(null);
    this.espera.set(null);
  }

  async cargarHistorial(f: Fila): Promise<void> {
    try {
      this.historial.set(await this.api.historial(f.idUsuario, this.fechaHistorial));
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    }
  }

  private mostrar(texto: string): void {
    this.aviso.open(texto, 'Cerrar', { duration: 6000 });
  }

  /** Ejecuta una acción que encola un comando y espera la respuesta del agente. */
  private async encolar(accion: () => Promise<{ idComando: number | null; mensaje: string }>) {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = await accion();
      if (r.idComando === null) {
        this.mostrar(r.mensaje);
        await this.cargar();
        return;
      }
      await this.esperar(r.idComando, r.mensaje);
    } catch (e) {
      this.mostrar(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** sondearComando del ERP actual: consulta cada 2 s hasta que el agente responda. */
  private async esperar(idComando: number, mensaje: string): Promise<void> {
    this.espera.set({ estado: 'pendiente', texto: `${mensaje} Esperando al agente local…` });
    for (let i = 0; i < INTENTOS_ESPERA && this.activo; i++) {
      await new Promise((r) => setTimeout(r, PAUSA_ESPERA_MS));
      let c: ComandoLector;
      try {
        c = await this.api.comando(idComando);
      } catch (e) {
        this.espera.set({ estado: 'error', texto: mensajeDeError(e) });
        return;
      }
      if (c.estado === 'completado') {
        this.espera.set({ estado: 'completado', texto: 'Operación completada correctamente.' });
        this.versionFotos = Date.now();
        await this.cargar();
        return;
      }
      if (c.estado === 'error') {
        this.espera.set({ estado: 'error', texto: c.resultado ?? 'Ocurrió un error desconocido.' });
        await this.cargar();
        return;
      }
    }
    this.espera.set({
      estado: 'error',
      texto: `Sin respuesta del agente local (¿está corriendo?). El comando #${idComando} sigue en la cola.`,
    });
    await this.cargar();
  }

  protected async vincular(f: Fila): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.vincular(f.idUsuario, this.numero.trim());
      this.mostrar(`Vinculado con el Nro Empleado ${r.numero}. Sincronízalo para crearlo en el lector.`);
      await this.cargar();
    } catch (e) {
      this.mostrar(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected sincronizar(f: Fila): Promise<void> {
    return this.encolar(() => this.api.sincronizar(f.idUsuario));
  }

  protected huella(f: Fila): Promise<void> {
    return this.encolar(() => this.api.huella(f.idUsuario, this.dedo));
  }

  protected cambiarPin(f: Fila, pin: string): Promise<void> {
    this.pin = '';
    return this.encolar(() => this.api.acceso(f.idUsuario, { pin }));
  }

  protected cambiarAdmin(f: Fila, esAdmin: boolean): Promise<void> {
    return this.encolar(() => this.api.acceso(f.idUsuario, { esAdmin }));
  }

  protected subirRostro(f: Fila, entrada: HTMLInputElement): Promise<void> {
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return Promise.resolve();
    return this.encolar(() => this.api.rostro(f.idUsuario, archivo));
  }

  protected async desvincular(f: Fila): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Desvincular del lector',
      mensaje: f.sincronizado
        ? `${f.nombre} se eliminará del lector (con su huella y su rostro) y dejará de poder marcar ahí.`
        : `${f.nombre} perderá el Nro Empleado ${f.numero} y su foto guardada.`,
      aceptar: 'Desvincular',
      icono: 'person_remove',
      peligro: true,
    });
    if (!ok) return;
    await this.encolar(() => this.api.desvincular(f.idUsuario));
  }

  protected async sincronizarSeleccion(): Promise<void> {
    const ids = ((this.grilla()?.getSelectedRecords() ?? []) as Fila[]).map((f) => f.idUsuario);
    if (ids.length === 0) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Sincronizar seleccionados',
      mensaje: `Se encolará la sincronización de ${ids.length} ${ids.length === 1 ? 'empleado' : 'empleados'}; a quien no tenga Nro Empleado se le asigna el siguiente libre.`,
      aceptar: 'Sincronizar',
      icono: 'sync',
    });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.sincronizarVarios(ids);
      this.mostrar(r.mensaje);
      this.grilla()?.clearSelection();
      await this.cargar();
    } catch (e) {
      this.mostrar(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async subirLote(entrada: HTMLInputElement): Promise<void> {
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.fotosLote(archivo);
      this.lote.set(r.resultados);
      this.versionFotos = Date.now();
      await this.cargar();
    } catch (e) {
      this.mostrar(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected exportar(vista: VistaGrilla, formato: 'excel' | 'csv'): Promise<void> {
    return vista.exportar(
      formato,
      this.filtradas().map((f) => ({
        nombre: f.nombre,
        cargo: f.cargo,
        email: f.email,
        celular: f.celular,
        numero: f.numero,
        sincronizadoTexto: f.sincronizadoTexto,
        rostroTexto: f.rostroTexto,
        huellaTexto: f.huellaTexto,
        pinTexto: f.pinTexto,
        adminTexto: f.adminTexto,
        fechaSync: f.fechaSync,
      })),
      'tiempo-lector',
    );
  }
}
