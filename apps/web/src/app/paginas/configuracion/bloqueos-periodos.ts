import { HttpClient } from '@angular/common/http';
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
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';

interface Periodo {
  id: number;
  modo: string;
  desde: string;
  hasta: string;
  periodo: string;
  alcance: string;
  grupos: string[];
  alcanceTexto: string;
  estado: number;
  motivo: string;
  bloqueadoPor: string;
  fechaBloqueo: string;
  reabiertoPor: string;
  fechaReapertura: string | null;
  motivoReapertura: string | null;
  reaperturaVence: string | null;
  fechaProgramada: string | null;
  totalDebito: string;
  totalCredito: string;
  movimientos: number;
  documentos: number;
  huella: string;
  verificacion: number | null;
  fechaVerificacion: string | null;
}
interface CierreAutomatico {
  activo: boolean;
  dia: number;
  diasAviso: number;
  usuarios: number[];
}
interface Reglas {
  sinContabilizar: 'rechazar' | 'mover';
  maxHorasReapertura: number;
  volteadas: 'avisar' | 'bloquear';
  cuentasTercero: string;
}
interface Excepcion {
  id: number;
  prefijo: string;
  naturaleza: string;
  descripcion: string;
}
interface Pantalla {
  periodos: Periodo[];
  grupos: Array<{ clave: string; etiqueta: string }>;
  proteccion: { controles: number; activa: boolean; error: string };
  cierreAutomatico: CierreAutomatico;
  reglas: Reglas;
  excepciones: Excepcion[];
  usuarios: Array<{ id: number; nombre: string }>;
}
interface EntradaHistorial {
  fecha: string;
  accion: string;
  codigo: string;
  usuario: string;
  documento: string;
  detalle: string;
}

const BASE = '/api/web/contabilidad/bloqueos';
const NATURALEZAS = [
  { valor: 'debito', texto: 'Débito' },
  { valor: 'credito', texto: 'Crédito' },
  { valor: 'ambas', texto: 'Débito o crédito' },
];
const MONEDA = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const NUMERO = new Intl.NumberFormat('es-CO');
const sinTildes = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** 'YYYY-MM-DD HH:mm:ss' → '30/09/2026 14:05' (o solo la fecha si no trae hora). */
function fechaHora(texto: string | null): string {
  if (!texto) return '—';
  const [d = '', h = ''] = texto.split(' ');
  const [a, m, dia] = d.split('-');
  return `${dia}/${m}/${a}${h ? ` ${h.slice(0, 5)}` : ''}`;
}

/**
 * Bloqueos de periodos contables (reemplaza custom/integros/src/configuracion/bloqueos_conf.php),
 * etapa 1: la lista de periodos con su resumen e historial, la protección del libro contable y la
 * configuración (cierre automático, reglas del cierre y cuentas con saldo contrario permitido).
 * Bloquear, reabrir, verificar y las actas siguen en el ERP actual.
 */
