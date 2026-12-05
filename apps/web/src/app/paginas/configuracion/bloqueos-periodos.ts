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
import { MatButtonToggleModule } from '@angular/material/button-toggle';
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
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { descargarArchivo, ListadoDian, SimulacionCierre, TardiosCierre } from './informes-cierre';
import { NuevoBloqueo } from './nuevo-bloqueo';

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
interface SaldoCuenta {
  cuenta: string;
  debitoFoto: string;
  creditoFoto: string;
  debitoActual: string;
  creditoActual: string;
  diferencia: string;
}
interface DocumentoCambiado {
  docType: string;
  tipo: string;
  numero: number;
  ref: string | null;
  debitoAntes: string | null;
  creditoAntes: string | null;
  debitoDespues: string | null;
  creditoDespues: string | null;
  cambio: string;
}
type Pestana = 'resumen' | 'saldos' | 'documentos' | 'historial';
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
const sinTildes = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** 'YYYY-MM-DD HH:mm:ss' → '30/09/2026 14:05' (o solo la fecha si no trae hora). */
function fechaHora(texto: string | null): string {
  if (!texto) return '—';
  const [d = '', h = ''] = texto.split(' ');
  const [a, m, dia] = d.split('-');
  return `${dia}/${m}/${a}${h ? ` ${h.slice(0, 5)}` : ''}`;
}

/**
 * Bloqueos de periodos contables (reemplaza custom/integros/src/configuracion/bloqueos_conf.php):
 * la lista de periodos con su resumen, saldos, documentos e historial; bloquear (con la revisión
 * del periodo), programar, reabrir, volver a bloquear y verificar; la protección del libro contable
 * y la configuración (cierre automático, reglas del cierre y cuentas con saldo contrario
 * permitido); el acta del cierre en PDF y su anexo en Excel, la simulación del cierre, los
 * documentos tardíos y la comparación con el listado de la DIAN.
 */
