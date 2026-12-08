import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { PestanasTitulo } from '../../nucleo/pestanas-titulo';
import { FichaFacturaProveedorComponente } from './ficha-factura-proveedor';

/**
 * Ficha de factura de proveedor sola, sin menú (/v/facturas-proveedor/:id): la que abre "Abrir en
 * una ventana nueva" del panel lateral. Exige sesión y fournisseur.facture.lire.
 */
@Component({
  selector: 'erp-ventana-factura-proveedor',
  imports: [MatIconModule, FichaFacturaProveedorComponente, PestanasTitulo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <mat-icon>request_page</mat-icon>
      <span>Factura de proveedor</span>
      @if (ficha(); as fi) {
        @if (fi.pestanasTitulo().length > 0) {
          <erp-pestanas-titulo
            class="pestanas"
            [titulo]="nombre()"
            [pestanas]="fi.pestanasTitulo()"
            [activa]="fi.pestanaActiva()"
            (elegir)="fi.elegirPestana($event)"
            (cerrarPestana)="fi.cerrarPestana($event)"
          />
        }
      }
    </header>
    <main>
      @if (idNumero(); as n) {
        <erp-ficha-factura-proveedor
          [id]="n"
          (cargada)="nombre.set($event)"
          (abrir)="router.navigate(['/v/facturas-proveedor', $event])"
        />
      } @else {
        <p>Factura no válida.</p>
      }
    </main>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100dvh;
      background: var(--mat-sys-surface);
    }
    header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      color: var(--mat-sys-primary);
      font: var(--mat-sys-title-medium);
    }
    .pestanas {
      margin-left: 1rem;
      color: var(--mat-sys-on-surface);
    }
    main {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 1.5rem;
    }
  `,
})
export class VentanaFacturaProveedor {
  protected readonly router = inject(Router);
  /** «ref · proveedor» de la factura cargada (pestaña principal cuando hay otras). */
  protected readonly nombre = signal('Factura');
  protected readonly ficha = viewChild(FichaFacturaProveedorComponente);
  /** :id de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();
  protected readonly idNumero = computed(() => {
    const n = Number(this.id());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
}
