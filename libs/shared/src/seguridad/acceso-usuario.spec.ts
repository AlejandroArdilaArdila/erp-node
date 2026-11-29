import { exigirAccesoAUsuario, MENSAJE_OTRO_USUARIO, puedeVerUsuario } from './acceso-usuario.js';
import type { UsuarioConRol } from './acceso-usuario.js';

const cajero: UsuarioConRol = { id: 5, admin: false };
const admin: UsuarioConRol = { id: 1, admin: true };

describe('acceso a datos de otro usuario (ADR 0008)', () => {
  it('el mismo usuario o un administrador pueden', () => {
    expect(puedeVerUsuario(cajero, 5)).toBe(true);
    expect(puedeVerUsuario(admin, 5)).toBe(true);
    expect(() => exigirAccesoAUsuario(cajero, 5)).not.toThrow();
  });

  it('otro usuario sin ser administrador → 403', () => {
    expect(puedeVerUsuario(cajero, 6)).toBe(false);
    expect(() => exigirAccesoAUsuario(cajero, 6)).toThrow(
      expect.objectContaining({ status: 403, response: { message: MENSAJE_OTRO_USUARIO } }),
    );
  });
});