@Component({
  selector: 'erp-bloqueos-periodos',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    ListadoDian,
    NuevoBloqueo,
    PanelLateral,
    SimulacionCierre,
    TardiosCierre,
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

      @if (puedeBloquear()) {
        @if (nuevo()) {
          <erp-nuevo-bloqueo
            [grupos]="p.grupos"
            (creado)="alCrear()"
            (cancelar)="nuevo.set(false)"
          />
        } @else {
          <div class="botones arriba">
            <button mat-flat-button type="button" (click)="nuevo.set(true)">
              <mat-icon>add</mat-icon> Nuevo bloqueo
            </button>
          </div>
        }
      }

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

      <erp-simulacion-cierre />
      <erp-tardios-cierre [puedeEditar]="puedeBloquear()" [usuarios]="p.usuarios" />
      <erp-listado-dian [puedeEditar]="puedeBloquear()" />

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
                  <button
                    matChipRemove
                    type="button"
                    [attr.aria-label]="'Quitar ' + nombreUsuario(id)"
                  >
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
                <mat-option value="rechazar"
                  >Rechazar: hay que reabrir el mes (recomendado)</mat-option
                >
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
              <input
                matInput
                name="prefijo"
                maxlength="10"
                required
                [(ngModel)]="excepcion.prefijo"
              />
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
              <input
                matInput
                name="descripcion"
                maxlength="255"
                [(ngModel)]="excepcion.descripcion"
              />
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
        <div class="acciones-panel">
          @if (b.estado === 0 || b.estado === 1) {
            <button
              mat-stroked-button
              type="button"
              (click)="descargar(b, 'acta')"
              [disabled]="ocupado()"
            >
              <mat-icon>picture_as_pdf</mat-icon> Acta PDF
            </button>
            @if (b.huella) {
              <button
                mat-stroked-button
                type="button"
                (click)="descargar(b, 'anexo')"
                [disabled]="ocupado()"
              >
                <mat-icon>table_view</mat-icon> Anexo Excel
              </button>
            }
          }
          @if (b.estado === 1 && puedeReabrir()) {
            <button
              mat-stroked-button
              type="button"
              (click)="reabriendo.set(true)"
              [disabled]="ocupado()"
            >
              <mat-icon>lock_open</mat-icon> Reabrir
            </button>
          }
          @if (b.estado === 0 && puedeBloquear()) {
            <button mat-flat-button type="button" (click)="rebloquear(b)" [disabled]="ocupado()">
              <mat-icon>lock</mat-icon> Volver a bloquear
            </button>
          }
          @if ((b.estado === 0 || b.estado === 1) && puedeBloquear()) {
            <button mat-stroked-button type="button" (click)="verificar(b)" [disabled]="ocupado()">
              <mat-icon>fact_check</mat-icon> Verificar ahora
            </button>
          }
          @if (b.estado === 2 && puedeBloquear()) {
            <button
              mat-stroked-button
              type="button"
              (click)="cancelarProgramado(b)"
              [disabled]="ocupado()"
            >
              <mat-icon>event_busy</mat-icon> Cancelar programación
            </button>
          }
        </div>
        @if (reabriendo() && b.estado === 1) {
          <form class="tarjeta reabrir" (ngSubmit)="reabrir(b)">
            <h3><mat-icon>lock_open</mat-icon> Reabrir {{ b.periodo }}</h3>
            <p class="ayuda">
              Mientras esté abierto se puede contabilizar, modificar y borrar con fechas del
              periodo. Al vencer se vuelve a bloquear solo, con una foto nueva comparada con la
              anterior.
            </p>
            <div class="fila-campos">
              <mat-form-field class="largo">
                <mat-label>Por qué lo reabres</mat-label>
                <input matInput name="motivoReapertura" required [(ngModel)]="reapertura.motivo" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Se vuelve a bloquear</mat-label>
                <mat-select name="horas" [(ngModel)]="reapertura.horas">
                  @for (h of opcionesHoras(); track h.valor) {
                    <mat-option [value]="h.valor">{{ h.texto }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            </div>
            <div class="botones">
              <button mat-button type="button" (click)="reabriendo.set(false)">Cancelar</button>
              <button mat-flat-button type="submit" [disabled]="ocupado()">
                <mat-icon>lock_open</mat-icon> Reabrir
              </button>
            </div>
          </form>
        }
        <mat-button-toggle-group
          class="pestanas"
          aria-label="Vista del bloqueo"
          [value]="pestana()"
          (change)="verPestana(b, $event.value)"
        >
          <mat-button-toggle value="resumen">Resumen</mat-button-toggle>
          <mat-button-toggle value="saldos">Saldos por cuenta</mat-button-toggle>
          <mat-button-toggle value="documentos">Documentos</mat-button-toggle>
          <mat-button-toggle value="historial">Historial</mat-button-toggle>
        </mat-button-toggle-group>
        @switch (pestana()) {
          @case ('saldos') {
            <p class="ayuda">
              Saldo de cada cuenta en la foto del bloqueo contra el libro de hoy. Una diferencia
              indica que algo cambió en el periodo desde la foto.
            </p>
            <mat-checkbox
              name="soloDif"
              [ngModel]="soloDiferencias()"
              (ngModelChange)="soloDiferencias.set($event)"
            >
              Solo cuentas con diferencia
            </mat-checkbox>
            <table class="tabla">
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th class="num">Débito foto</th>
                  <th class="num">Crédito foto</th>
                  <th class="num">Débito hoy</th>
                  <th class="num">Crédito hoy</th>
                  <th class="num">Diferencia</th>
                </tr>
              </thead>
              <tbody>
                @for (s of saldosVisibles(); track s.cuenta) {
                  <tr [class.cambio]="s.diferencia !== '0'">
                    <td>{{ s.cuenta }}</td>
                    <td class="num">{{ moneda(s.debitoFoto) }}</td>
                    <td class="num">{{ moneda(s.creditoFoto) }}</td>
                    <td class="num">{{ moneda(s.debitoActual) }}</td>
                    <td class="num">{{ moneda(s.creditoActual) }}</td>
                    <td class="num">{{ moneda(s.diferencia) }}</td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="6" class="vacio">
                      {{ saldos() === null ? 'Cargando…' : 'Sin cuentas que mostrar.' }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @case ('documentos') {
            <p class="ayuda">
              Documentos del periodo que cambiaron, aparecieron o desaparecieron desde la foto del
              bloqueo.
            </p>
            <table class="tabla">
              <thead>
                <tr>
                  <th>Cambio</th>
                  <th>Tipo</th>
                  <th>Documento</th>
                  <th class="num">Débito antes</th>
                  <th class="num">Débito hoy</th>
                  <th class="num">Crédito antes</th>
                  <th class="num">Crédito hoy</th>
                </tr>
              </thead>
              <tbody>
                @for (d of documentos() ?? []; track d.docType + d.numero) {
                  <tr>
                    <td>{{ d.cambio }}</td>
                    <td>{{ d.tipo }}</td>
                    <td>{{ d.ref || '#' + d.numero }}</td>
                    <td class="num">{{ d.debitoAntes === null ? '—' : moneda(d.debitoAntes) }}</td>
                    <td class="num">
                      {{ d.debitoDespues === null ? '—' : moneda(d.debitoDespues) }}
                    </td>
                    <td class="num">
                      {{ d.creditoAntes === null ? '—' : moneda(d.creditoAntes) }}
                    </td>
                    <td class="num">
                      {{ d.creditoDespues === null ? '—' : moneda(d.creditoDespues) }}
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="7" class="vacio">
                      {{
                        documentos() === null
                          ? 'Cargando…'
                          : 'Ningún documento cambió desde la foto.'
                      }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @case ('historial') {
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
          }
          @default {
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
                  <dd>
                    <span [class]="'chip ' + claseIntegridad(b)">{{ textoIntegridad(b) }}</span>
                  </dd>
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
                    <dd>
                      {{ b.reaperturaVence ? fechaHora(b.reaperturaVence) : 'Sin vencimiento' }}
                    </dd>
                    <dt>Motivo</dt>
                    <dd class="saltos">{{ b.motivoReapertura || '—' }}</dd>
                  } @else {
                    <dt>Reapertura</dt>
                    <dd>Sin reapertura</dd>
                  }
                </dl>
              </div>
            </div>
          }
        }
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
    .banner {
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
    .arriba {
      margin: 0;
    }
    .acciones-panel {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 0.75rem;
    }
    .acciones-panel:empty {
      display: none;
    }
    .reabrir {
      margin-bottom: 0.75rem;
    }
    .pestanas {
      margin-bottom: 0.75rem;
    }
    .cambio td {
      background: color-mix(in srgb, var(--mat-sys-error) 8%, transparent);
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
  protected readonly puedeReabrir = computed(() =>
    this.sesion.tiene('integros.bloqueoperiodos.reabrir'),
  );
  protected readonly nuevo = signal(false);
  protected readonly reabriendo = signal(false);
  protected reapertura = { motivo: '', horas: 1 };
  /** 'En 30 minutos' y de 1 hora al máximo configurado (opciones de integros). */
  protected readonly opcionesHoras = computed(() => {
    const max = this.p()?.reglas.maxHorasReapertura ?? 5;
    return [
      { valor: 0.5, texto: 'En 30 minutos' },
      ...Array.from({ length: max }, (_, i) => ({
        valor: i + 1,
        texto: i === 0 ? 'En 1 hora' : `En ${i + 1} horas`,
      })),
    ];
  });
  protected readonly pestana = signal<Pestana>('resumen');
  protected readonly saldos = signal<SaldoCuenta[] | null>(null);
  protected readonly documentos = signal<DocumentoCambiado[] | null>(null);
  protected readonly soloDiferencias = signal(false);
  protected readonly saldosVisibles = computed(() => {
    const l = this.saldos() ?? [];
    return this.soloDiferencias() ? l.filter((s) => Number(s.diferencia) !== 0) : l;
  });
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

  /** Hace la petición y avisa con `mensaje` o, si es null, con el mensaje de la respuesta. */
  private async hacer<T>(peticion: () => Promise<T>, mensaje: string | null): Promise<T | null> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await peticion();
      const texto = mensaje ?? (r as { mensaje?: string } | null)?.mensaje ?? 'Listo.';
      this.aviso.open(texto, 'Cerrar', { duration: 6000 });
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
    this.reabriendo.set(false);
    this.reapertura = { motivo: '', horas: 1 };
    this.historial.set([]);
    this.saldos.set(null);
    this.documentos.set(null);
    await this.verPestana(b, this.pestana());
  }

  protected cerrar(): void {
    this.abierto.set(null);
  }

  /** Acta del cierre en PDF o su anexo en Excel. */
  protected async descargar(b: Periodo, que: 'acta' | 'anexo'): Promise<void> {
    await this.hacer(
      () => descargarArchivo(this.http, `${BASE}/${b.id}/${que}`),
      que === 'acta' ? 'Acta descargada.' : 'Anexo descargado.',
    );
  }

  /** Carga lo que muestra la pestaña elegida. */
  protected async verPestana(b: Periodo, pestana: Pestana): Promise<void> {
    this.pestana.set(pestana);
    try {
      if (pestana === 'historial') {
        this.historial.set(
          await firstValueFrom(this.http.get<EntradaHistorial[]>(`${BASE}/${b.id}/historial`)),
        );
      } else if (pestana === 'saldos') {
        this.saldos.set(null);
        this.saldos.set(
          await firstValueFrom(this.http.get<SaldoCuenta[]>(`${BASE}/${b.id}/saldos`)),
        );
      } else if (pestana === 'documentos') {
        this.documentos.set(null);
        this.documentos.set(
          await firstValueFrom(this.http.get<DocumentoCambiado[]>(`${BASE}/${b.id}/documentos`)),
        );
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async alCrear(): Promise<void> {
    this.nuevo.set(false);
    await this.cargar();
  }

  /** Recarga la lista y el bloqueo abierto después de una acción. */
  private async refrescar(id: number): Promise<void> {
    await this.cargar();
    const b = this.p()?.periodos.find((x) => x.id === id) ?? null;
    if (b) await this.abrir(b);
    else this.abierto.set(null);
  }

  protected async reabrir(b: Periodo): Promise<void> {
    const r = await this.hacer(
      () =>
        firstValueFrom(
          this.http.post<{ mensaje: string }>(`${BASE}/${b.id}/reabrir`, this.reapertura),
        ),
      null,
    );
    if (r) await this.refrescar(b.id);
  }

  protected async rebloquear(b: Periodo): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Volver a bloquear',
      mensaje: `Se toma una foto nueva de ${b.periodo} y se compara con la anterior. Nadie podrá volver a contabilizar en el periodo.`,
      aceptar: 'Bloquear',
    });
    if (!si) return;
    const r = await this.hacer(
      () => firstValueFrom(this.http.post<{ mensaje: string }>(`${BASE}/${b.id}/rebloquear`, {})),
      null,
    );
    if (r) await this.refrescar(b.id);
  }

  protected async verificar(b: Periodo): Promise<void> {
    const r = await this.hacer(
      () =>
        firstValueFrom(
          this.http.post<{ igual: boolean; mensaje: string }>(`${BASE}/${b.id}/verificar`, {}),
        ),
      null,
    );
    if (r) await this.refrescar(b.id);
  }

  protected async cancelarProgramado(b: Periodo): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Cancelar programación',
      mensaje: `¿Cancelar el bloqueo de ${b.periodo} programado para ${fechaHora(b.fechaProgramada)}? Queda en el historial.`,
      aceptar: 'Cancelar programación',
      cancelar: 'Volver',
      peligro: true,
    });
    if (!si) return;
    const r = await this.hacer(
      () => firstValueFrom(this.http.post<{ mensaje: string }>(`${BASE}/${b.id}/cancelar`, {})),
      null,
    );
    if (r) await this.refrescar(b.id);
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
