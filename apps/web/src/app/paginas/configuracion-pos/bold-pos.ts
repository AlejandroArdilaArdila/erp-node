import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../nucleo/sesion.service';

type Guardada =
  | 'llave_identidad_datafono'
  | 'llave_secreta_datafono'
  | 'llave_secreta_boton'
  | 'llave_identidad_pagos'
  | 'llave_secreta_pagos';
interface Configuracion {
  sucursal: number;
  existe: boolean;
  ambiente: string;
  identidadBoton: string;
  guardadas: Record<Guardada, boolean>;
  user_email: string;
  terminal_model: string;
  terminal_serial: string;
  metodo_pago: string;
  impresion_modo: string;
  impresion_tamano_qr: number;
  impresion_lineas_arriba: number;
  impresion_lineas_final: number;
  impresion_mostrar_cliente: boolean;
  impresion_mostrar_total: boolean;
  impresion_texto_pie: string;
  activo: boolean;
}
interface Pantalla {
  sucursalesActivas: boolean;
  sucursales: Array<{ id: number; nombre: string; ambiente: string | null; datafono: string; activo: boolean }>;
  configuracion: Configuracion;
  metodos: Array<{
    ref: string;
    nombre: string;
    categorias: string;
    medioPagoDian: string | null;
    cuentaContable: string;
    cerrada: boolean;
  }>;
  faltantes: string[];
  nombreEmpresa: string;
  avisos?: string[];
}
interface Terminal {
  name?: string;
  terminal_model?: string;
  terminal_serial?: string;
  status?: string;
}

const BASE = '/api/web/configuracion-pos/bold';
const METODOS: Array<{ valor: string; texto: string }> = [
  { valor: '', texto: 'Elegir en el datáfono' },
  { valor: 'POS', texto: 'Tarjeta (POS)' },
  { valor: 'NEQUI', texto: 'Nequi' },
  { valor: 'DAVIPLATA', texto: 'Daviplata' },
  { valor: 'PAY_BY_QR_BOLD', texto: 'QR Bold' },
  { valor: 'PAY_BY_LINK', texto: 'Link de pago' },
];

/**
 * Bold (reemplaza integrospos/admin/bold.php): llaves del API Datáfono, del Botón / Link de pagos y del
 * API Pagos en línea (no se muestran: vacías = se conservan), correo del usuario Bold, datáfono
 * (consultable en Bold), método de pago predeterminado e impresión de la tirilla del QR, global o por
 * sucursal.
 */
