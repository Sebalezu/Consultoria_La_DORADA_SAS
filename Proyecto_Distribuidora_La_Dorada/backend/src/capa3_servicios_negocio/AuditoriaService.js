// CAPA 3: LÓGICA DE NEGOCIO - Registro de auditoría (quién hizo qué y cuándo)
// Ampliado (Documento 02, Estrategia 2): valor anterior/nuevo y dirección IP (tomada de ctx.ip, sin tocar cada servicio).
export class AuditoriaService {
  constructor(auditoriaRepository) { this.repo = auditoriaRepository; }
  async registrar(ctx, accion, entidad, entidadId, detalle, valorAnterior = null, valorNuevo = null) {
    await this.repo.registrar({
      usuarioId: ctx?.usuario?.id ?? null, usuarioNombre: ctx?.usuario?.nombre ?? null,
      accion, entidad, entidadId, detalle,
      valorAnterior: valorAnterior == null ? null : String(valorAnterior),
      valorNuevo: valorNuevo == null ? null : String(valorNuevo),
      ip: ctx?.ip ?? null
    });
  }
  listar(filtros) { return this.repo.listar(filtros); }
  acciones() { return this.repo.acciones(); }
  indicadores() { return this.repo.indicadores(); }
}
