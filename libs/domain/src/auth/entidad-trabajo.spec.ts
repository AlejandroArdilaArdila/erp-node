import { entidadDeTrabajo } from './usuarios.repositorio.js';

describe('entidadDeTrabajo', () => {
  it('regresión: el superadministrador (entity 0) trabaja en la entidad 1, como $conf->entity', () => {
    expect(entidadDeTrabajo(0)).toBe(1);
    expect(entidadDeTrabajo(1)).toBe(1);
    expect(entidadDeTrabajo(2)).toBe(2);
  });
});