@Component({
  selector: 'erp-bold-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (errores().length > 0) {
      <div class="error" role="alert">
        @for (e of errores(); track $index) {
          <p><mat-icon>error</mat-icon> {{ e }}</p>
        }
      </div>
    }
    @if (p(); as p) {
      @if (p.sucursalesActivas) {
        <section class="tarjeta">
          <h3>Sucursales <small>Bold se configura por sucursal</small></h3>
          <table class="tabla">
            <thead>
              <tr><th>Sucursal</th><th>Ambiente</th><th>Datáfono</th><th>Activo</th></tr>
            </thead>
            <tbody>
              @for (s of p.sucursales; track s.id) {
                <tr class="clic" [class.sel]="s.id === f.sucursal" (click)="cargar(s.id)">
                  <td>{{ s.nombre }}</td>
                  <td>{{ s.ambiente ?? 'Sin configurar' }}</td>
                  <td>{{ s.datafono }}</td>
                  <td>{{ s.activo ? 'Sí' : 'No' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      }
      <form (ngSubmit)="guardar()">
        <div class="rejilla">
          <section class="tarjeta">
            <h3>{{ p.sucursalesActivas ? 'Sucursal: ' + nombreSucursal() : 'Configuración global' }}</h3>
            <mat-form-field>
              <mat-label>Ambiente</mat-label>
              <mat-select name="ambiente" [(ngModel)]="f.ambiente">
                <mat-option value="pruebas">Pruebas (llaves de pruebas)</mat-option>
                <mat-option value="produccion">Producción</mat-option>
              </mat-select>
            </mat-form-field>
            <mat-slide-toggle name="activo" [(ngModel)]="f.activo">Activo</mat-slide-toggle>

            <h4>API Datáfono</h4>
            <mat-form-field>
              <mat-label>Llave de identidad</mat-label>
              <input matInput type="password" autocomplete="new-password" name="idDat" [placeholder]="ph('llave_identidad_datafono')" [(ngModel)]="nuevas.identidadDatafono" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Llave secreta</mat-label>
              <input matInput type="password" autocomplete="new-password" name="secDat" [placeholder]="ph('llave_secreta_datafono')" [(ngModel)]="nuevas.secretaDatafono" />
            </mat-form-field>
            @if (f.guardadas.llave_identidad_datafono) {
              <mat-checkbox name="qDat" [(ngModel)]="quitar.datafono">Quitar las llaves del API Datáfono</mat-checkbox>
            }

            <h4>Botón / Link de pagos</h4>
            <mat-form-field>
              <mat-label>Llave de identidad</mat-label>
              <input matInput name="idBoton" autocomplete="off" [(ngModel)]="f.identidadBoton" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Llave secreta</mat-label>
              <input matInput type="password" autocomplete="new-password" name="secBoton" [placeholder]="ph('llave_secreta_boton')" [(ngModel)]="nuevas.secretaBoton" />
            </mat-form-field>
            @if (f.identidadBoton || f.guardadas.llave_secreta_boton) {
              <mat-checkbox name="qBoton" [(ngModel)]="quitar.boton">Quitar las llaves del botón</mat-checkbox>
            }

            <h4>API Pagos en línea (QR Bre-B)</h4>
            <mat-form-field>
              <mat-label>Llave de identidad</mat-label>
              <input matInput type="password" autocomplete="new-password" name="idPagos" [placeholder]="ph('llave_identidad_pagos')" [(ngModel)]="nuevas.identidadPagos" />
            </mat-form-field>
            <mat-form-field>
              <mat-label>Llave secreta</mat-label>
              <input matInput type="password" autocomplete="new-password" name="secPagos" [placeholder]="ph('llave_secreta_pagos')" [(ngModel)]="nuevas.secretaPagos" />
            </mat-form-field>
            @if (f.guardadas.llave_identidad_pagos) {
              <mat-checkbox name="qPagos" [(ngModel)]="quitar.pagos">Quitar las llaves del API Pagos en línea</mat-checkbox>
            }
          </section>

          <section class="tarjeta">
            <h3>Datáfono y cobro</h3>
            <mat-form-field>
              <mat-label>Correo del usuario Bold que cobra</mat-label>
              <input matInput type="email" name="correo" [(ngModel)]="f.user_email" />
            </mat-form-field>
            <div class="fila">
              <mat-form-field>
                <mat-label>Modelo del datáfono</mat-label>
                <input matInput name="modelo" [(ngModel)]="f.terminal_model" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Serial</mat-label>
                <input matInput name="serial" [(ngModel)]="f.terminal_serial" />
              </mat-form-field>
            </div>
            <button mat-stroked-button type="button" [disabled]="consultando()" (click)="consultar()">
              <mat-icon>point_of_sale</mat-icon> Consultar datáfonos
            </button>
            @if (consulta(); as c) {
              @if (c.terminales.length === 0) {
                <p class="nota">La cuenta no tiene datáfonos vinculados a las Conexiones API.</p>
              } @else {
                <table class="tabla">
                  <thead>
                    <tr><th>Nombre</th><th>Modelo</th><th>Serial</th><th>Estado</th><th></th></tr>
                  </thead>
                  <tbody>
                    @for (t of c.terminales; track $index) {
                      <tr>
                        <td>{{ t.name }}</td>
                        <td>{{ t.terminal_model }}</td>
                        <td>{{ t.terminal_serial }}</td>
                        <td>{{ t.status }}</td>
                        <td><button mat-button type="button" (click)="usar(t)">Usar</button></td>
                      </tr>
                    }
                  </tbody>
                </table>
              }
              @if (c.metodos.length > 0) {
                <p class="nota">Métodos de pago de la cuenta: {{ c.metodos.join(', ') }}</p>
              }
            }
            <mat-form-field class="espacio">
              <mat-label>Método de pago predeterminado</mat-label>
              <mat-select name="metodo" [(ngModel)]="f.metodo_pago">
                @for (m of metodosPago; track m.valor) {
                  <mat-option [value]="m.valor">{{ m.texto }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          </section>

          <section class="tarjeta">
            <h3>Impresión de la tirilla del QR</h3>
            <mat-form-field>
              <mat-label>Impresión</mat-label>
              <mat-select name="impresion" [(ngModel)]="f.impresion_modo">
                <mat-option value="NO">No imprimir</mat-option>
                <mat-option value="BOTON">Con botón</mat-option>
                <mat-option value="AUTO">Automática</mat-option>
              </mat-select>
            </mat-form-field>
            <div class="fila">
              <mat-form-field>
                <mat-label>Tamaño del QR (3 a 8)</mat-label>
                <input matInput class="moneda" name="tamano" inputmode="numeric" [(ngModel)]="f.impresion_tamano_qr" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Líneas arriba (0 a 10)</mat-label>
                <input matInput class="moneda" name="arriba" inputmode="numeric" [(ngModel)]="f.impresion_lineas_arriba" />
              </mat-form-field>
              <mat-form-field>
                <mat-label>Líneas al final (0 a 10)</mat-label>
                <input matInput class="moneda" name="final" inputmode="numeric" [(ngModel)]="f.impresion_lineas_final" />
              </mat-form-field>
            </div>
            <mat-checkbox name="cliente" [(ngModel)]="f.impresion_mostrar_cliente">Mostrar el cliente</mat-checkbox>
            <mat-checkbox name="total" [(ngModel)]="f.impresion_mostrar_total">Mostrar el total</mat-checkbox>
            <mat-form-field>
              <mat-label>Texto al pie</mat-label>
              <input matInput name="pie" maxlength="255" placeholder="Opcional" [(ngModel)]="f.impresion_texto_pie" />
            </mat-form-field>
          </section>

          <section class="tarjeta">
            <h3>Vista previa de la tirilla <small>(referencial)</small></h3>
            @if (f.impresion_modo === 'NO') {
              <p class="nota centro">Con "No imprimir" no sale tirilla del QR.</p>
            } @else {
              <div class="tirilla">
                @for (l of lineas(+f.impresion_lineas_arriba); track $index) {
                  <br />
                }
                <strong>{{ p.nombreEmpresa }}</strong>
                <div>Pague con QR</div>
                @if (f.impresion_mostrar_cliente) {
                  <div class="par"><span>Cliente:</span><span>CONSUMIDOR FINAL</span></div>
                }
                <div class="codigo">
                  <mat-icon [style.font-size.px]="tamano()" [style.width.px]="tamano()" [style.height.px]="tamano()">qr_code_2</mat-icon>
                </div>
                @if (f.impresion_mostrar_total) {
                  <div class="par"><strong>Total:</strong><strong>$ 25.000</strong></div>
                }
                @if (f.impresion_texto_pie) {
                  <div class="pie">{{ f.impresion_texto_pie }}</div>
                }
                @for (l of lineas(+f.impresion_lineas_final); track $index) {
                  <br />
                }
              </div>
            }
          </section>
        </div>
        <div class="botones">
          <button mat-flat-button type="submit" [disabled]="ocupado()"><mat-icon>save</mat-icon> Guardar</button>
        </div>
      </form>

      <section class="tarjeta">
        <h3>Métodos de pago Bold</h3>
        <table class="tabla">
          <thead>
            <tr>
              <th>Código</th><th>Nombre en caja</th><th>Categorías</th><th>Medio de pago DIAN</th>
              <th>Cuenta contable</th><th>Estado</th>
            </tr>
          </thead>
          <tbody>
            @for (m of p.metodos; track m.ref) {
              <tr>
                <td>{{ m.ref }}</td>
                <td>{{ m.nombre }}</td>
                <td>{{ m.categorias }}</td>
                <td>{{ m.medioPagoDian ?? 'Sin definir' }}</td>
                <td [class.alerta]="!m.cuentaContable">{{ m.cuentaContable || 'Sin cuenta contable' }}</td>
                <td>{{ m.cerrada ? 'Cerrada' : 'Abierta' }}</td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="nota">No hay métodos de pago Bold registrados.</td></tr>
            }
          </tbody>
        </table>
        @if (p.faltantes.length > 0) {
          <p class="aviso">
            <mat-icon>warning</mat-icon>
            Faltan métodos de pago Bold ({{ p.faltantes.join(', ') }}). Regístrelos en el ERP actual: Bold →
            "Registrar métodos de pago Bold".
          </p>
        } @else {
          <p class="nota">Todos los métodos de pago Bold están registrados.</p>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .error p,
    .aviso {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin: 0.2rem 0;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: #7a4a00;
    }
    .rejilla {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 1rem;
      align-items: start;
    }
    @media (max-width: 1000px) {
      .rejilla {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.9rem 1.1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 1rem;
    }
    h4 {
      margin: 1rem 0 0.4rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    h3 small,
    .nota {
      font-weight: 400;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      gap: 0 0.75rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 0;
    }
    .espacio {
      margin-top: 1rem;
    }
    .centro {
      text-align: center;
      padding: 2rem 0;
    }
    .tirilla {
      align-self: center;
      width: 16rem;
      padding: 0.6rem 0.8rem;
      background: #fff;
      color: #111;
      border: 1px dashed #bbb;
      font-family: monospace;
      font-size: 0.82rem;
      text-align: center;
    }
    .tirilla .par {
      display: flex;
      justify-content: space-between;
    }
    .tirilla .codigo {
      margin: 0.4rem 0;
    }
    .tirilla .pie {
      margin-top: 0.4rem;
      overflow-wrap: anywhere;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      margin-top: 1rem;
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
      background: var(--mat-sys-surface);
      margin-top: 0.5rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.35rem 0.5rem;
      border-bottom: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
    }
    .tabla tr.clic {
      cursor: pointer;
    }
    .tabla tr.sel td {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
      font-weight: 600;
    }
    .alerta {
      color: var(--mat-sys-error);
    }
  `,
})
export class BoldPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);

  protected readonly metodosPago = METODOS;
  protected readonly p = signal<Pantalla | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly consultando = signal(false);
  protected readonly errores = signal<string[]>([]);
  protected readonly consulta = signal<{ terminales: Terminal[]; metodos: string[] } | null>(null);
  protected f: Configuracion = {} as Configuracion;
  protected nuevas = this.vacias();
  protected quitar = { datafono: false, boton: false, pagos: false };

  protected readonly nombreSucursal = computed(
    () => this.p()?.sucursales.find((s) => s.id === this.p()?.configuracion.sucursal)?.nombre ?? '',
  );

  private vacias() {
    return { identidadDatafono: '', secretaDatafono: '', secretaBoton: '', identidadPagos: '', secretaPagos: '' };
  }

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  protected ph(k: Guardada): string {
    return this.f.guardadas?.[k] ? 'Guardada: escriba otra para cambiarla' : '';
  }

  protected tamano(): number {
    return 12 * (Number(this.f.impresion_tamano_qr) || 3);
  }

  protected lineas(n: number): number[] {
    return Array.from({ length: Math.max(0, Math.min(10, n || 0)) });
  }

  private poner(p: Pantalla): void {
    this.p.set(p);
    this.f = { ...p.configuracion };
    this.nuevas = this.vacias();
    this.quitar = { datafono: false, boton: false, pagos: false };
  }

  protected async cargar(sucursal?: number): Promise<void> {
    this.errores.set([]);
    this.consulta.set(null);
    try {
      const q = sucursal !== undefined ? `?sucursal=${sucursal}` : '';
      this.poner(await firstValueFrom(this.http.get<Pantalla>(`${BASE}${q}`)));
    } catch (e) {
      this.errores.set([mensajeDeError(e)]);
    }
  }

  protected async consultar(): Promise<void> {
    this.consultando.set(true);
    this.errores.set([]);
    try {
      const r = await firstValueFrom(
        this.http.post<{ terminales: Terminal[]; metodos: unknown[] }>(`${BASE}/datafonos`, {
          sucursal: this.f.sucursal,
          llave: this.nuevas.identidadDatafono,
        }),
      );
      const nombre = (m: unknown) =>
        typeof m === 'string'
          ? m
          : String((m as { name?: string; payment_method?: string }).name ?? (m as { payment_method?: string }).payment_method ?? '');
      this.consulta.set({ terminales: r.terminales, metodos: r.metodos.map(nombre).filter(Boolean) });
    } catch (e) {
      this.errores.set([mensajeDeError(e)]);
    } finally {
      this.consultando.set(false);
    }
  }

  protected usar(t: Terminal): void {
    this.f.terminal_model = t.terminal_model ?? '';
    this.f.terminal_serial = t.terminal_serial ?? '';
  }

  protected async guardar(): Promise<void> {
    const f = this.f;
    const cuerpo = {
      sucursal: f.sucursal,
      ambiente: f.ambiente,
      activo: f.activo,
      metodo_pago: f.metodo_pago,
      user_email: f.user_email ?? '',
      terminal_model: f.terminal_model ?? '',
      terminal_serial: f.terminal_serial ?? '',
      ...this.nuevas,
      identidadBoton: f.identidadBoton ?? '',
      quitarDatafono: this.quitar.datafono,
      quitarBoton: this.quitar.boton,
      quitarPagos: this.quitar.pagos,
      impresion_modo: f.impresion_modo,
      impresion_tamano_qr: String(f.impresion_tamano_qr ?? ''),
      impresion_lineas_arriba: String(f.impresion_lineas_arriba ?? ''),
      impresion_lineas_final: String(f.impresion_lineas_final ?? ''),
      impresion_mostrar_cliente: f.impresion_mostrar_cliente,
      impresion_mostrar_total: f.impresion_mostrar_total,
      impresion_texto_pie: f.impresion_texto_pie ?? '',
    };
    this.ocupado.set(true);
    this.errores.set([]);
    try {
      const r = await firstValueFrom(this.http.put<Pantalla>(BASE, cuerpo));
      this.poner(r);
      this.aviso.open('Configuración de Bold guardada.', 'Cerrar', { duration: 4000 });
      if (r.avisos?.length) this.errores.set(r.avisos);
    } catch (e) {
      const c = (e as { error?: { errores?: string[] } }).error;
      this.errores.set(c?.errores?.length ? c.errores : [mensajeDeError(e)]);
    } finally {
      this.ocupado.set(false);
    }
  }
}
