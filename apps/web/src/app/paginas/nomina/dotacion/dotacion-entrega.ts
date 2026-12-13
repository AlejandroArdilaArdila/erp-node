import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../../nucleo/atajos/atajo';
import { InputMoneda } from '../../../nucleo/moneda/input-moneda';
import { PanelLateral } from '../../../nucleo/panel-lateral';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import { type EntregaCompletaDotacion, type EstadoEntregaDotacion, type InfoPeriodosDotacion, type InventarioEntregaDotacion, NominaDotacionApi } from './dotacion-api';

interface FilaElemento {
  rowid: number;
  label: string;
  conMedida: boolean;
  tipo_medida_label: string;
  entregado: boolean;
  cantidad: number;
  medida: string;
}

interface Formulario {
  estado: EstadoEntregaDotacion;
  fecha: string;
  forma: string;
  bodega: number | null;
  elementos: FilaElemento[];
  emisor: number | null;
  referencia: string;
  valor: string;
  motivo: string;
  observaciones: string;
}

/**
 * Registrar (o ver) la entrega de dotación de un empleado en un periodo: entregada (física con
 * elementos, cantidades y tallas; vale o tarjeta con emisor, número y valor), no entregada con el
 * motivo, o de nuevo pendiente. Con el inventario activo muestra el producto de cada talla y su
 * existencia en la bodega elegida (al guardar, el servidor descuenta lo entregado). Solo se ve
 * (sin guardar) si el periodo está cerrado, si no tiene nomina.dotacion.write o si la entrega
 * tiene devoluciones (primero se anulan).
 *
 * Atajo: G guardar.
 */
