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
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type CatalogosTercero,
  type DatosTercero,
  ID_COLOMBIA,
  type Opcion,
  TercerosApi,
  type TerceroFicha,
} from './terceros-api';
import { digitoVerificacion, formatoPesos, nombrePais, sinTildes } from './formato-tercero';

type Ciudad = CatalogosTercero['ciudades'][number];

const DECIMAL = /^\d{1,15}([.,]\d{1,2})?$/;
const WEB = /^(https?:\/\/)?[^\s/$.?#][^\s]*\.[^\s]{2,}$/i;
/** Ciudades que se muestran en la lista mientras se escribe. */
const MAX_SUGERENCIAS = 40;

/**
 * Ficha de un tercero (reemplaza custom/integros/societe/card.php): datos, naturaleza y códigos,
 * ubicación (en Colombia la ciudad define el código DANE y el departamento), tributario (CIIU,
 * retenciones, clasificación), crédito (cupo) y comercial. `id` = número para ver/editar o 'nuevo'.
 * Se usa en el panel lateral del listado y sola en /v/terceros/:id.
 */
@Component({
  selector: 'erp-ficha-tercero',
  imports: [
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (catalogos(); as cat) {
      @if (tercero(); as t) {
        @if (puedeEliminar()) {
          <div class="acciones">
            <button mat-stroked-button class="peligro" (click)="eliminar(t)" [disabled]="ocupado()">
              <mat-icon>delete</mat-icon> Eliminar
            </button>
          </div>
        }
      }

      <form [formGroup]="form" (ngSubmit)="guardar()" class="formulario">
        <fieldset>
          <h3>Identificación</h3>
          <div class="fila">
            <mat-form-field class="corto">
              <mat-label>Tipo de identificación</mat-label>
              <mat-select formControlName="tipoDocumento">
                <mat-option [value]="null">—</mat-option>
                @for (d of cat.tiposDocumento; track d.codigo) {
                  <mat-option [value]="d.codigo">{{ d.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Número de identificación</mat-label>
              <input matInput formControlName="documento" autocomplete="off" />
              @if (dvActual() !== null) {
                <span matTextSuffix class="dv">- {{ dvActual() }}</span>
              }
              @if (dvActual() !== null) {
                <mat-hint>DV calculado (no se escribe)</mat-hint>
              }
              @if (form.controls.documento.hasError('pattern')) {
                <mat-error>El NIT lleva solo números, sin el DV</mat-error>
              }
            </mat-form-field>
          </div>
          <div class="fila">
            <mat-form-field class="ancho">
              <mat-label>Nombre o razón social</mat-label>
              <input matInput formControlName="nombre" autocomplete="off" required />
              @if (form.controls.nombre.hasError('required')) {
                <mat-error>Obligatorio</mat-error>
              }
            </mat-form-field>
            <mat-form-field class="ancho">
              <mat-label>Alias (nombre comercial)</mat-label>
              <input matInput formControlName="alias" autocomplete="off" />
            </mat-form-field>
          </div>

          <h3>Naturaleza</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Cliente</mat-label>
              <mat-select formControlName="cliente">
                <mat-option [value]="0">No es cliente</mat-option>
                <mat-option [value]="1">Cliente</mat-option>
                <mat-option [value]="2">Cliente potencial</mat-option>
                <mat-option [value]="3">Cliente y potencial</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Código cliente</mat-label>
              <input
                matInput
                formControlName="codigoCliente"
                autocomplete="off"
                [placeholder]="form.controls.cliente.value ? 'Se asigna al guardar' : ''"
              />
            </mat-form-field>
          </div>
          <div class="fila">
            <div class="interruptor">
              <mat-slide-toggle formControlName="proveedor">Proveedor</mat-slide-toggle>
            </div>
            <mat-form-field>
              <mat-label>Código proveedor</mat-label>
              <input
                matInput
                formControlName="codigoProveedor"
                autocomplete="off"
                [placeholder]="form.controls.proveedor.value ? 'Se asigna al guardar' : ''"
              />
            </mat-form-field>
          </div>
          <div class="casillas">
            <mat-slide-toggle formControlName="activo">
              {{ form.controls.activo.value ? 'Abierto' : 'Cerrado (no se puede usar)' }}
            </mat-slide-toggle>
          </div>

          <h3>Ubicación</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>País</mat-label>
              <mat-select formControlName="idPais">
                @for (p of paises(); track p.id) {
                  <mat-option [value]="p.id">{{ p.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            @if (esColombia()) {
              <mat-form-field>
                <mat-label>Ciudad o municipio</mat-label>
                <input
                  matInput
                  [formControl]="busquedaCiudad"
                  [matAutocomplete]="autoCiudad"
                  autocomplete="off"
                  (blur)="confirmarCiudad()"
                />
                <mat-autocomplete
                  #autoCiudad="matAutocomplete"
                  [displayWith]="textoCiudad"
                  (optionSelected)="elegirCiudad($event.option.value)"
                >
                  @for (c of sugerenciasCiudad(); track c.id) {
                    <mat-option [value]="c">
                      {{ c.texto }} <small class="tenue">{{ c.departamento }}</small>
                    </mat-option>
                  }
                </mat-autocomplete>
                @if (departamentoCiudad(); as d) {
                  <mat-hint>{{ d }} · DANE {{ form.controls.codigoPostal.value }}</mat-hint>
                }
              </mat-form-field>
            } @else {
              <mat-form-field>
                <mat-label>Ciudad</mat-label>
                <input matInput formControlName="ciudadExtranjera" autocomplete="off" />
              </mat-form-field>
            }
          </div>
          @if (!esColombia()) {
            <div class="fila">
              <mat-form-field>
                <mat-label>Departamento / estado</mat-label>
                <mat-select formControlName="idDepartamento">
                  <mat-option [value]="null">—</mat-option>
                  @for (d of departamentosExterior(); track d.id) {
                    <mat-option [value]="d.id">{{ d.texto }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field>
                <mat-label>Código postal</mat-label>
                <input matInput formControlName="codigoPostal" autocomplete="off" />
              </mat-form-field>
            </div>
          }
          <div class="fila">
            <mat-form-field class="ancho">
              <mat-label>Dirección</mat-label>
              <input matInput formControlName="direccion" autocomplete="off" />
            </mat-form-field>
          </div>

          <h3>Contacto</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Teléfono</mat-label>
              <input matInput formControlName="telefono" autocomplete="off" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Móvil</mat-label>
              <input matInput formControlName="movil" autocomplete="off" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Fax</mat-label>
              <input matInput formControlName="fax" autocomplete="off" />
            </mat-form-field>
          </div>
          <div class="fila">
            <mat-form-field>
              <mat-label>Correo</mat-label>
              <input matInput type="email" formControlName="correo" autocomplete="off" />
              @if (form.controls.correo.hasError('email')) {
                <mat-error>Correo inválido</mat-error>
              }
            </mat-form-field>
            <mat-form-field>
              <mat-label>Sitio web</mat-label>
              <input matInput formControlName="web" autocomplete="off" />
              @if (form.controls.web.hasError('pattern')) {
                <mat-error>Dirección web inválida</mat-error>
              }
            </mat-form-field>
          </div>

          <h3>Tributario</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Clasificación tributaria</mat-label>
              <mat-select formControlName="idClasificacionTributaria">
                <mat-option [value]="null">—</mat-option>
                @for (c of cat.clasificacionesTributarias; track c.id) {
                  <mat-option [value]="c.id">{{ c.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Retención de IVA</mat-label>
              <mat-select formControlName="idRetencionIva">
                <mat-option [value]="null">No aplica</mat-option>
                @for (r of cat.retencionesIva; track r.id) {
                  <mat-option [value]="r.id">{{ r.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          <mat-form-field class="ancho-total">
            <mat-label>Actividades económicas (CIIU)</mat-label>
            <mat-chip-grid #chipsCiiu [disabled]="form.disabled">
              @for (c of form.controls.ciiu.value; track c) {
                <mat-chip-row (removed)="quitarCiiu(c)" [matTooltip]="textoCiiu(c)">
                  {{ c }}
                  <button matChipRemove [attr.aria-label]="'Quitar ' + c">
                    <mat-icon>cancel</mat-icon>
                  </button>
                </mat-chip-row>
              }
              <input
                [formControl]="busquedaCiiu"
                [matChipInputFor]="chipsCiiu"
                [matAutocomplete]="autoCiiu"
                placeholder="Buscar por código o actividad"
              />
            </mat-chip-grid>
            <mat-autocomplete
              #autoCiiu="matAutocomplete"
              (optionSelected)="agregarCiiu($event.option.value)"
            >
              @for (c of sugerenciasCiiu(); track c.codigo) {
                <mat-option [value]="c.codigo"
                  ><b>{{ c.codigo }}</b> {{ c.texto }}</mat-option
                >
              }
            </mat-autocomplete>
            <mat-hint>La primera es la actividad principal.</mat-hint>
          </mat-form-field>
          <div class="casillas">
            <mat-checkbox formControlName="sujetoIva">Sujeto a IVA</mat-checkbox>
            <mat-checkbox formControlName="retefuente">Aplica retefuente</mat-checkbox>
            <mat-checkbox formControlName="reteica">Aplica reteICA</mat-checkbox>
            <mat-checkbox formControlName="reteiva">Aplica reteIVA</mat-checkbox>
            <mat-checkbox formControlName="reteicaCiudadTercero"
              >ReteICA con la tarifa de la ciudad del tercero</mat-checkbox
            >
          </div>

          <h3>Empresa</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Tipo de tercero</mat-label>
              <mat-select formControlName="idTipoTercero">
                <mat-option [value]="null">—</mat-option>
                @for (o of cat.tiposTercero; track o.id) {
                  <mat-option [value]="o.id">{{ o.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Empleados</mat-label>
              <mat-select formControlName="idEmpleados">
                <mat-option [value]="null">—</mat-option>
                @for (o of cat.empleados; track o.id) {
                  <mat-option [value]="o.id">{{ o.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Capital</mat-label>
              <span matTextPrefix>$&nbsp;</span>
              <input matInput formControlName="capital" inputmode="decimal" autocomplete="off" />
              @if (form.controls.capital.hasError('pattern')) {
                <mat-error>Valor inválido</mat-error>
              }
            </mat-form-field>
          </div>

          <h3>Crédito</h3>
          <div class="fila">
            <mat-form-field>
              <mat-label>Cupo base</mat-label>
              <span matTextPrefix>$&nbsp;</span>
              <input
                class="moneda"
                matInput
                formControlName="cupoBase"
                inputmode="decimal"
                autocomplete="off"
              />
              @if (form.controls.cupoBase.hasError('pattern')) {
                <mat-error>Valor inválido</mat-error>
              }
            </mat-form-field>
            <mat-form-field>
              <mat-label>Días de plazo</mat-label>
              <input matInput type="number" min="0" formControlName="diasPlazoCupo" />
            </mat-form-field>
          </div>
          @if (tercero(); as t) {
            <div class="cupo">
              <div>
                <span class="tenue">Cupo actual</span>
                <strong class="moneda" [class.negativo]="t.cupoActual.startsWith('-')">{{
                  pesos(t.cupoActual)
                }}</strong>
              </div>
              @if (puedeEditar()) {
                <button
                  mat-stroked-button
                  type="button"
                  (click)="recalcularCupo(t)"
                  [disabled]="ocupado()"
                  matTooltip="Cupo base menos lo que debe en facturas sin pagar"
                >
                  <mat-icon>calculate</mat-icon> Recalcular
                </button>
              }
            </div>
          }
          <div class="casillas">
            <mat-checkbox formControlName="venderSinCupo">Vender sin cupo disponible</mat-checkbox>
            <mat-checkbox formControlName="venderConFacturasVencidas"
              >Vender con facturas vencidas</mat-checkbox
            >
          </div>

          <h3>Comercial</h3>
          <div class="fila">
            <mat-form-field class="ancho">
              <mat-label>Comerciales asignados</mat-label>
              <mat-select formControlName="idsComerciales" multiple>
                @for (o of comerciales(); track o.id) {
                  <mat-option [value]="o.id">{{ o.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </div>
          @if (verCategorias()) {
            <h3>Categorías</h3>
            <div class="fila">
              @if (form.controls.cliente.value > 0) {
                <mat-form-field class="ancho">
                  <mat-label>Categorías de cliente</mat-label>
                  <mat-select formControlName="idsCategoriasCliente" multiple>
                    @for (c of catalogos()?.categoriasCliente ?? []; track c.id) {
                      <mat-option [value]="c.id"
                        >@if (c.codigo) {
                          <span class="codigo-cat">{{ c.codigo }}</span>
                        }
                        {{ c.texto }}</mat-option
                      >
                    } @empty {
                      <mat-option disabled>No hay categorías de clientes</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
              }
              @if (form.controls.proveedor.value) {
                <mat-form-field class="ancho">
                  <mat-label>Categorías de proveedor</mat-label>
                  <mat-select formControlName="idsCategoriasProveedor" multiple>
                    @for (c of catalogos()?.categoriasProveedor ?? []; track c.id) {
                      <mat-option [value]="c.id"
                        >@if (c.codigo) {
                          <span class="codigo-cat">{{ c.codigo }}</span>
                        }
                        {{ c.texto }}</mat-option
                      >
                    } @empty {
                      <mat-option disabled>No hay categorías de proveedores</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
              }
            </div>
            @if (!form.controls.cliente.value && !form.controls.proveedor.value) {
              <p class="nota">Marque el tercero como cliente o proveedor para asignarle categorías.</p>
            }
          }
          <div class="casillas">
            <mat-checkbox formControlName="aplicaPuntos">Acumula puntos</mat-checkbox>
            <mat-checkbox formControlName="aplicaFlete">Aplica flete</mat-checkbox>
            <mat-checkbox formControlName="accionista">Accionista</mat-checkbox>
            <mat-checkbox formControlName="asociado">Asociado</mat-checkbox>
            <mat-checkbox formControlName="sincronizarEcommerce"
              >Enviar a la tienda en línea</mat-checkbox
            >
            <mat-checkbox formControlName="porActualizar">Datos por actualizar</mat-checkbox>
          </div>
        </fieldset>

        @if (tercero(); as t) {
          <h3>Información</h3>
          <dl class="info">
            <dt>Creado</dt>
            <dd>{{ fecha(t.creado) }}{{ t.creadoPor ? ' por ' + t.creadoPor : '' }}</dd>
            <dt>Modificado</dt>
            <dd>{{ fecha(t.modificado) }}</dd>
          </dl>
        }

        @if (puedeEditar()) {
          <div class="pie">
            @if (!esNuevo()) {
              <button
                mat-button
                type="button"
                (click)="descartar()"
                [disabled]="!form.dirty || ocupado()"
              >
                Descartar cambios
              </button>
            }
            <button
              mat-flat-button
              type="submit"
              [disabled]="form.invalid || (!esNuevo() && !form.dirty) || ocupado()"
            >
              <mat-icon>save</mat-icon> {{ esNuevo() ? 'Crear tercero' : 'Guardar' }}
            </button>
          </div>
        }
      </form>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .resumen {
      display: flex;
      align-items: center;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .avatar {
      display: grid;
      place-items: center;
      width: 3.25rem;
      height: 3.25rem;
      border-radius: 0;
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
      font: var(--mat-sys-title-medium);
      flex: none;
    }
    .avatar.inactivo {
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen-texto {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      min-width: 0;
    }
    .resumen-texto > span {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.9rem;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      margin-top: 0.2rem;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.55rem;
      border-radius: 0;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .chip mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .chip.activo {
      color: var(--erp-exito);
      background: var(--erp-exito-fondo);
    }
    .codigo-cat {
      margin-right: 0.35rem;
      padding: 0 0.3rem;
      font-family: var(--erp-fuente-mono, ui-monospace, monospace);
      font-size: 0.78rem;
      background: var(--mat-sys-surface-container-high);
    }
    .nota {
      margin: 0 0 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .chip.cliente {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .chip.prospecto {
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .chip.proveedor {
      background: var(--mat-sys-tertiary-container);
      color: var(--mat-sys-on-tertiary-container);
    }
    .chip.aviso {
      color: #9a5b00;
      background: color-mix(in srgb, #e69500 16%, transparent);
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    fieldset {
      border: 0;
      margin: 0;
      padding: 0;
      min-width: 0;
    }
    h3 {
      margin: 1rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .fila .corto {
      flex: 0 1 12rem;
    }
    .fila .ancho {
      flex-basis: 100%;
    }
    .ancho-total {
      width: 100%;
    }
    .interruptor {
      flex: 1;
      min-width: 12rem;
      display: flex;
      align-items: center;
      min-height: 3.5rem;
    }
    .casillas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 1.5rem;
      margin-bottom: 0.5rem;
    }
    .dv {
      color: var(--mat-sys-on-surface-variant);
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
    }
    small.tenue {
      margin-left: 0.35rem;
      font-size: 0.75rem;
    }
    .cupo {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      flex-wrap: wrap;
      padding: 0.6rem 1rem;
      margin-bottom: 0.75rem;
      border-radius: 0;
      background: var(--mat-sys-surface-container-low);
    }
    .cupo > div {
      display: flex;
      flex-direction: column;
    }
    .cupo strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .cupo strong.negativo {
      color: var(--mat-sys-error);
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.35rem 1rem;
      margin: 0;
      font-size: 0.9rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .pie {
      position: sticky;
      bottom: -1.5rem;
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1.5rem;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class FichaTercero {
  private readonly api = inject(TercerosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  /** Número del tercero o 'nuevo'. */
  readonly id = input.required<number | 'nuevo'>();
  readonly cambiado = output<TerceroFicha>();
  readonly creado = output<TerceroFicha>();
  readonly eliminado = output<number>();
  /** La ficha se cargó o se guardó (para las pestañas que dependen de la naturaleza). */
  readonly cargado = output<TerceroFicha>();

  protected readonly tercero = signal<TerceroFicha | null>(null);
  protected readonly catalogos = signal<CatalogosTercero | null>(null);
  protected readonly departamentosExterior = signal<Opcion[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly esNuevo = computed(() => this.id() === 'nuevo');
  protected readonly puedeEditar = computed(() => this.sesion.tiene('societe.creer'));
  protected readonly puedeEliminar = computed(() => this.sesion.tiene('societe.supprimer'));
  /** Las categorías se ven y se asignan con categorie.lire (como la ficha de Dolibarr). */
  protected readonly verCategorias = computed(() => this.sesion.tiene('categorie.lire'));

  protected readonly form = new FormGroup({
    tipoDocumento: new FormControl<string | null>('NIT'),
    documento: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(128)] }),
    nombre: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(128)],
    }),
    alias: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(128)] }),
    cliente: new FormControl<0 | 1 | 2 | 3>(1, { nonNullable: true }),
    proveedor: new FormControl(false, { nonNullable: true }),
    codigoCliente: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(24)],
    }),
    codigoProveedor: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(24)],
    }),
    activo: new FormControl(true, { nonNullable: true }),
    direccion: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(255)] }),
    idPais: new FormControl(ID_COLOMBIA, { nonNullable: true }),
    idDepartamento: new FormControl<number | null>(null),
    idCiudad: new FormControl<number | null>(null),
    codigoPostal: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(25)],
    }),
    ciudadExtranjera: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(250)],
    }),
    telefono: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    movil: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    fax: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    correo: new FormControl('', {
      nonNullable: true,
      validators: [Validators.email, Validators.maxLength(128)],
    }),
    web: new FormControl('', {
      nonNullable: true,
      validators: [Validators.pattern(WEB), Validators.maxLength(255)],
    }),
    ciiu: new FormControl<string[]>([], { nonNullable: true }),
    sujetoIva: new FormControl(true, { nonNullable: true }),
    idTipoTercero: new FormControl<number | null>(null),
    idEmpleados: new FormControl<number | null>(null),
    capital: new FormControl('', { nonNullable: true, validators: [Validators.pattern(DECIMAL)] }),
    idRetencionIva: new FormControl<number | null>(null),
    idsComerciales: new FormControl<number[]>([], { nonNullable: true }),
    idsCategoriasCliente: new FormControl<number[]>([], { nonNullable: true }),
    idsCategoriasProveedor: new FormControl<number[]>([], { nonNullable: true }),
    idClasificacionTributaria: new FormControl<number | null>(null),
    cupoBase: new FormControl('0', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(DECIMAL)],
    }),
    diasPlazoCupo: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.min(0), Validators.max(3650)],
    }),
    retefuente: new FormControl(true, { nonNullable: true }),
    reteica: new FormControl(true, { nonNullable: true }),
    reteiva: new FormControl(true, { nonNullable: true }),
    reteicaCiudadTercero: new FormControl(false, { nonNullable: true }),
    accionista: new FormControl(false, { nonNullable: true }),
    asociado: new FormControl(false, { nonNullable: true }),
    aplicaPuntos: new FormControl(false, { nonNullable: true }),
    aplicaFlete: new FormControl(false, { nonNullable: true }),
    venderSinCupo: new FormControl(false, { nonNullable: true }),
    venderConFacturasVencidas: new FormControl(false, { nonNullable: true }),
    porActualizar: new FormControl(false, { nonNullable: true }),
    sincronizarEcommerce: new FormControl(false, { nonNullable: true }),
  });

  /** Texto (o ciudad elegida) del buscador de ciudades; no es parte de los datos. */
  protected readonly busquedaCiudad = new FormControl<string | Ciudad>('', { nonNullable: true });
  protected readonly busquedaCiiu = new FormControl('', { nonNullable: true });

  private readonly valorPais = toSignal(this.form.controls.idPais.valueChanges, {
    initialValue: ID_COLOMBIA,
  });
  private readonly valorDocumento = toSignal(this.form.controls.documento.valueChanges, {
    initialValue: '',
  });
  private readonly valorTipo = toSignal(this.form.controls.tipoDocumento.valueChanges, {
    initialValue: 'NIT' as string | null,
  });
  private readonly valorCiudad = toSignal(this.form.controls.idCiudad.valueChanges, {
    initialValue: null as number | null,
  });
  private readonly textoBusquedaCiudad = toSignal(this.busquedaCiudad.valueChanges, {
    initialValue: '' as string | Ciudad,
  });
  private readonly textoBusquedaCiiu = toSignal(this.busquedaCiiu.valueChanges, {
    initialValue: '',
  });

  protected readonly esColombia = computed(() => this.valorPais() === ID_COLOMBIA);
  protected readonly dvActual = computed(() =>
    this.valorTipo() === 'NIT' ? digitoVerificacion(this.valorDocumento()) : null,
  );
  protected readonly paises = computed(() =>
    (this.catalogos()?.paises ?? [])
      .map((p) => ({ id: p.id, texto: nombrePais(p.codigo, p.texto) }))
      .sort((a, b) => a.texto.localeCompare(b.texto, 'es')),
  );
  private readonly ciudadesPorId = computed(
    () => new Map((this.catalogos()?.ciudades ?? []).map((c) => [c.id, c])),
  );
  protected readonly departamentoCiudad = computed(() => {
    const id = this.valorCiudad();
    return id === null ? null : (this.ciudadesPorId().get(id)?.departamento ?? null);
  });
  protected readonly sugerenciasCiudad = computed(() => {
    const q = this.textoBusquedaCiudad();
    const texto = sinTildes(typeof q === 'string' ? q : q.texto).trim();
    const todas = this.catalogos()?.ciudades ?? [];
    const r = texto
      ? todas.filter(
          (c) => sinTildes(c.texto).includes(texto) || sinTildes(c.departamento).includes(texto),
        )
      : todas;
    return r.slice(0, MAX_SUGERENCIAS);
  });
  protected readonly sugerenciasCiiu = computed(() => {
    const q = sinTildes(this.textoBusquedaCiiu()).trim();
    if (!q) return [];
    return (this.catalogos()?.ciiu ?? [])
      .filter((c) => c.codigo.startsWith(q) || sinTildes(c.texto).includes(q))
      .slice(0, MAX_SUGERENCIAS);
  });
  /** Comerciales activos más los ya asignados aunque hoy estén inactivos. */
  protected readonly comerciales = computed(() => {
    const activos = this.catalogos()?.comerciales ?? [];
    const extra = (this.tercero()?.idsComerciales ?? [])
      .filter((id) => !activos.some((a) => a.id === id))
      .map((id) => ({ id, texto: `Usuario ${id} (inactivo)` }));
    return [...activos, ...extra];
  });

  protected readonly textoCiudad = (c: string | Ciudad | null): string =>
    !c ? '' : typeof c === 'string' ? c : c.texto;
  protected readonly pesos = formatoPesos;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
    effect(() => {
      if (this.puedeEditar()) {
        this.form.enable({ emitEvent: false });
        this.busquedaCiudad.enable({ emitEvent: false });
        this.busquedaCiiu.enable({ emitEvent: false });
      } else {
        this.form.disable({ emitEvent: false });
        this.busquedaCiudad.disable({ emitEvent: false });
        this.busquedaCiiu.disable({ emitEvent: false });
      }
    });
    // El NIT va sin DV ni letras; los demás documentos pueden llevar letras (pasaporte…).
    this.form.controls.tipoDocumento.valueChanges.subscribe((t) => {
      const c = this.form.controls.documento;
      c.setValidators(
        t === 'NIT'
          ? [Validators.maxLength(128), Validators.pattern(/^[\d.\s]{1,20}$/)]
          : [Validators.maxLength(128)],
      );
      c.updateValueAndValidity({ emitEvent: false });
    });
    // Otro país: sus departamentos y sin ciudad DIAN.
    this.form.controls.idPais.valueChanges.subscribe((p) => void this.cambioPais(p));
  }

  /** Hay cambios sin guardar (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.form.dirty;
  }

  protected iniciales(nombre: string): string {
    const partes = nombre.trim().split(/\s+/).filter(Boolean);
    return ((partes[0]?.[0] ?? '?') + (partes[1]?.[0] ?? '')).toUpperCase();
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a} ${h?.slice(0, 5) ?? ''}`;
  }

  protected textoCiiu(codigo: string): string {
    return this.catalogos()?.ciiu.find((c) => c.codigo === codigo)?.texto ?? '';
  }

  protected elegirCiudad(c: Ciudad): void {
    this.form.patchValue({
      idCiudad: c.id,
      codigoPostal: c.codigo ?? '',
      idDepartamento: c.idDepartamento,
    });
    this.form.markAsDirty();
  }

  /** Al salir del buscador sin elegir: si se borró, sin ciudad; si no, vuelve a la elegida. */
  protected confirmarCiudad(): void {
    const v = this.busquedaCiudad.value;
    if (typeof v !== 'string') return;
    if (v.trim() === '') {
      if (this.form.controls.idCiudad.value !== null) {
        this.form.patchValue({ idCiudad: null, codigoPostal: '', idDepartamento: null });
        this.form.markAsDirty();
      }
      return;
    }
    const actual = this.ciudadesPorId().get(this.form.controls.idCiudad.value ?? -1);
    this.busquedaCiudad.setValue(actual ?? '', { emitEvent: true });
  }

  protected agregarCiiu(codigo: string): void {
    const actual = this.form.controls.ciiu.value;
    if (!actual.includes(codigo)) {
      this.form.controls.ciiu.setValue([...actual, codigo]);
      this.form.markAsDirty();
    }
    this.busquedaCiiu.setValue('');
  }

  protected quitarCiiu(codigo: string): void {
    this.form.controls.ciiu.setValue(this.form.controls.ciiu.value.filter((c) => c !== codigo));
    this.form.markAsDirty();
  }

  private async cambioPais(idPais: number): Promise<void> {
    if (idPais === ID_COLOMBIA) {
      this.departamentosExterior.set([]);
      return;
    }
    this.form.patchValue({ idCiudad: null }, { emitEvent: false });
    this.busquedaCiudad.setValue('');
    try {
      this.departamentosExterior.set(await this.api.departamentos(idPais));
    } catch {
      this.departamentosExterior.set([]);
    }
  }

  private async cargar(id: number | 'nuevo'): Promise<void> {
    this.error.set(null);
    this.cargando.set(true);
    try {
      const [catalogos, ficha] = await Promise.all([
        this.api.catalogos(),
        id === 'nuevo' ? Promise.resolve(null) : this.api.ficha(id),
      ]);
      this.catalogos.set(catalogos);
      this.tercero.set(ficha);
      await this.llenar(ficha);
      if (ficha) this.cargado.emit(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private async llenar(t: TerceroFicha | null): Promise<void> {
    const idPais = t?.idPais || ID_COLOMBIA;
    if (idPais !== ID_COLOMBIA) {
      this.departamentosExterior.set(await this.api.departamentos(idPais).catch(() => []));
    }
    this.form.reset({
      tipoDocumento: t ? t.tipoDocumento : 'NIT',
      documento: t?.documento ?? '',
      nombre: t?.nombre ?? '',
      alias: t?.alias ?? '',
      cliente: t?.cliente ?? 1,
      proveedor: t?.proveedor ?? false,
      codigoCliente: t?.codigoCliente ?? '',
      codigoProveedor: t?.codigoProveedor ?? '',
      activo: t?.activo ?? true,
      direccion: t?.direccion ?? '',
      idPais,
      idDepartamento: t?.idDepartamento ?? null,
      idCiudad: t?.idCiudad ?? null,
      codigoPostal: t?.codigoPostal ?? '',
      ciudadExtranjera: t?.ciudadExtranjera ?? '',
      telefono: t?.telefono ?? '',
      movil: t?.movil ?? '',
      fax: t?.fax ?? '',
      correo: t?.correo ?? '',
      web: t?.web ?? '',
      ciiu: t?.ciiu ?? [],
      sujetoIva: t?.sujetoIva ?? true,
      idTipoTercero: t?.idTipoTercero ?? null,
      idEmpleados: t?.idEmpleados ?? null,
      capital: t?.capital ?? '',
      idRetencionIva: t?.idRetencionIva ?? null,
      idsComerciales: t?.idsComerciales ?? [],
      idsCategoriasCliente: t?.idsCategoriasCliente ?? [],
      idsCategoriasProveedor: t?.idsCategoriasProveedor ?? [],
      idClasificacionTributaria: t?.idClasificacionTributaria ?? null,
      cupoBase: t?.cupoBase ?? '0',
      diasPlazoCupo: t?.diasPlazoCupo ?? 0,
      retefuente: t?.retefuente ?? true,
      reteica: t?.reteica ?? true,
      reteiva: t?.reteiva ?? true,
      reteicaCiudadTercero: t?.reteicaCiudadTercero ?? false,
      accionista: t?.accionista ?? false,
      asociado: t?.asociado ?? false,
      aplicaPuntos: t?.aplicaPuntos ?? false,
      aplicaFlete: t?.aplicaFlete ?? false,
      venderSinCupo: t?.venderSinCupo ?? false,
      venderConFacturasVencidas: t?.venderConFacturasVencidas ?? false,
      porActualizar: t?.porActualizar ?? false,
      sincronizarEcommerce: t?.sincronizarEcommerce ?? false,
    });
    this.busquedaCiudad.setValue(this.ciudadesPorId().get(t?.idCiudad ?? -1) ?? '');
    this.busquedaCiiu.setValue('');
    if (!this.puedeEditar()) this.form.disable({ emitEvent: false });
  }

  protected descartar(): void {
    void this.llenar(this.tercero());
  }

  private datos(): DatosTercero {
    const v = this.form.getRawValue();
    const o = (s: string) => (s.trim() ? s.trim() : null);
    const colombia = v.idPais === ID_COLOMBIA;
    return {
      ...v,
      nombre: v.nombre.trim(),
      alias: o(v.alias),
      documento: o(v.documento),
      codigoCliente: o(v.codigoCliente),
      codigoProveedor: o(v.codigoProveedor),
      direccion: o(v.direccion),
      idCiudad: colombia ? v.idCiudad : null,
      codigoPostal: o(v.codigoPostal),
      ciudadExtranjera: colombia ? null : o(v.ciudadExtranjera),
      telefono: o(v.telefono),
      movil: o(v.movil),
      fax: o(v.fax),
      correo: o(v.correo),
      web: o(v.web),
      capital: o(v.capital)?.replace(',', '.') ?? null,
      cupoBase: (o(v.cupoBase) ?? '0').replace(',', '.'),
      diasPlazoCupo: Number(v.diasPlazoCupo) || 0,
      // Sin permiso de categorías no se envían: el servidor conserva las que tenga.
      idsCategoriasCliente: this.verCategorias() ? v.idsCategoriasCliente : null,
      idsCategoriasProveedor: this.verCategorias() ? v.idsCategoriasProveedor : null,
    };
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    await this.ejecutar(async () => {
      const id = this.id();
      if (id === 'nuevo') {
        const t = await this.api.crear(this.datos());
        this.form.markAsPristine();
        this.aviso.open(`Tercero ${t.nombre} creado.`, 'Cerrar', { duration: 4000 });
        this.creado.emit(t);
      } else {
        const t = await this.api.actualizar(id, this.datos());
        this.tercero.set(t);
        await this.llenar(t);
        this.aviso.open('Cambios guardados.', 'Cerrar', { duration: 3000 });
        this.cambiado.emit(t);
        this.cargado.emit(t);
      }
    });
  }

  protected async recalcularCupo(t: TerceroFicha): Promise<void> {
    if (this.form.dirty) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: 'Guarde primero los cambios: al recalcular se vuelve a cargar la ficha.',
        aceptar: 'Recalcular y descartar cambios',
        cancelar: 'Volver',
      });
      if (!ok) return;
    }
    await this.ejecutar(async () => {
      const nuevo = await this.api.recalcularCupo(t.id);
      this.tercero.set(nuevo);
      await this.llenar(nuevo);
      this.aviso.open(`Cupo actual: ${formatoPesos(nuevo.cupoActual)}`, 'Cerrar', {
        duration: 4000,
      });
      this.cambiado.emit(nuevo);
      this.cargado.emit(nuevo);
    });
  }

  protected async eliminar(t: TerceroFicha): Promise<void> {
    await this.ejecutar(async () => {
      const revision = await this.api.eliminable(t.id);
      if (!revision.eliminable) {
        const puedeCerrar = t.activo && this.puedeEditar();
        const cerrar = await confirmar(this.dialogo, {
          titulo: 'No se puede eliminar',
          mensaje: `${t.nombre} no se puede eliminar porque tiene:`,
          detalles: revision.motivos,
          icono: 'info',
          aceptar: puedeCerrar ? 'Cerrarlo en su lugar' : 'Entendido',
          cancelar: puedeCerrar ? 'Volver' : null,
        });
        if (cerrar && puedeCerrar) {
          const nuevo = await this.api.actualizar(t.id, { ...this.desdeFicha(t), activo: false });
          this.tercero.set(nuevo);
          await this.llenar(nuevo);
          this.aviso.open('Tercero cerrado.', 'Cerrar', { duration: 3000 });
          this.cambiado.emit(nuevo);
          this.cargado.emit(nuevo);
        }
        return;
      }
      const ok = await confirmar(this.dialogo, {
        titulo: `Eliminar ${t.nombre}`,
        mensaje:
          'No tiene documentos ni registros en el ERP. Se borrarán el tercero, sus campos adicionales, CIIU, comerciales y su agenda. Esta acción no se puede deshacer.',
        aceptar: 'Eliminar',
        icono: 'delete',
        peligro: true,
      });
      if (!ok) return;
      await this.api.eliminar(t.id);
      this.aviso.open(`Tercero ${t.nombre} eliminado.`, 'Cerrar', { duration: 4000 });
      this.eliminado.emit(t.id);
    });
  }

  /** Datos guardados de la ficha (para cerrar sin tocar lo que se esté editando). */
  private desdeFicha(t: TerceroFicha): DatosTercero {
    const {
      id: _id,
      pais: _p,
      codigoPais: _cp,
      departamento: _d,
      ciudad: _c,
      cupoActual: _ca,
      creado: _cr,
      modificado: _m,
      creadoPor: _cpor,
      dv: _dv,
      ...datos
    } = t as TerceroFicha & { idCreadoPor?: unknown };
    delete (datos as { idCreadoPor?: unknown }).idCreadoPor;
    return datos;
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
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
}
