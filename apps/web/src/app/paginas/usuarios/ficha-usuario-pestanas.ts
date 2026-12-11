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
  viewChild,
  viewChildren,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTab, MatTabsModule } from '@angular/material/tabs';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { SesionService } from '../../nucleo/sesion.service';
import { EditorPermisos, type FuentePermisos } from './editor-permisos';
import { FichaUsuario } from './ficha-usuario';
import { GruposUsuario, TokensUsuario } from './pestanas-usuario';
import { DocumentosFicha, EventosFicha, NotasFicha } from '../../nucleo/pestanas-ficha';
import { PestanaEnMigracion } from '../../nucleo/pestana-en-migracion';
import { CuentasEmpleado } from '../nomina/perfil/cuentas-empleado';
import { PerfilNominaUsuario } from '../nomina/perfil/perfil-nomina-usuario';
import { TerminalUsuarioComponente } from './terminal-usuario';
import { nombreUsuario, PestanasUsuarioApi, type UsuarioFicha } from './usuarios-api';

/** Pestañas que se pueden abrir de entrada (`?pestana=` de la ventana del usuario). */
const PESTANAS_INICIALES: Record<string, string> = {
  banco: 'RRHH y Banco',
  // Libro de vacaciones: el nombre del empleado abre su perfil en la pestaña Vacaciones.
  vacaciones: 'Perfil de Nómina',
};

/**
 * Ficha de usuario con las pestañas de Dolibarr (user/card.php y su cabecera user_prepare_head):
 * Usuario, Permisos, Grupos, Notas, Documentos, Eventos, Tokens API y Terminal POS; Perfil de
 * Nómina y RRHH y Banco con la nómina encendida (NOMINA_WEB) y si no "en migración". Configuración de
 * interfaz y Sitios de agenda externos solo afectan a Dolibarr: se omiten (decisión del equipo).
 * Cada pestaña carga sus datos al abrirla. `pestanaInicial` abre una pestaña al entrar ('banco':
 * RRHH y Banco, el enlace de la configuración de nómina; 'vacaciones': Perfil de Nómina en su
 * pestaña Vacaciones, el enlace del Libro de vacaciones).
 */