@Component({
  selector: 'erp-bloqueos-periodos',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (p(); as p) {
      <p class="intro">
        Cierra un mes para que no se pueda contabilizar, modificar ni borrar nada con fecha dentro
        de él. Si necesitas un cambio, reábrelo y vuelve a bloquearlo.
      </p>

      <div class="banner" [class.ok]="p.proteccion.activa" [class.mal]="!p.proteccion.activa">
        <mat-icon>{{ p.proteccion.activa ? 'verified_user' : 'warning' }}</mat-icon>
        <div>
          @if (p.proteccion.activa) {
            <strong>Protección en base de datos activa</strong>
            <span>Los tres controles (insertar, modificar y borrar) están instalados.</span>
          } @else {
            <strong>Protección en base de datos no instalada</strong>
            <span>{{
              p.proteccion.error ||
                'La validación en el servidor sigue funcionando, pero conviene reinstalar los controles de la base de datos.'
            }}</span>
          }
        </div>
      </div>

      <p class="nota">
        <mat-icon>info</mat-icon>
        Bloquear, reabrir y verificar un periodo, y el acta del cierre, se hacen por ahora en el ERP
        actual (Configuración › Bloqueos de periodos).
      </p>

      <table class="tabla">
        <thead>
          <tr>
            <th>Periodo</th>
            <th>Alcance</th>
            <th>Estado</th>
            <th>Bloqueado por</th>
            <th>Fecha de bloqueo</th>
            <th class="num">Documentos</th>
            <th class="num">Débito</th>
            <th class="num">Crédito</th>
            <th>Integridad</th>
          </tr>
        </thead>
        <tbody>
          @for (b of p.periodos; track b.id) {
            <tr class="fila" [class.seleccionada]="abierto()?.id === b.id" (click)="abrir(b)">
              <td>{{ b.periodo }}</td>
              <td>{{ b.alcanceTexto }}</td>
              <td>
                <span [class]="'chip ' + claseEstado(b)">
                  <mat-icon>{{ iconoEstado(b) }}</mat-icon> {{ textoEstado(b) }}
                </span>
              </td>
              <td>{{ b.bloqueadoPor || '—' }}</td>
              <td>{{ fechaHora(b.fechaBloqueo) }}</td>
              <td class="num">{{ numero(b.documentos) }}</td>
              <td class="num">{{ moneda(b.totalDebito) }}</td>
              <td class="num">{{ moneda(b.totalCredito) }}</td>
              <td>
                <span [class]="'chip ' + claseIntegridad(b)">{{ textoIntegridad(b) }}</span>
              </td>
            </tr>
          } @empty {
            <tr>
              <td colspan="9" class="vacio">Todavía no hay periodos bloqueados.</td>
            </tr>
          }
        </tbody>
      </table>

      @if (puedeBloquear()) {
        <form class="tarjeta" (ngSubmit)="guardarCierre()">
          <h3><mat-icon>schedule</mat-icon> Cierre automático</h3>
          <p class="ayuda">
            Cierra solo el mes anterior el día que elijas (las áreas tienen hasta ese día para dejar
            el mes listo) y avisa por la campana del inicio. Si ese día hay pendientes no cierra:
            avisa qué falta y lo intenta de nuevo cada día.
          </p>
          <mat-slide-toggle name="activo" [(ngModel)]="cierre.activo">
            Cerrar automáticamente el mes anterior
          </mat-slide-toggle>
          <div class="fila-campos">
            <mat-form-field>
              <mat-label>Día del mes (1 a 28)</mat-label>
              <input
                matInput
                type="number"
                name="dia"
                min="1"
                max="28"
                [disabled]="!cierre.activo"
                [(ngModel)]="cierre.dia"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Avisar con N días de anticipación (0 a 10)</mat-label>
              <input
                matInput
                type="number"
                name="aviso"
                min="0"
                max="10"
                [disabled]="!cierre.activo"
                [(ngModel)]="cierre.diasAviso"
              />
            </mat-form-field>
          </div>
          <mat-form-field class="ancho">
            <mat-label>Quiénes reciben los avisos del cierre</mat-label>
            <mat-chip-grid #chips>
              @for (id of avisar(); track id) {
                <mat-chip-row (removed)="quitarUsuario(id)">
                  {{ nombreUsuario(id) }}
                  <button matChipRemove type="button" [attr.aria-label]="'Quitar ' + nombreUsuario(id)">
                    <mat-icon>cancel</mat-icon>
                  </button>
                </mat-chip-row>
              }
              <input
                placeholder="Buscar usuario…"
                name="buscarUsuario"
                [matChipInputFor]="chips"
                [matAutocomplete]="usuariosAuto"
                [ngModel]="buscaUsuario()"
                (ngModelChange)="buscaUsuario.set($event)"
              />
            </mat-chip-grid>
            <mat-autocomplete #usuariosAuto (optionSelected)="agregarUsuario($event.option.value)">
              @for (u of usuariosFiltrados(); track u.id) {
                <mat-option [value]="u.id">{{ u.nombre }}</mat-option>
              }
            </mat-autocomplete>
            <mat-hint>Vacío: quienes pueden ver los bloqueos.</mat-hint>
          </mat-form-field>
          <div class="botones">
            <button mat-flat-button type="submit" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
        </form>

        <form class="tarjeta" (ngSubmit)="guardarReglas()">
          <h3><mat-icon>balance</mat-icon> Reglas del cierre</h3>
          <p class="ayuda">
            Qué pasa cuando alguien valida o contabiliza un documento con fecha de un mes ya cerrado
            (un borrador viejo, una factura de proveedor que llegó tarde, un documento pendiente de
            contabilizar) y cuánto puede durar una reapertura. Lo ya contabilizado en un mes cerrado
            nunca se modifica.
          </p>
          <div class="fila-campos">
            <mat-form-field>
              <mat-label>Documentos sin contabilizar de un mes cerrado</mat-label>
              <mat-select name="sinContabilizar" [(ngModel)]="reglas.sinContabilizar">
                <mat-option value="rechazar">Rechazar: hay que reabrir el mes (recomendado)</mat-option>
                <mat-option value="mover">Contabilizar en el primer mes abierto</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Una reapertura dura máximo (horas)</mat-label>
              <input
                matInput
                type="number"
                name="maxHoras"
                min="1"
                max="24"
                [(ngModel)]="reglas.maxHorasReapertura"
              />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Cuenta con saldo contrario a su naturaleza</mat-label>
              <mat-select name="volteadas" [(ngModel)]="reglas.volteadas">
                <mat-option value="avisar">
                  Avisar: se puede cerrar y queda en el acta (recomendado)
                </mat-option>
                <mat-option value="bloquear">Impedir el cierre hasta corregirla</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-form-field>
              <mat-label>Cuentas que se revisan por tercero</mat-label>
              <input
                matInput
                name="cuentasTercero"
                placeholder="13,22,23,2805"
                [(ngModel)]="reglas.cuentasTercero"
              />
              <mat-hint>Prefijos separados por coma. Vacío: ninguna.</mat-hint>
            </mat-form-field>
          </div>
          <div class="botones">
            <button mat-flat-button type="submit" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar
            </button>
          </div>
        </form>

        <section class="tarjeta">
          <h3><mat-icon>swap_horiz</mat-icon> Cuentas con saldo contrario permitido</h3>
          <p class="ayuda">
            Al cerrar se revisa que cada cuenta tenga el saldo de su naturaleza (clases 1, 5, 6 y 7
            débito; 2, 3 y 4 crédito). Aquí van las excepciones: cuentas que por su naturaleza o por
            política de la empresa pueden tener otro saldo. Un prefijo aplica a todas sus subcuentas
            (1592 cubre 159205, 15920501…).
          </p>
          <form class="fila-campos" (ngSubmit)="guardarExcepcion()">
            <mat-form-field>
              <mat-label>Cuenta o prefijo</mat-label>
              <input matInput name="prefijo" maxlength="10" required [(ngModel)]="excepcion.prefijo" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Saldo permitido</mat-label>
              <mat-select name="naturaleza" [(ngModel)]="excepcion.naturaleza">
                @for (n of naturalezas; track n.valor) {
                  <mat-option [value]="n.valor">{{ n.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field class="largo">
              <mat-label>Descripción</mat-label>
              <input matInput name="descripcion" maxlength="255" [(ngModel)]="excepcion.descripcion" />
            </mat-form-field>
            <div class="botones">
              @if (editandoExcepcion() !== null) {
                <button mat-button type="button" (click)="limpiarExcepcion()">Cancelar</button>
              }
              <button mat-flat-button type="submit" [disabled]="ocupado()">
                <mat-icon>{{ editandoExcepcion() === null ? 'add' : 'save' }}</mat-icon>
                {{ editandoExcepcion() === null ? 'Agregar' : 'Guardar cambios' }}
              </button>
            </div>
          </form>
          <table class="tabla">
            <thead>
              <tr>
                <th>Cuenta o prefijo</th>
                <th>Saldo permitido</th>
                <th>Descripción</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (e of p.excepciones; track e.id) {
                <tr [class.seleccionada]="editandoExcepcion() === e.id">
                  <td>{{ e.prefijo }}</td>
                  <td>{{ textoNaturaleza(e.naturaleza) }}</td>
                  <td>{{ e.descripcion }}</td>
                  <td class="acciones">
                    <button mat-icon-button matTooltip="Editar" (click)="editarExcepcion(e)">
                      <mat-icon>edit</mat-icon>
                    </button>
                    <button mat-icon-button matTooltip="Eliminar" (click)="eliminarExcepcion(e)">
                      <mat-icon>delete</mat-icon>
                    </button>
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="4" class="vacio">No hay excepciones.</td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      }
    }

    @if (abierto(); as b) {
      <erp-panel-lateral [titulo]="b.periodo" subtitulo="Bloqueo de periodo" (cerrar)="cerrar()">
        <div class="resumen">
          <div class="bloque">
            <h4>Bloqueo</h4>
            <dl>
              <dt>Periodo</dt>
              <dd>{{ b.periodo }}</dd>
              <dt>Alcance</dt>
              <dd>{{ b.alcanceTexto }}</dd>
              <dt>Estado</dt>
              <dd>
                <span [class]="'chip ' + claseEstado(b)">
                  <mat-icon>{{ iconoEstado(b) }}</mat-icon> {{ textoEstado(b) }}
                </span>
              </dd>
              <dt>Bloqueado por</dt>
              <dd>{{ b.bloqueadoPor || '—' }}</dd>
              <dt>Fecha de bloqueo</dt>
              <dd>{{ fechaHora(b.fechaBloqueo) }}</dd>
              <dt>Motivo</dt>
              <dd class="saltos">{{ b.motivo || '—' }}</dd>
            </dl>
          </div>
          <div class="bloque">
            <h4>Totales de la foto</h4>
            <dl>
              <dt>Movimientos</dt>
              <dd class="num">{{ numero(b.movimientos) }}</dd>
              <dt>Documentos</dt>
              <dd class="num">{{ numero(b.documentos) }}</dd>
              <dt>Débito</dt>
              <dd class="num">{{ moneda(b.totalDebito) }}</dd>
              <dt>Crédito</dt>
              <dd class="num">{{ moneda(b.totalCredito) }}</dd>
            </dl>
          </div>
          <div class="bloque">
            <h4>Integridad</h4>
            <dl>
              <dt>Comparación</dt>
              <dd><span [class]="'chip ' + claseIntegridad(b)">{{ textoIntegridad(b) }}</span></dd>
              <dt>Última verificación</dt>
              <dd>{{ fechaHora(b.fechaVerificacion) }}</dd>
              <dt>Huella</dt>
              <dd class="huella">{{ b.huella || '—' }}</dd>
            </dl>
          </div>
          <div class="bloque">
            <h4>Reapertura</h4>
            <dl>
              @if (b.estado === 0) {
                <dt>Reabierto por</dt>
                <dd>{{ b.reabiertoPor || '—' }}</dd>
                <dt>Fecha de reapertura</dt>
                <dd>{{ fechaHora(b.fechaReapertura) }}</dd>
                <dt>Se rebloquea</dt>
                <dd>{{ b.reaperturaVence ? fechaHora(b.reaperturaVence) : 'Sin vencimiento' }}</dd>
                <dt>Motivo</dt>
                <dd class="saltos">{{ b.motivoReapertura || '—' }}</dd>
              } @else {
                <dt>Reapertura</dt>
                <dd>Sin reapertura</dd>
              }
            </dl>
          </div>
        </div>
        <h4 class="titulo-historial">Historial</h4>
        <table class="tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Acción</th>
              <th>Usuario</th>
              <th>Documento</th>
              <th>Detalle</th>
            </tr>
          </thead>
          <tbody>
            @for (h of historial(); track $index) {
              <tr>
                <td>{{ fechaHora(h.fecha) }}</td>
                <td>{{ h.accion }}</td>
                <td>{{ h.usuario || '—' }}</td>
                <td>{{ h.documento || '—' }}</td>
                <td class="saltos">{{ h.detalle }}</td>
              </tr>
            } @empty {
              <tr>
                <td colspan="5" class="vacio">Sin movimientos en el historial.</td>
              </tr>
            }
          </tbody>
        </table>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .intro,
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .ayuda {
      font-size: 0.875rem;
      margin-bottom: 0.75rem;
    }
    .banner,
    .nota {
      display: flex;
      gap: 0.75rem;
      align-items: center;
      padding: 0.6rem 1rem;
      margin: 0;
    }
    .banner div {
      display: flex;
      flex-direction: column;
    }
    .banner.ok {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .banner.mal {
      background: color-mix(in srgb, var(--mat-sys-error) 10%, transparent);
      color: var(--mat-sys-error);
    }
    .nota {
      background: var(--erp-info-fondo);
      color: var(--erp-info);
      font-size: 0.875rem;
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila-campos {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
      margin-top: 0.75rem;
    }
    .fila-campos mat-form-field {
      flex: 1;
      min-width: 14rem;
    }
    .fila-campos .largo {
      flex: 2;
    }
    .ancho {
      width: 100%;
    }
    .botones {
      display: flex;
      gap: 0.5rem;
      justify-content: flex-end;
      margin-bottom: 1.25rem;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
      background: var(--mat-sys-surface);
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.5rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
      vertical-align: top;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
    }
    .fila {
      cursor: pointer;
    }
    .fila:hover td,
    .seleccionada td {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
    }
    .acciones {
      width: 1%;
      white-space: nowrap;
    }
    .vacio {
      text-align: center !important;
      color: var(--mat-sys-on-surface-variant);
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      font-weight: 500;
      white-space: nowrap;
    }
    .chip mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .chip.exito {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .chip.info {
      background: var(--erp-info-fondo);
      color: var(--erp-info);
    }
    .chip.alerta {
      background: color-mix(in srgb, #b26a00 14%, transparent);
      color: #8a5300;
    }
    .chip.error {
      background: color-mix(in srgb, var(--mat-sys-error) 10%, transparent);
      color: var(--mat-sys-error);
    }
    .chip.neutro {
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
      gap: 1rem;
    }
    .bloque {
      padding: 0.5rem 0.75rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h4 {
      margin: 0 0 0.5rem;
      font-size: 0.8rem;
      font-weight: 600;
      text-transform: uppercase;
      color: var(--mat-sys-on-surface-variant);
    }
    dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 0.75rem;
      margin: 0;
      font-size: 0.875rem;
    }
    dt {
      color: var(--mat-sys-on-surface-variant);
    }
    dd {
      margin: 0;
    }
    .saltos {
      white-space: pre-line;
    }
    .huella {
      font-family: monospace;
      font-size: 0.75rem;
      word-break: break-all;
    }
    .titulo-historial {
      margin-top: 1.25rem;
    }
  `,
})
export class BloqueosPeriodos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  private readonly sesion = inject(SesionService);

  protected readonly p = signal<Pantalla | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly abierto = signal<Periodo | null>(null);
  protected readonly historial = signal<EntradaHistorial[]>([]);
  protected readonly puedeBloquear = computed(() =>
    this.sesion.tiene('integros.bloqueoperiodos.bloquear'),
  );
  protected readonly naturalezas = NATURALEZAS;

  protected cierre: CierreAutomatico = { activo: false, dia: 8, diasAviso: 3, usuarios: [] };
  protected readonly avisar = signal<number[]>([]);
  protected readonly buscaUsuario = signal('');
  protected readonly usuariosFiltrados = computed(() => {
    const q = sinTildes(String(this.buscaUsuario() ?? '').trim());
    const l = (this.p()?.usuarios ?? []).filter((u) => !this.avisar().includes(u.id));
    return (q ? l.filter((u) => sinTildes(u.nombre).includes(q)) : l).slice(0, 50);
  });
  protected reglas: Reglas = {
    sinContabilizar: 'rechazar',
    maxHorasReapertura: 5,
    volteadas: 'avisar',
    cuentasTercero: '',
  };
  protected excepcion = { prefijo: '', naturaleza: 'ambas', descripcion: '' };
  protected readonly editandoExcepcion = signal<number | null>(null);

  protected readonly fechaHora = fechaHora;

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.ocupado.set(true);
    try {
      const p = await firstValueFrom(this.http.get<Pantalla>(BASE));
      this.p.set(p);
      this.cierre = { ...p.cierreAutomatico };
      this.avisar.set([...p.cierreAutomatico.usuarios]);
      this.reglas = { ...p.reglas };
      this.error.set(null);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private async hacer<T>(peticion: () => Promise<T>, mensaje: string): Promise<T | null> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await peticion();
      this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
      return r;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return null;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected moneda(v: string): string {
    return MONEDA.format(Number(v || 0)).replace(/ /g, ' ');
  }

  protected numero(v: number): string {
    return NUMERO.format(v);
  }

  protected textoEstado(b: Periodo): string {
    if (b.estado === 1) return 'Bloqueado';
    if (b.estado === 2) return `Programado para ${fechaHora(b.fechaProgramada)}`;
    if (b.estado === 3) return 'Programación cancelada';
    return b.reaperturaVence ? `Reabierto hasta ${fechaHora(b.reaperturaVence)}` : 'Reabierto';
  }

  protected iconoEstado(b: Periodo): string {
    return (['lock_open', 'lock', 'schedule', 'block'] as const)[b.estado] ?? 'help';
  }

  protected claseEstado(b: Periodo): string {
    return (['alerta', 'exito', 'info', 'neutro'] as const)[b.estado] ?? 'neutro';
  }

  protected textoIntegridad(b: Periodo): string {
    if (b.verificacion === 1) return 'Igual a la foto';
    if (b.verificacion === 2) return 'Con diferencias';
    return 'Sin verificar';
  }

  protected claseIntegridad(b: Periodo): string {
    return b.verificacion === 1 ? 'exito' : b.verificacion === 2 ? 'error' : 'neutro';
  }

  protected async abrir(b: Periodo): Promise<void> {
    this.abierto.set(b);
    this.historial.set([]);
    try {
      this.historial.set(
        await firstValueFrom(this.http.get<EntradaHistorial[]>(`${BASE}/${b.id}/historial`)),
      );
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected cerrar(): void {
    this.abierto.set(null);
  }

  protected nombreUsuario(id: number): string {
    return this.p()?.usuarios.find((u) => u.id === id)?.nombre ?? `Usuario #${id}`;
  }

  protected agregarUsuario(id: number): void {
    this.avisar.update((l) => (l.includes(id) ? l : [...l, id]));
    this.buscaUsuario.set('');
  }

  protected quitarUsuario(id: number): void {
    this.avisar.update((l) => l.filter((x) => x !== id));
  }

  protected async guardarCierre(): Promise<void> {
    const r = await this.hacer(
      () =>
        firstValueFrom(
          this.http.put<CierreAutomatico>(`${BASE}/cierre-automatico`, {
            ...this.cierre,
            usuarios: this.avisar(),
          }),
        ),
      'Configuración del cierre automático guardada.',
    );
    if (r) {
      this.cierre = { ...r };
      this.avisar.set([...r.usuarios]);
    }
  }

  protected async guardarReglas(): Promise<void> {
    const r = await this.hacer(
      () => firstValueFrom(this.http.put<Reglas>(`${BASE}/reglas`, this.reglas)),
      'Regla guardada.',
    );
    if (r) this.reglas = { ...r };
  }

  protected textoNaturaleza(v: string): string {
    return NATURALEZAS.find((n) => n.valor === v)?.texto ?? v;
  }

  protected editarExcepcion(e: Excepcion): void {
    this.editandoExcepcion.set(e.id);
    this.excepcion = { prefijo: e.prefijo, naturaleza: e.naturaleza, descripcion: e.descripcion };
  }

  protected limpiarExcepcion(): void {
    this.editandoExcepcion.set(null);
    this.excepcion = { prefijo: '', naturaleza: 'ambas', descripcion: '' };
  }

  private ponerExcepciones(l: Excepcion[]): void {
    this.p.update((p) => (p ? { ...p, excepciones: l } : p));
  }

  protected async guardarExcepcion(): Promise<void> {
    const id = this.editandoExcepcion();
    const r = await this.hacer(
      () =>
        firstValueFrom(
          id === null
            ? this.http.post<Excepcion[]>(`${BASE}/excepciones`, this.excepcion)
            : this.http.put<Excepcion[]>(`${BASE}/excepciones/${id}`, this.excepcion),
        ),
      'Excepción guardada.',
    );
    if (r) {
      this.ponerExcepciones(r);
      this.limpiarExcepcion();
    }
  }

  protected async eliminarExcepcion(e: Excepcion): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar excepción',
      mensaje: `¿Eliminar la excepción del prefijo ${e.prefijo}? Al cerrar se volverá a revisar su saldo.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const r = await this.hacer(
      () => firstValueFrom(this.http.delete<Excepcion[]>(`${BASE}/excepciones/${e.id}`)),
      'Excepción eliminada.',
    );
    if (r) {
      this.ponerExcepciones(r);
      if (this.editandoExcepcion() === e.id) this.limpiarExcepcion();
    }
  }
}
