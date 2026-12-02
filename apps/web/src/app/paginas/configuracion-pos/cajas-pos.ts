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
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { type MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';

interface Caja {
  rowid: number;
  code: string;
  name: string;
  activo: number;
  fkWarehouseSucursal: number | null;
  datafonoCodigoTerminal: string | null;
  datafonoCodigoComercio: string | null;
  datafonoIdCajero: string | null;
  datafonoNumeroCaja: string | null;
  resolucionFactura: number | null;
  resolucionPos: number | null;
  resolucionBorrador: number | null;
  almacenes: number[];
}
interface Opcion {
  id: number;
  texto: string;
}
interface Pantalla {
  sucursales: boolean;
  conStock: boolean;
  seleccionarCaja: boolean;
  codigoSugerido: string | null;
  cajas: Caja[];
  catalogo: {
    almacenes: Array<{ id: number; nombre: string }>;
    sucursales: Array<{ id: number; nombre: string; hijos: Array<{ id: number; nombre: string }> }>;
    resolucionesFactura: Opcion[];
    resolucionesPos: Opcion[];
    resolucionesBorrador: Opcion[];
  };
}
interface Formulario {
  name: string;
  activo: boolean;
  fkWarehouseSucursal: number | null;
  almacenes: number[];
  datafonoCodigoTerminal: string;
  datafonoCodigoComercio: string;
  datafonoIdCajero: string;
  datafonoNumeroCaja: string;
  resolucionFactura: number | null;
  resolucionPos: number | null;
  resolucionBorrador: number | null;
}

const BASE = '/api/web/configuracion-pos/cajas';
const vacio = (): Formulario => ({
  name: '',
  activo: true,
  fkWarehouseSucursal: null,
  almacenes: [],
  datafonoCodigoTerminal: '',
  datafonoCodigoComercio: '',
  datafonoIdCajero: '',
  datafonoNumeroCaja: '',
  resolucionFactura: null,
  resolucionPos: null,
  resolucionBorrador: null,
});

/**
 * Cajas (reemplaza integrospos/admin/cajas.php): registradoras independientes de las terminales, con
 * su sucursal y almacenes, datáfono y resoluciones. El código sale de la máscara de Parámetros.
 */
@Component({
  selector: 'erp-cajas-pos',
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
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (p(); as p) {
      @if (!p.seleccionarCaja) {
        <p class="ayuda">
          <mat-icon>info</mat-icon> El POS usa estas cajas cuando "Seleccionar caja" está activo en
          Parámetros.
        </p>
      }
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <div class="columnas">
      <form class="tarjeta formulario" (ngSubmit)="guardar()">
        <h3>
          {{ editando() ? 'Editar caja ' + codigoEditando() : 'Nueva caja' }}
          @if (!editando() && p()?.codigoSugerido; as c) {
            <span class="codigo">código {{ c }}</span>
          }
        </h3>
        <div class="fila">
          <mat-form-field class="largo">
            <mat-label>Nombre</mat-label>
            <input matInput name="name" maxlength="60" required [(ngModel)]="f.name" />
          </mat-form-field>
          <mat-checkbox name="activo" [(ngModel)]="f.activo">Activa</mat-checkbox>
        </div>
        @if (p()?.sucursales) {
          <mat-form-field>
            <mat-label>Sucursal</mat-label>
            <mat-select
              name="sucursal"
              required
              [ngModel]="f.fkWarehouseSucursal"
              (ngModelChange)="cambiarSucursal($event)"
            >
              @for (s of p()!.catalogo.sucursales; track s.id) {
                <mat-option [value]="s.id">{{ s.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Almacenes habilitados</mat-label>
            <mat-select name="almacenes" multiple [(ngModel)]="f.almacenes">
              @for (a of hijos(); track a.id) {
                <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
              }
            </mat-select>
            @if (sucursalSinHijos()) {
              <mat-hint>La sucursal no tiene almacenes: al guardar se crea su almacén principal.</mat-hint>
            }
          </mat-form-field>
        } @else {
          <mat-form-field>
            <mat-label>Almacén</mat-label>
            <mat-select
              name="almacen"
              [required]="p()?.conStock ?? false"
              [ngModel]="f.almacenes[0] ?? null"
              (ngModelChange)="f.almacenes = $event ? [$event] : []"
            >
              <mat-option [value]="null">(ninguno)</mat-option>
              @for (a of p()?.catalogo?.almacenes ?? []; track a.id) {
                <mat-option [value]="a.id">{{ a.nombre }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <h4>Datáfono</h4>
        <div class="fila">
          <mat-form-field>
            <mat-label>Código de terminal</mat-label>
            <input matInput name="dt" maxlength="30" [(ngModel)]="f.datafonoCodigoTerminal" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Código de comercio</mat-label>
            <input matInput name="dc" maxlength="30" [(ngModel)]="f.datafonoCodigoComercio" />
            <mat-hint>Vacío: el de la pestaña Datáfono</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Id cajero</mat-label>
            <input matInput name="di" maxlength="30" [(ngModel)]="f.datafonoIdCajero" />
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Número de caja</mat-label>
            <input matInput name="dn" maxlength="10" [(ngModel)]="f.datafonoNumeroCaja" />
          </mat-form-field>
        </div>
        <h4>Resoluciones</h4>
        @for (r of resoluciones; track r.campo) {
          <mat-form-field>
            <mat-label>{{ r.titulo }}</mat-label>
            <mat-select [name]="r.campo" [(ngModel)]="f[r.campo]">
              <mat-option [value]="null">(ninguna)</mat-option>
              @for (o of p()?.catalogo?.[r.lista] ?? []; track o.id) {
                <mat-option [value]="o.id">{{ o.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Crear caja' }}
          </button>
        </div>
      </form>

      <div class="tarjeta lista">
        <h3>Cajas</h3>
        <table class="tabla">
          <thead>
            <tr>
              <th>Código</th>
              <th>Nombre</th>
              @if (p()?.sucursales) {
                <th>Sucursal</th>
              }
              <th>Almacenes</th>
              <th>Resolución POS</th>
              <th>Activa</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (c of p()?.cajas ?? []; track c.rowid) {
              <tr [class.inactiva]="!c.activo" [class.seleccionada]="editando() === c.rowid">
                <td>{{ c.code }}</td>
                <td>{{ c.name }}</td>
                @if (p()?.sucursales) {
                  <td>{{ nombreAlmacen(c.fkWarehouseSucursal) }}</td>
                }
                <td>{{ nombresAlmacenes(c.almacenes) }}</td>
                <td>{{ textoResolucion(c.resolucionPos) }}</td>
                <td>
                  <mat-slide-toggle
                    [checked]="c.activo === 1"
                    (change)="activar(c, $event)"
                    aria-label="Activa"
                  />
                </td>
                <td class="acciones">
                  <button mat-icon-button matTooltip="Editar" (click)="editar(c)">
                    <mat-icon>edit</mat-icon>
                  </button>
                  <button mat-icon-button matTooltip="Eliminar" (click)="eliminar(c)">
                    <mat-icon>delete</mat-icon>
                  </button>
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="7" class="vacio">No hay cajas.</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .ayuda,
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      margin: 0 0 0.75rem;
    }
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .columnas {
      display: grid;
      grid-template-columns: minmax(20rem, 30rem) 1fr;
      gap: 1rem;
      align-items: start;
    }
    @media (max-width: 960px) {
      .columnas {
        grid-template-columns: 1fr;
      }
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3,
    h4 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    h4 {
      margin-top: 0.5rem;
      font-size: 0.75rem;
    }
    .codigo {
      margin-left: 0.5rem;
      font-weight: 400;
      text-transform: none;
    }
    .formulario {
      display: flex;
      flex-direction: column;
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 9rem;
    }
    .fila .largo {
      flex: 3;
    }
    .fila .corto {
      flex: 0 1 8rem;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
    }
    .lista {
      overflow-x: auto;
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
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
    }
    .acciones {
      width: 1%;
      white-space: nowrap;
    }
    .inactiva td {
      color: var(--mat-sys-on-surface-variant);
    }
    .seleccionada td {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .vacio {
      text-align: center !important;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class CajasPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly p = signal<Pantalla | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editando = signal<number | null>(null);
  protected readonly codigoEditando = signal('');
  protected readonly sucursal = signal<number | null>(null);
  protected f: Formulario = vacio();

  protected readonly resoluciones = [
    { campo: 'resolucionFactura', lista: 'resolucionesFactura', titulo: 'Factura electrónica' },
    { campo: 'resolucionPos', lista: 'resolucionesPos', titulo: 'Documento equivalente POS' },
    { campo: 'resolucionBorrador', lista: 'resolucionesBorrador', titulo: 'Borrador' },
  ] as const;

  protected readonly hijos = computed(
    () => this.p()?.catalogo.sucursales.find((s) => s.id === this.sucursal())?.hijos ?? [],
  );
  protected readonly sucursalSinHijos = computed(
    () => this.sucursal() !== null && this.hijos().length === 0,
  );

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      this.p.set(await firstValueFrom(this.http.get<Pantalla>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected nombreAlmacen(id: number | null): string {
    return this.p()?.catalogo.almacenes.find((a) => a.id === id)?.nombre ?? '';
  }
  protected nombresAlmacenes(ids: number[]): string {
    return ids.map((i) => this.nombreAlmacen(i) || `#${i}`).join(', ');
  }
  protected textoResolucion(id: number | null): string {
    if (!id) return '';
    return this.p()?.catalogo.resolucionesPos.find((r) => r.id === id)?.texto ?? `#${id}`;
  }

  protected cambiarSucursal(id: number | null): void {
    this.f.fkWarehouseSucursal = id;
    this.f.almacenes = [];
    this.sucursal.set(id);
  }

  protected limpiar(): void {
    this.f = vacio();
    this.sucursal.set(null);
    this.editando.set(null);
    this.error.set(null);
  }

  protected editar(c: Caja): void {
    this.f = {
      name: c.name,
      activo: c.activo === 1,
      fkWarehouseSucursal: c.fkWarehouseSucursal,
      almacenes: [...c.almacenes],
      datafonoCodigoTerminal: c.datafonoCodigoTerminal ?? '',
      datafonoCodigoComercio: c.datafonoCodigoComercio ?? '',
      datafonoIdCajero: c.datafonoIdCajero ?? '',
      datafonoNumeroCaja: c.datafonoNumeroCaja ?? '',
      resolucionFactura: c.resolucionFactura,
      resolucionPos: c.resolucionPos,
      resolucionBorrador: c.resolucionBorrador,
    };
    this.sucursal.set(c.fkWarehouseSucursal);
    this.codigoEditando.set(c.code);
    this.editando.set(c.rowid);
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<unknown>, mensaje: string): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await peticion();
      this.aviso.open(mensaje, 'Cerrar', { duration: 4000 });
      await this.cargar();
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const id = this.editando();
    const ok = await this.hacer(
      () =>
        firstValueFrom(
          id === null
            ? this.http.post<Caja>(BASE, this.f)
            : this.http.put<Caja>(`${BASE}/${id}`, this.f),
        ),
      id === null ? 'Caja creada.' : 'Caja actualizada.',
    );
    if (ok) this.limpiar();
  }

  protected async activar(c: Caja, e: MatSlideToggleChange): Promise<void> {
    const ok = await this.hacer(
      () => firstValueFrom(this.http.put<Caja>(`${BASE}/${c.rowid}/activo`, { activo: e.checked })),
      e.checked ? 'Caja activada.' : 'Caja desactivada.',
    );
    if (!ok) e.source.checked = !e.checked;
  }

  protected async eliminar(c: Caja): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar caja',
      mensaje: `¿Eliminar la caja ${c.code} · ${c.name}?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(
      () => firstValueFrom(this.http.delete(`${BASE}/${c.rowid}`)),
      'Caja eliminada.',
    );
    if (ok && this.editando() === c.rowid) this.limpiar();
  }
}