@Component({
  selector: 'erp-ficha-usuario-pestanas',
  imports: [
    MatIconModule,
    MatTabsModule,
    ResumenFicha,
    FichaUsuario,
    EditorPermisos,
    GruposUsuario,
    TokensUsuario,
    NotasFicha,
    DocumentosFicha,
    EventosFicha,
    PestanaEnMigracion,
    CuentasEmpleado,
    PerfilNominaUsuario,
    TerminalUsuarioComponente,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ficha-fija' },
  template: `
    @let n = idNumero();
    @if (n === null) {
      <erp-ficha-usuario [id]="'nuevo'" (creado)="creado.emit($event)" />
    } @else {
      @if (usuario(); as u) {
        <erp-resumen-ficha
          [titulo]="nombre(u)"
          [detalle]="u.login + (u.cargo ? ' · ' + u.cargo : '')"
          [iniciales]="iniciales(u)"
          [inactivo]="!u.activo"
          [documentos]="'/api/web/usuarios/' + n"
        >
          <span class="chip" [class.activo]="u.activo">
            <mat-icon>{{ u.activo ? 'check_circle' : 'block' }}</mat-icon>
            {{ u.activo ? 'Activo' : 'Inactivo' }}
          </span>
          @if (u.admin) {
            <span class="chip admin"><mat-icon>admin_panel_settings</mat-icon> Administrador</span>
          }
        </erp-resumen-ficha>
      }
      <mat-tab-group
        [selectedIndex]="pestana()"
        (selectedIndexChange)="pestana.set($event)"
        mat-stretch-tabs="false"
        animationDuration="150ms"
        class="pestanas"
      >
        <mat-tab label="Usuario">
          <erp-ficha-usuario
            [id]="n"
            (cargado)="usuario.set($event)"
            (cambiado)="cambiado.emit($event)"
            (eliminado)="eliminado.emit($event)"
          />
        </mat-tab>
        <mat-tab label="Permisos">
          <ng-template matTabContent>
            <erp-editor-permisos [fuente]="fuentePermisos()" />
          </ng-template>
        </mat-tab>
        <mat-tab label="Grupos">
          <ng-template matTabContent><erp-grupos-usuario [idUsuario]="n" /></ng-template>
        </mat-tab>
        <mat-tab label="Notas">
          <ng-template matTabContent
            ><erp-notas-ficha
              [base]="'/api/web/usuarios/' + n"
              ayudaPrivada="Solo para quienes administran usuarios."
          /></ng-template>
        </mat-tab>
        <mat-tab label="Documentos">
          <ng-template matTabContent
            ><erp-documentos-ficha [base]="'/api/web/usuarios/' + n"
          /></ng-template>
        </mat-tab>
        @if (veEventos()) {
          <mat-tab label="Eventos">
            <ng-template matTabContent
              ><erp-eventos-ficha [base]="'/api/web/usuarios/' + n" [filtros]="filtrosEventos"
            /></ng-template>
          </mat-tab>
        }
        @if (veTokens()) {
          <mat-tab label="Tokens API">
            <ng-template matTabContent><erp-tokens-usuario [idUsuario]="n" /></ng-template>
          </mat-tab>
        }
        @if (sesion.tiene('integrospos.terminal.write')) {
          <mat-tab label="Terminal POS">
            <ng-template matTabContent><erp-terminal-usuario [idUsuario]="n" /></ng-template>
          </mat-tab>
        }
        @if (sesion.tiene('nomina.liquidador.write')) {
          <mat-tab label="Perfil de Nómina">
            <ng-template matTabContent>
              @if (sesion.encendida('nomina')) {
                <erp-perfil-nomina-usuario [idUsuario]="n" [pestanaInicial]="pestanaInicial()" />
              } @else {
                <erp-pestana-en-migracion titulo="Perfil de Nómina" modulo="Nómina" />
              }
            </ng-template>
          </mat-tab>
        }
        @if (sesion.tiene('nomina')) {
          <mat-tab label="RRHH y Banco">
            <ng-template matTabContent>
              @if (sesion.encendida('nomina')) {
                <erp-cuentas-empleado [idUsuario]="n" />
              } @else {
                <erp-pestana-en-migracion titulo="RRHH y Banco" modulo="Nómina" />
              }
            </ng-template>
          </mat-tab>
        }
      </mat-tab-group>
    }
  `,
  styles: `
    .pestanas {
      margin-top: -0.5rem;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
  `,
})
export class FichaUsuarioPestanas {
  protected readonly sesion = inject(SesionService);
  private readonly api = inject(PestanasUsuarioApi);

  /** Número del usuario o 'nuevo' (solo la pestaña Usuario). */
  readonly id = input.required<number | 'nuevo'>();
  /** Pestaña que se abre al entrar ('banco' = RRHH y Banco). */
  readonly pestanaInicial = input<string | undefined>(undefined);
  readonly cambiado = output<UsuarioFicha>();
  readonly creado = output<UsuarioFicha>();
  readonly eliminado = output<number>();
  protected readonly usuario = signal<UsuarioFicha | null>(null);
  protected readonly nombre = nombreUsuario;

  protected iniciales(u: UsuarioFicha): string {
    return nombreUsuario(u)
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p.charAt(0).toUpperCase())
      .join('');
  }

  protected readonly pestana = signal(0);
  protected readonly filtrosEventos = [
    { valor: 'asignados', texto: 'Asignados al usuario' },
    { valor: 'sobre', texto: 'Cambios en el usuario' },
  ];
  private readonly ficha = viewChild(FichaUsuario);
  private readonly pestanas = viewChildren(MatTab);
  private pestanaAplicada = false;

  constructor() {
    // Las pestañas dependen de los permisos de la sesión: se elige cuando aparezca la pedida.
    effect(() => {
      const etiqueta = PESTANAS_INICIALES[this.pestanaInicial() ?? ''];
      const pestanas = this.pestanas();
      if (!etiqueta || this.pestanaAplicada) return;
      const i = pestanas.findIndex((p) => p.textLabel === etiqueta);
      if (i >= 0) {
        this.pestanaAplicada = true;
        untracked(() => this.pestana.set(i));
      }
    });
  }

  protected readonly idNumero = computed(() => {
    const id = this.id();
    return id === 'nuevo' ? null : id;
  });
  private readonly yo = computed(() => this.sesion.usuario());
  /** Eventos: como Dolibarr, los de otro exigen ver toda la agenda; los propios, la propia. */
  protected readonly veEventos = computed(
    () =>
      this.sesion.tiene('agenda.allactions.read') ||
      (this.yo()?.id === this.idNumero() && this.sesion.tiene('agenda.myactions.read')),
  );
  /** Tokens API: el propio usuario o un administrador. */
  protected readonly veTokens = computed(
    () => !!this.yo()?.admin || this.yo()?.id === this.idNumero(),
  );
  protected readonly fuentePermisos = computed<FuentePermisos>(() => {
    const id = this.idNumero() ?? 0;
    return {
      cargar: () => this.api.permisos(id),
      cambiar: (accion, c) => this.api.cambiarPermisos(id, accion, c),
    };
  });

  /** Hay cambios sin guardar en la pestaña Usuario. */
  sucio(): boolean {
    return this.ficha()?.sucio() ?? false;
  }
}
