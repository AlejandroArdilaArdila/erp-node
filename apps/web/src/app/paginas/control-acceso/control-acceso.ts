import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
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
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type ConfiguracionAcceso,
  ControlAccesoApi,
  type IpAutorizada,
  type UsuarioAcceso,
} from './control-acceso-api';

/**
 * Administración · Control de acceso (reemplaza custom/integrosac/admin/setup.php): el interruptor
 * del control por IP, la conexión de quien configura, las IPs y rangos autorizados y los usuarios
 * que entran desde cualquier IP. Solo administradores.
 *
 * Atajos: G (o Ctrl+S) guardar, A encender/apagar, I registrar intentos, S mensaje, M autorizar
 * mi IP, N escribir una IP nueva (Enter la agrega), U buscar usuario.
 */
@Component({
  selector: 'erp-control-acceso',
  imports: [
    Atajo,
    BarraGrilla,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSlideToggleModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>admin_panel_settings</mat-icon> Control de acceso</h1>
      @if (config(); as c) {
        <span class="estado-general" [class.encendido]="c.activo">
          <mat-icon>{{ c.activo ? 'lock' : 'lock_open' }}</mat-icon>
          {{ c.activo ? 'Control por IP encendido' : 'Control por IP apagado' }}
        </span>
      }
      <div class="acciones-cabecera">
        <button
          mat-flat-button
          type="button"
          erpAtajo="G"
          [disabled]="ocupado() || !config()?.instalado || !hayCambios()"
          (click)="guardar()"
        >
          <mat-icon>save</mat-icon> Guardar
        </button>
      </div>
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (config(); as c) {
      @if (!c.instalado) {
        <div class="error" role="alert">
          <mat-icon>storage</mat-icon>
          Faltan las tablas del control de acceso en la base. Hay que correr el script
          <code>{{ c.script }}</code> antes de configurarlo.
        </div>
      } @else {
        <div class="paneles">
          <section class="panel interruptor" [class.encendido]="activo">
            <h2><mat-icon>vpn_lock</mat-icon> Control por IP</h2>
            <mat-slide-toggle erpAtajo="A" [(ngModel)]="activo" name="activo">
              {{ activo ? 'Encendido' : 'Apagado' }}
            </mat-slide-toggle>
            <p class="ayuda">
              Encendido, solo se entra a la web desde las IPs de la lista. Los administradores y los
              usuarios marcados «Cualquier IP» entran desde donde sea.
            </p>
            <mat-checkbox erpAtajo="I" [(ngModel)]="registrar" name="registrar">
              Registrar los intentos de ingreso
            </mat-checkbox>
            <mat-form-field subscriptSizing="dynamic">
              <mat-label>Mensaje al bloquear</mat-label>
              <input
                matInput
                erpAtajo="S"
                name="mensaje"
                maxlength="255"
                [(ngModel)]="mensaje"
                placeholder="Tu dirección IP (…) no está autorizada para acceder."
              />
              <mat-hint>Vacío: se muestra el mensaje con la IP de quien intenta entrar.</mat-hint>
            </mat-form-field>
          </section>

          <section class="panel conexion" [class.bien]="c.miIpAutorizada" [class.mal]="!c.miIpAutorizada">
            <h2><mat-icon>lan</mat-icon> Tu conexión</h2>
            <div class="mi-ip">{{ c.miIp || 'Desconocida' }}</div>
            <span class="estado">
              <mat-icon>{{ c.miIpAutorizada ? 'verified_user' : 'gpp_maybe' }}</mat-icon>
              {{
                c.miIpAutorizada
                  ? 'Esta IP está autorizada.'
                  : 'Esta IP no está en la lista: como administrador igual entras, pero otros usuarios aquí no.'
              }}
            </span>
            @if (!c.miIpAutorizada && c.miIp) {
              <button
                mat-stroked-button
                type="button"
                erpAtajo="M"
                [disabled]="ocupado()"
                (click)="autorizarMiIp()"
              >
                <mat-icon>add_moderator</mat-icon> Autorizar mi IP
              </button>
            }
          </section>

          <section class="panel resumen">
            <h2><mat-icon>insights</mat-icon> Resumen</h2>
            <div class="cifras">
              <div><strong>{{ ipsActivas() | number }}</strong><span>IPs activas</span></div>
              <div><strong>{{ c.ips.length - ipsActivas() | number }}</strong><span>Inactivas</span></div>
              <div><strong>{{ libres() | number }}</strong><span>Usuarios con cualquier IP</span></div>
              <div><strong>{{ administradores() | number }}</strong><span>Administradores</span></div>
            </div>
            @if (hayCambios()) {
              <p class="pendiente"><mat-icon>edit_note</mat-icon> Hay cambios sin guardar.</p>
            }
          </section>
        </div>

        <section class="bloque">
          <h2><mat-icon>router</mat-icon> IPs y rangos autorizados</h2>
          <form class="nueva" (ngSubmit)="agregar()">
            <mat-form-field subscriptSizing="dynamic" class="campo-ip">
              <mat-label>{{ editando() ? 'IP (no se cambia)' : 'IP o rango' }}</mat-label>
              <input
                matInput
                erpAtajo="N"
                name="ip"
                [(ngModel)]="nuevaIp"
                [disabled]="!!editando()"
                placeholder="190.25.10.4 · 190.25.10.0/24 · 2001:db8::/32"
              />
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic" class="campo-etiqueta">
              <mat-label>Descripción</mat-label>
              <input
                matInput
                name="etiqueta"
                maxlength="255"
                [(ngModel)]="nuevaEtiqueta"
                placeholder="Sede principal, caja 2…"
              />
            </mat-form-field>
            <button mat-flat-button type="submit" [disabled]="ocupado()">
              <mat-icon>{{ editando() ? 'save' : 'add' }}</mat-icon>
              {{ editando() ? 'Guardar descripción' : 'Agregar' }}
            </button>
            @if (editando()) {
              <button mat-button type="button" (click)="cancelarEdicion()">Cancelar</button>
            }
          </form>
          <div class="grilla-ips">
            <ejs-grid
              #grilla
              erpVistaGrilla="control-acceso-ips"
              #vista="vistaGrilla"
              [dataSource]="c.ips"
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
                  [vista]="vista"
                  [filtrosActivos]="0"
                  [exportable]="true"
                  [ocupado]="ocupado()"
                  (recargar)="cargar()"
                  (quitarFiltros)="grilla.clearFiltering()"
                />
              </ng-template>
              <e-columns>
                <e-column field="ip" headerText="IP o rango" width="200">
                  <ng-template #template let-f>
                    <span class="ip" [class.apagada]="!f.activa">{{ f.ip }}</span>
                    @if (f.ip.includes('/')) {
                      <span class="marca">rango</span>
                    }
                  </ng-template>
                </e-column>
                <e-column field="etiqueta" headerText="Descripción" width="260" />
                <e-column field="activa" headerText="Activa" width="110" textAlign="Center" [allowFiltering]="false">
                  <ng-template #template let-f>
                    <mat-slide-toggle
                      [checked]="f.activa"
                      [disabled]="ocupado()"
                      [attr.aria-label]="'Activa ' + f.ip"
                      (change)="cambiarActiva(f, $event.checked)"
                      (keydown)="$event.stopPropagation()"
                    />
                  </ng-template>
                </e-column>
                <e-column field="creada" headerText="Agregada" width="160" />
                <e-column field="creadaPor" headerText="Por" width="170" />
                <e-column headerText="" width="110" textAlign="Center" [allowFiltering]="false" [allowSorting]="false">
                  <ng-template #template let-f>
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Cambiar la descripción"
                      [attr.aria-label]="'Cambiar la descripción de ' + f.ip"
                      [disabled]="ocupado()"
                      (click)="editar(f)"
                    >
                      <mat-icon>edit</mat-icon>
                    </button>
                    <button
                      mat-icon-button
                      type="button"
                      matTooltip="Quitar de la lista"
                      [attr.aria-label]="'Quitar ' + f.ip"
                      [disabled]="ocupado()"
                      (click)="eliminar(f)"
                    >
                      <mat-icon>delete</mat-icon>
                    </button>
                  </ng-template>
                </e-column>
              </e-columns>
            </ejs-grid>
          </div>
        </section>

        <section class="bloque">
          <h2><mat-icon>badge</mat-icon> Usuarios que entran desde cualquier IP</h2>
          <p class="ayuda">
            Para quien trabaja desde casa o viaja. Los administradores siempre entran desde cualquier IP.
          </p>
          <mat-form-field subscriptSizing="dynamic" class="buscar">
            <mat-label>Buscar usuario</mat-label>
            <mat-icon matPrefix>search</mat-icon>
            <input matInput erpAtajo="U" name="buscar" [ngModel]="busqueda()" (ngModelChange)="busqueda.set($event)" />
          </mat-form-field>
          <div class="usuarios">
            @for (u of usuariosFiltrados(); track u.id) {
              <label class="usuario" [class.libre]="u.admin || u.cualquierIp">
                <span class="inicial">{{ inicial(u) }}</span>
                <span class="datos">
                  <strong>{{ u.nombre }}</strong>
                  <small>{{ u.login }}{{ u.admin ? ' · Administrador' : '' }}</small>
                </span>
                @if (u.admin) {
                  <span class="siempre"><mat-icon>shield</mat-icon> Siempre</span>
                } @else {
                  <mat-checkbox
                    [checked]="u.cualquierIp"
                    [disabled]="ocupado()"
                    [attr.aria-label]="'Cualquier IP: ' + u.nombre"
                    (change)="cambiarCualquierIp(u, $event.checked)"
                  >
                    Cualquier IP
                  </mat-checkbox>
                }
              </label>
            } @empty {
              <p class="ayuda">No hay usuarios que coincidan.</p>
            }
          </div>
        </section>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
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
    h1 mat-icon,
    h2 mat-icon {
      color: var(--mat-sys-primary);
    }
    h2 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 1.05rem;
    }
    .estado-general {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.25rem 0.75rem;
      font-size: 0.85rem;
      font-weight: 500;
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado-general.encendido {
      background: color-mix(in srgb, #1b7f3b 16%, transparent);
      color: #14662f;
    }
    .estado-general mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .acciones-cabecera {
      margin-left: auto;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .paneles {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr));
      gap: 0.75rem;
      align-items: stretch;
    }
    .panel {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.9rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-top: 4px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .interruptor.encendido {
      border-top-color: #1b7f3b;
    }
    .conexion.bien {
      border-top-color: #1b7f3b;
    }
    .conexion.mal {
      border-top-color: #b26a00;
    }
    .resumen {
      border-top-color: var(--mat-sys-primary);
    }
    .mi-ip {
      font-size: 1.8rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.02em;
      word-break: break-all;
    }
    .estado {
      display: flex;
      align-items: flex-start;
      gap: 0.35rem;
      font-size: 0.85rem;
    }
    .conexion.bien .estado {
      color: #14662f;
    }
    .conexion.mal .estado {
      color: #8a5200;
    }
    .estado mat-icon {
      flex: none;
      font-size: 1.15rem;
      width: 1.15rem;
      height: 1.15rem;
    }
    .cifras {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 0.5rem;
    }
    .cifras div {
      display: flex;
      flex-direction: column;
      padding: 0.4rem 0.6rem;
      background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .cifras strong {
      font-size: 1.4rem;
      font-variant-numeric: tabular-nums;
    }
    .cifras span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .pendiente {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-primary);
    }
    .ayuda {
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .bloque {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .nueva {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
    }
    .campo-ip {
      width: 22rem;
    }
    .campo-etiqueta {
      flex: 1;
      min-width: 14rem;
    }
    .grilla-ips {
      height: 22rem;
    }
    .ip {
      font-family: ui-monospace, monospace;
      font-weight: 500;
    }
    .ip.apagada {
      color: var(--mat-sys-on-surface-variant);
      text-decoration: line-through;
    }
    .marca {
      margin-left: 0.4rem;
      padding: 0 0.35rem;
      font-size: 0.7rem;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
    }
    .buscar {
      max-width: 22rem;
    }
    .usuarios {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
      gap: 0.4rem;
    }
    .usuario {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.45rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      cursor: pointer;
    }
    .usuario.libre {
      border-left: 4px solid var(--mat-sys-primary);
    }
    .inicial {
      flex: none;
      display: grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      border-radius: 50%;
      font-weight: 600;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .datos {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1;
    }
    .datos strong,
    .datos small {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .datos small {
      color: var(--mat-sys-on-surface-variant);
    }
    .siempre {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      font-size: 0.8rem;
      color: var(--mat-sys-primary);
    }
    .siempre mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
  `,
})
export class ControlAcceso implements OnInit {
  private readonly api = inject(ControlAccesoApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  protected readonly config = signal<ConfiguracionAcceso | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly editando = signal<IpAutorizada | null>(null);
  protected readonly busqueda = signal('');
  protected activo = false;
  protected registrar = true;
  protected mensaje = '';
  protected nuevaIp = '';
  protected nuevaEtiqueta = '';

  protected readonly ipsActivas = computed(
    () => this.config()?.ips.filter((i) => i.activa).length ?? 0,
  );
  protected readonly libres = computed(
    () => this.config()?.usuarios.filter((u) => !u.admin && u.cualquierIp).length ?? 0,
  );
  protected readonly administradores = computed(
    () => this.config()?.usuarios.filter((u) => u.admin).length ?? 0,
  );
  protected readonly usuariosFiltrados = computed(() => {
    const q = this.busqueda()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .trim();
    // Primero los administradores, luego los que entran desde cualquier IP, luego el resto.
    const orden = (u: UsuarioAcceso) => (u.admin ? 0 : u.cualquierIp ? 1 : 2);
    const todos = [...(this.config()?.usuarios ?? [])].sort((a, b) => orden(a) - orden(b));
    if (!q) return todos;
    return todos.filter((u) =>
      `${u.nombre} ${u.login}`
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .includes(q),
    );
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected hayCambios(): boolean {
    const c = this.config();
    return (
      !!c && (c.activo !== this.activo || c.registrar !== this.registrar || c.mensaje !== this.mensaje.trim())
    );
  }

  protected inicial(u: UsuarioAcceso): string {
    return (u.nombre.trim()[0] ?? '?').toUpperCase();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const c = await this.api.leer();
      this.config.set(c);
      this.activo = c.activo;
      this.registrar = c.registrar;
      this.mensaje = c.mensaje;
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado() && this.hayCambios()) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    const c = this.config();
    if (!c) return;
    if (this.activo && !c.activo) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Encender el control por IP',
        mensaje: `Desde ahora solo podrán entrar a la web los usuarios conectados desde las ${this.ipsActivas()} IPs o rangos activos de la lista, además de los administradores y los ${this.libres()} usuarios marcados «Cualquier IP». Quien ya tiene la sesión abierta sigue trabajando hasta que la cierre.`,
        aceptar: 'Encender',
        icono: 'lock',
      });
      if (!ok) return;
    }
    await this.ejecutar(
      () =>
        this.api.guardar({ activo: this.activo, registrar: this.registrar, mensaje: this.mensaje.trim() }),
      true,
    );
  }

  protected async autorizarMiIp(): Promise<void> {
    const ip = this.config()?.miIp;
    if (!ip) return;
    await this.ejecutar(() => this.api.crearIp({ ip, etiqueta: 'Conexión del administrador' }));
  }

  protected async agregar(): Promise<void> {
    const e = this.editando();
    if (e) {
      await this.ejecutar(() =>
        this.api.editarIp(e.id, { etiqueta: this.nuevaEtiqueta.trim(), activa: e.activa }),
      );
      this.cancelarEdicion();
      return;
    }
    if (!this.nuevaIp.trim()) {
      this.aviso.open('Escriba la IP o el rango.', 'Cerrar', { duration: 4000 });
      return;
    }
    const ok = await this.ejecutar(() =>
      this.api.crearIp({ ip: this.nuevaIp, etiqueta: this.nuevaEtiqueta.trim() }),
    );
    if (ok) {
      this.nuevaIp = '';
      this.nuevaEtiqueta = '';
    }
  }

  protected editar(f: IpAutorizada): void {
    this.editando.set(f);
    this.nuevaIp = f.ip;
    this.nuevaEtiqueta = f.etiqueta;
  }

  protected cancelarEdicion(): void {
    this.editando.set(null);
    this.nuevaIp = '';
    this.nuevaEtiqueta = '';
  }

  protected async cambiarActiva(f: IpAutorizada, activa: boolean): Promise<void> {
    const ok = await this.ejecutar(() => this.api.editarIp(f.id, { etiqueta: f.etiqueta, activa }));
    if (!ok) this.config.update((c) => (c ? { ...c, ips: [...c.ips] } : c));
  }

  protected async eliminar(f: IpAutorizada): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: 'Quitar IP',
      mensaje: `¿Quitar ${f.ip}${f.etiqueta ? ` (${f.etiqueta})` : ''} de la lista? Si el control está encendido, desde ahí ya no se podrá entrar.`,
      aceptar: 'Quitar',
      icono: 'delete',
    });
    if (ok) await this.ejecutar(() => this.api.eliminarIp(f.id));
  }

  protected async cambiarCualquierIp(u: UsuarioAcceso, valor: boolean): Promise<void> {
    await this.ejecutar(() => this.api.cualquierIp(u.id, valor));
  }

  /**
   * Ejecuta, avisa y recarga. Después de Guardar manda lo guardado; tras las demás acciones se
   * conserva lo escrito en «Control por IP» que aún no se guardó.
   */
  private async ejecutar(fn: () => Promise<{ mensaje: string }>, esGuardar = false): Promise<boolean> {
    if (this.ocupado()) return false;
    this.ocupado.set(true);
    const escrito = { activo: this.activo, registrar: this.registrar, mensaje: this.mensaje };
    try {
      const r = await fn();
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 5000 });
      const c = await this.api.leer();
      this.config.set(c);
      if (esGuardar) {
        this.activo = c.activo;
        this.registrar = c.registrar;
        this.mensaje = c.mensaje;
      }
      return true;
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
      await this.recargarSinPerder(escrito);
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  private async recargarSinPerder(s: { activo: boolean; registrar: boolean; mensaje: string }) {
    try {
      this.config.set(await this.api.leer());
      this.activo = s.activo;
      this.registrar = s.registrar;
      this.mensaje = s.mensaje;
    } catch {
      // Se queda lo que había.
    }
  }
}