@Component({
  selector: 'erp-dotacion-entrega',
  imports: [
    Atajo,
    FormsModule,
    InputMoneda,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatRadioModule,
    MatSelectModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <erp-panel-lateral
      [titulo]="soloVer() ? 'Entrega de dotación' : 'Registrar entrega de dotación'"
      [subtitulo]="entrega()?.nombre ?? ''"
      (cerrar)="cerrar.emit()"
    >
      @if (ocupado()) {
        <mat-progress-bar mode="indeterminate" />
      }
      @if (entrega(); as en) {
        @if (formulario(); as f) {
          <div class="formulario">
            <p class="empleado">
              <strong>{{ en.nombre }}</strong> · C.C. {{ en.cedula || '—' }}<br />
              {{ en.cargo || 'Sin cargo' }} · Grupo: {{ en.grupo || 'sin grupo' }}
            </p>
            @if (en.devoluciones && editable()) {
              <p class="alerta">
                <mat-icon>warning</mat-icon> Tiene devoluciones registradas ({{ en.devoluciones }}).
                Para cambiar la entrega, anúlelas primero desde Devoluciones.
              </p>
            }
            <mat-radio-group
              name="estado"
              [(ngModel)]="f.estado"
              [disabled]="soloVer()"
              aria-label="Estado de la entrega"
            >
              <mat-radio-button value="ENTREGADO">Entregado</mat-radio-button>
              <mat-radio-button value="NO_ENTREGADO">No se entregó</mat-radio-button>
              @if (en.estado !== 'PENDIENTE') {
                <mat-radio-button value="PENDIENTE">Dejar pendiente</mat-radio-button>
              }
            </mat-radio-group>

            @if (f.estado === 'ENTREGADO') {
              <div class="fila">
                <mat-form-field>
                  <mat-label>Fecha de entrega</mat-label>
                  <input
                    matInput
                    type="date"
                    name="fecha"
                    [max]="hoy"
                    [disabled]="soloVer()"
                    [(ngModel)]="f.fecha"
                  />
                </mat-form-field>
                <mat-form-field>
                  <mat-label>Forma de entrega</mat-label>
                  <mat-select
                    name="forma"
                    [disabled]="soloVer()"
                    [ngModel]="f.forma"
                    (ngModelChange)="cambiarForma(f, $event)"
                  >
                    @for (o of info().formas; track o.id) {
                      <mat-option [value]="o.id">{{ o.label }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
              </div>
              @if (f.forma === 'FISICA') {
                <h3>Elementos</h3>
                @if (info().inventario; as inv) {
                  <mat-form-field>
                    <mat-label>Sale de la bodega</mat-label>
                    <mat-select
                      name="bodega"
                      [disabled]="soloVer()"
                      [(ngModel)]="f.bodega"
                      (selectionChange)="consultarInventario()"
                    >
                      @for (b of inv.bodegas; track b.id) {
                        <mat-option [value]="b.id">{{ b.label }}</mat-option>
                      }
                    </mat-select>
                    <mat-hint
                      >Al guardar se descuenta del inventario lo entregado, según el producto de
                      cada talla.</mat-hint
                    >
                  </mat-form-field>
                }
                @if (!f.elementos.length) {
                  <p class="alerta">
                    <mat-icon>warning</mat-icon> El empleado no tiene elementos: asígnele un grupo
                    de dotación en su perfil o cambie la forma de entrega.
                  </p>
                } @else {
                  <table class="elementos">
                    <thead>
                      <tr>
                        <th>Elemento</th>
                        <th>Cantidad</th>
                        <th>Talla</th>
                        @if (info().inventario) {
                          <th>Inventario</th>
                        }
                      </tr>
                    </thead>
                    <tbody>
                      @for (x of f.elementos; track x.rowid) {
                        <tr>
                          <td>
                            <mat-checkbox
                              [name]="'entregado-' + x.rowid"
                              [disabled]="soloVer()"
                              [(ngModel)]="x.entregado"
                              >{{ x.label }}</mat-checkbox
                            >
                          </td>
                          <td>
                            <input
                              class="numero"
                              type="number"
                              min="1"
                              max="99"
                              [attr.aria-label]="'Cantidad de ' + x.label"
                              [name]="'cantidad-' + x.rowid"
                              [disabled]="soloVer() || !x.entregado"
                              [(ngModel)]="x.cantidad"
                            />
                          </td>
                          <td>
                            @if (x.conMedida) {
                              <input
                                class="talla"
                                maxlength="20"
                                [placeholder]="x.tipo_medida_label"
                                [attr.aria-label]="'Talla de ' + x.label"
                                [name]="'talla-' + x.rowid"
                                [disabled]="soloVer() || !x.entregado"
                                [(ngModel)]="x.medida"
                                (change)="consultarInventario()"
                              />
                            } @else {
                              <span class="tenue">Talla única</span>
                            }
                          </td>
                          @if (info().inventario) {
                            <td>
                              @if (x.entregado) {
                                @if (inventario()[x.rowid]; as i) {
                                  @if (i.fk_product === 0) {
                                    <span class="tenue">No descuenta</span>
                                  } @else if (i.fk_product === -1) {
                                    <span class="mal">Sin producto para esa talla</span>
                                  } @else {
                                    <span>{{ i.ref }}</span><br />
                                    <span [class.mal]="+(i.existencia ?? 0) < x.cantidad">{{
                                      f.bodega ? 'Hay ' + (i.existencia ?? 0) : 'Elija la bodega'
                                    }}</span>
                                  }
                                }
                              }
                            </td>
                          }
                        </tr>
                      }
                    </tbody>
                  </table>
                }
              } @else {
                <h3>{{ f.forma === 'VALE' ? 'Vale' : 'Tarjeta' }}</h3>
                <div class="fila">
                  <mat-form-field>
                    <mat-label>Emisor</mat-label>
                    <mat-select name="emisor" [disabled]="soloVer()" [(ngModel)]="f.emisor">
                      @for (e of emisores(); track e.id) {
                        <mat-option [value]="e.id">{{ e.label }}</mat-option>
                      }
                    </mat-select>
                    @if (!emisores().length) {
                      <mat-hint>No hay emisores de este tipo en la configuración.</mat-hint>
                    }
                  </mat-form-field>
                  <mat-form-field>
                    <mat-label>{{
                      f.forma === 'VALE' ? 'Número del vale' : 'Número de la tarjeta'
                    }}</mat-label>
                    <input
                      matInput
                      name="referencia"
                      maxlength="50"
                      placeholder="Opcional"
                      [disabled]="soloVer()"
                      [(ngModel)]="f.referencia"
                    />
                  </mat-form-field>
                  <mat-form-field>
                    <mat-label>Valor</mat-label>
                    <input
                      matInput
                      erpMoneda
                      name="valor"
                      [disabled]="soloVer()"
                      [(ngModel)]="f.valor"
                    />
                  </mat-form-field>
                </div>
              }
            }
            @if (f.estado === 'NO_ENTREGADO') {
              <mat-form-field>
                <mat-label>¿Por qué no se entregó?</mat-label>
                <textarea
                  matInput
                  name="motivo"
                  rows="2"
                  maxlength="255"
                  placeholder="Ej.: retirado antes de la entrega, en licencia, no se presentó"
                  [disabled]="soloVer()"
                  [(ngModel)]="f.motivo"
                ></textarea>
              </mat-form-field>
            }
            <mat-form-field>
              <mat-label>Observaciones</mat-label>
              <textarea
                matInput
                name="observaciones"
                rows="2"
                maxlength="255"
                [disabled]="soloVer()"
                [(ngModel)]="f.observaciones"
              ></textarea>
            </mat-form-field>
            @if (error(); as e) {
              <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
            }
            @if (!soloVer()) {
              <div class="acciones">
                <button
                  mat-flat-button
                  type="button"
                  erpAtajo="G"
                  [disabled]="ocupado()"
                  (click)="guardar(en, f)"
                >
                  <mat-icon>save</mat-icon> Guardar
                </button>
              </div>
            }
          </div>
        }
      } @else if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
    </erp-panel-lateral>
  `,
  styles: `
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.5rem 0;
    }
    .formulario h3 {
      margin: 0.5rem 0 0;
    }
    .empleado {
      margin: 0;
    }
    mat-radio-group {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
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
    .elementos {
      border-collapse: collapse;
      width: 100%;
    }
    .elementos th,
    .elementos td {
      text-align: left;
      padding: 0.25rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .numero {
      width: 4rem;
    }
    .talla {
      width: 8rem;
    }
    .tenue {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .mal {
      color: var(--mat-sys-error);
      font-weight: 600;
    }
    .alerta,
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }
    .alerta {
      color: #9a5b00;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class DotacionEntrega implements OnInit {
  private readonly api = inject(NominaDotacionApi);

  readonly idEntrega = input.required<number>();
  readonly info = input.required<InfoPeriodosDotacion>();
  /** Periodo abierto y permiso de registrar. */
  readonly editable = input(false);
  /** Valor por persona del periodo (se propone en vale o tarjeta). */
  readonly valorDefecto = input('0');
  readonly cerrar = output();
  readonly guardada = output<{ entrega: EntregaCompletaDotacion; mensaje: string }>();

  protected readonly entrega = signal<EntregaCompletaDotacion | null>(null);
  protected readonly formulario = signal<Formulario | null>(null);
  protected readonly inventario = signal<InventarioEntregaDotacion>({});
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly hoy = new Date().toLocaleDateString('sv-SE');
  /** Forma elegida (para la lista de emisores). */
  private readonly forma = signal('');

  /** Con devoluciones la entrega queda fija: primero se anulan. */
  protected readonly soloVer = computed(() => !this.editable() || !!this.entrega()?.devoluciones);
  protected readonly emisores = computed(() =>
    this.info().emisores.filter((e) => e.tipo === this.forma()),
  );

  async ngOnInit(): Promise<void> {
    this.ocupado.set(true);
    try {
      const en = await this.api.entregaDotacion(this.idEntrega());
      this.entrega.set(en);
      this.forma.set(en.forma_entrega);
      const f: Formulario = {
        estado: en.estado === 'PENDIENTE' ? 'ENTREGADO' : en.estado,
        fecha: (en.fecha_entrega ?? '').slice(0, 10) || this.hoy,
        forma: en.forma_entrega,
        bodega: en.fk_entrepot ?? this.info().inventario?.fk_entrepot ?? null,
        elementos: en.detalle.map((d) => ({
          rowid: d.rowid,
          label: d.label,
          conMedida: d.tipo_medida !== 'NINGUNA',
          tipo_medida_label: d.tipo_medida_label,
          entregado: !!d.entregado,
          cantidad: d.cantidad,
          medida: d.medida,
        })),
        emisor: en.fk_emisor,
        referencia: en.referencia ?? '',
        valor: Number(en.valor) > 0 ? en.valor : this.valorDefecto(),
        motivo: en.motivo ?? '',
        observaciones: en.observaciones ?? '',
      };
      this.ajustarEmisor(f);
      this.formulario.set(f);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
    await this.consultarInventario();
  }

  protected cambiarForma(f: Formulario, forma: string): void {
    f.forma = forma;
    this.forma.set(forma);
    this.ajustarEmisor(f);
  }

  /** El emisor que tenía si es de esta forma; si no, el único que haya. */
  private ajustarEmisor(f: Formulario): void {
    if (f.forma === 'FISICA') return;
    const lista = this.emisores();
    if (!lista.some((e) => e.id === f.emisor)) f.emisor = lista.length === 1 ? lista[0].id : null;
  }

  /** Producto de cada talla y existencia en la bodega elegida (solo con inventario). */
  protected async consultarInventario(): Promise<void> {
    const f = this.formulario();
    if (!this.info().inventario || !f?.elementos.length) return;
    const tallas = Object.fromEntries(
      f.elementos.filter((x) => x.conMedida).map((x) => [x.rowid, x.medida.trim().toUpperCase()]),
    );
    try {
      this.inventario.set(
        await this.api.inventarioEntregaDotacion(this.idEntrega(), f.bodega ?? 0, tallas),
      );
    } catch {
      // Es solo informativo: al guardar el servidor valida el inventario.
    }
  }

  protected async guardar(en: EntregaCompletaDotacion, f: Formulario): Promise<void> {
    const cuerpo: Record<string, unknown> = {
      rowid: en.rowid,
      estado: f.estado,
      observaciones: f.observaciones,
    };
    if (f.estado === 'NO_ENTREGADO') cuerpo['motivo'] = f.motivo.trim();
    if (f.estado === 'ENTREGADO') {
      cuerpo['fecha_entrega'] = f.fecha;
      cuerpo['forma_entrega'] = f.forma;
      if (f.forma === 'FISICA') {
        cuerpo['detalle'] = f.elementos.map((x) => ({
          rowid: x.rowid,
          entregado: x.entregado ? 1 : 0,
          cantidad: x.cantidad || 1,
          medida: x.conMedida ? x.medida : '',
        }));
        if (this.info().inventario) cuerpo['fk_entrepot'] = f.bodega ?? 0;
      } else {
        cuerpo['fk_emisor'] = f.emisor ?? 0;
        cuerpo['referencia'] = f.referencia.trim();
        cuerpo['valor'] = f.valor || '0';
      }
    }
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.registrarEntregaDotacion(cuerpo);
      this.guardada.emit({
        entrega: r,
        mensaje:
          f.estado === 'ENTREGADO'
            ? 'Entrega registrada'
            : f.estado === 'NO_ENTREGADO'
              ? 'Marcada como no entregada'
              : 'Quedó pendiente',
      });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
