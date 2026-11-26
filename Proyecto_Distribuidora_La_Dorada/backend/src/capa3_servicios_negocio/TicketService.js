// CAPA 3: LÓGICA DE NEGOCIO - Gestión de solicitudes e incidentes (tickets) con IA y alertas de reposición
// (Documento 01 Oportunidad 1 / Documento 02 Estrategia 1: tipo, prioridad, responsable, estados y SLA).
import { ResultadoOperacion } from '../capa1_dominio/ResultadoOperacion.js';
import { TIPOS, PRIORIDADES, SLA_HORAS } from './ClasificadorIAService.js';

const R = ResultadoOperacion;
const ESTADOS = ['ABIERTO', 'EN_PROGRESO', 'RESUELTO', 'CERRADO'];
const TRANSICIONES = {
  ABIERTO: ['EN_PROGRESO', 'RESUELTO', 'CERRADO'],
  EN_PROGRESO: ['ABIERTO', 'RESUELTO', 'CERRADO'],
  RESUELTO: ['EN_PROGRESO', 'CERRADO'],
  CERRADO: []
};
const SISTEMA = { usuario: null };

export class TicketService {
  constructor({ driver, ticketRepo, clasificador, seguridad, auditoria }) {
    Object.assign(this, { driver, ticketRepo, clasificador, seguridad, auditoria });
  }

  #esAdmin(ctx) { return ctx.usuario.rol === 'ADMIN'; }
  #puedeVer(t, ctx) { return this.#esAdmin(ctx) || t.creador_id === ctx.usuario.id || t.responsable_id === ctx.usuario.id; }

  async listar(filtros, ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'verTickets'); if (!p.exito) return p;
    const lista = await this.ticketRepo.listar({ ...filtros, soloUsuarioId: this.#esAdmin(ctx) ? null : ctx.usuario.id });
    return R.ok('Tickets.', lista, 'TicketService');
  }

  async obtener(id, ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'verTickets'); if (!p.exito) return p;
    const t = await this.ticketRepo.buscarPorId(id);
    if (!t) return R.fallo('Ticket no encontrado.', null, 'TicketService', 404);
    if (!this.#puedeVer(t, ctx)) return R.fallo('No tiene acceso a este ticket (solo los que creó o tiene asignados).', null, 'TicketService', 403);
    return R.ok('Ticket encontrado.', { ...t, comentarios: await this.ticketRepo.comentarios(t.id), historial: await this.ticketRepo.historial(t.codigo), transiciones: TRANSICIONES[t.estado] }, 'TicketService');
  }

  async responsables(ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'gestionarTickets'); if (!p.exito) return p;
    return R.ok('Usuarios activos.', await this.ticketRepo.usuariosActivos(), 'TicketService');
  }

  /** Estadísticas para los gráficos (solo Administrador). Rellena con 0 las categorías sin tickets. */
  async estadisticas({ dias } = {}, ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'gestionarTickets'); if (!p.exito) return p;
    dias = [7, 14, 30, 90].includes(Number(dias)) ? Number(dias) : 14;
    const e = await this.ticketRepo.estadisticas(dias);
    const mapa = (filas, clave, valor) => Object.fromEntries(filas.map(f => [f[clave], f[valor]]));
    const est = mapa(e.porEstado, 'estado', 'n'), tip = mapa(e.porTipo, 'tipo', 'n'), ori = mapa(e.porOrigen, 'origen', 'n');
    const pri = Object.fromEntries(e.porPrioridad.map(f => [f.prioridad, f])), tie = Object.fromEntries(e.tiempos.map(f => [f.prioridad, f]));
    return R.ok('Estadísticas de tickets.', {
      dias, totales: e.tot,
      porEstado: ESTADOS.map(x => ({ estado: x, n: est[x] || 0 })),
      porPrioridad: [...PRIORIDADES].reverse().map(x => ({ prioridad: x, activos: pri[x]?.activos || 0, total: pri[x]?.total || 0 })),
      porTipo: TIPOS.map(x => ({ tipo: x, n: tip[x] || 0 })),
      porOrigen: ['IA', 'REGLAS', 'MANUAL', 'AUTOMATICO'].map(x => ({ origen: x, n: ori[x] || 0 })),
      porDia: e.porDia, porMes: e.porMes,
      tiempoPorPrioridad: [...PRIORIDADES].reverse().map(x => ({ prioridad: x, horas: tie[x] ? Math.round(tie[x].horas * 10) / 10 : null, resueltos: tie[x]?.n || 0, sla: SLA_HORAS[x] })),
      cargaResponsable: e.carga,
      sla: { dentro: e.sla.dentro, fuera: e.sla.fuera }, ia: { total: e.ia.total, sinCorreccion: e.ia.sin_correccion, corregidos: e.ia.corregidos }
    }, 'TicketService');
  }

  async indicadores(ctx) {
    const p = this.seguridad.verificarPermiso(ctx.usuario.rol, 'gestionarTickets'); if (!p.exito) return p;
    return R.ok('Indicadores de tickets.', await this.ticketRepo.indicadores(), 'TicketService');
  }

  /** Crea un ticket. La IA clasifica y prioriza; si falla, el ticket se crea igual (reglas locales o valores por defecto). */
  async crear({ titulo, descripcion, productoId }, ctx) {
    const permiso = this.seguridad.verificarPermiso(ctx.usuario.rol, 'crearTicket'); if (!permiso.exito) return permiso;
    titulo = String(titulo || '').trim(); descripcion = String(descripcion || '').trim();
    if (titulo.length < 3 || titulo.length > 120) return R.fallo('El título es obligatorio (3 a 120 caracteres).', null, 'TicketService');
    if (descripcion.length > 2000) return R.fallo('La descripción no puede superar 2000 caracteres.', null, 'TicketService');
    if (productoId && !(await this.ticketRepo.producto(productoId))) return R.fallo('El producto indicado no existe.', null, 'TicketService', 404);

    const c = await this.clasificador.clasificar(titulo, descripcion); // fuera de la transacción: la IA puede tardar
    const responsable = await this.ticketRepo.primerUsuarioActivo('ADMIN');
    const ticket = await this.driver.transaccion(async () => {
      const t = await this.ticketRepo.crear({
        titulo, descripcion, tipo: c.tipo, prioridad: c.prioridad, productoId: productoId ? Number(productoId) : null,
        creadorId: ctx.usuario.id, responsableId: responsable?.id ?? null, origen: c.origen,
        iaTipo: c.origen === 'IA' ? c.tipo : null, iaPrioridad: c.origen === 'IA' ? c.prioridad : null, iaJustificacion: c.justificacion,
        slaHoras: SLA_HORAS[c.prioridad]
      });
      await this.auditoria.registrar(ctx, 'CREAR', 'ticket', t.codigo, `${t.tipo}/${t.prioridad} (${c.origen}) - ${t.titulo}`, null, t.estado);
      return t;
    });
    const via = { IA: 'clasificado por la IA', REGLAS: 'clasificado con reglas locales (IA no disponible)', MANUAL: 'creado con clasificación por defecto (IA no disponible)' }[c.origen];
    return R.ok(`Ticket ${ticket.codigo} creado: ${via} — ${ticket.tipo}, prioridad ${ticket.prioridad}, SLA ${ticket.sla_horas} h.`, ticket, 'TicketService', 201);
  }

  /** Vista previa: qué tipo/prioridad/SLA propondría la IA para un texto (antes de crear el ticket). */
  async sugerir({ titulo, descripcion }, ctx) {
    const permiso = this.seguridad.verificarPermiso(ctx.usuario.rol, 'crearTicket'); if (!permiso.exito) return permiso;
    titulo = String(titulo || '').trim();
    if (titulo.length < 3) return R.fallo('Escribe al menos un título de 3 caracteres.', null, 'TicketService');
    const c = await this.clasificador.clasificar(titulo, String(descripcion || '').trim().slice(0, 2000));
    return R.ok('Sugerencia de la IA.', { ...c, slaHoras: SLA_HORAS[c.prioridad] }, 'TicketService');
  }

  /** La IA revisa los tickets activos (excepto las alertas automáticas de stock) y propone cambios de tipo/prioridad. Solo Administrador. */
  async revisionIA(ctx) {
    const permiso = this.seguridad.verificarPermiso(ctx.usuario.rol, 'gestionarTickets'); if (!permiso.exito) return permiso;
    const activos = (await this.ticketRepo.listar({ estado: 'ACTIVOS', limite: 40 })).filter(t => t.origen !== 'AUTOMATICO');
    const resultados = [];
    for (const t of activos) {
      const r = await this.clasificador.revisarTicket(t);
      resultados.push({ id: t.id, codigo: t.codigo, titulo: t.titulo, vencido: t.vencido, actual: { tipo: t.tipo, prioridad: t.prioridad }, sugerido: { tipo: r.tipo, prioridad: r.prioridad },
        cambia: r.tipo !== t.tipo || r.prioridad !== t.prioridad, motivo: r.motivo });
    }
    return R.ok(`${resultados.filter(x => x.cambia).length} de ${resultados.length} tickets con cambios sugeridos.`, resultados, 'TicketService');
  }

  /** Aplica los cambios que el Administrador aceptó de la revisión de la IA: cambios = [{id, tipo, prioridad, motivo?}]. */
  async aplicarRevisionIA(cambios, ctx) {
    const permiso = this.seguridad.verificarPermiso(ctx.usuario.rol, 'gestionarTickets'); if (!permiso.exito) return permiso;
    if (!Array.isArray(cambios) || !cambios.length) return R.fallo('No hay cambios para aplicar.', null, 'TicketService');
    return this.driver.transaccion(async () => {
      let n = 0;
      for (const c of cambios.slice(0, 40)) {
        const tipo = String(c.tipo || '').toUpperCase(), prioridad = String(c.prioridad || '').toUpperCase();
        if (!TIPOS.includes(tipo) || !PRIORIDADES.includes(prioridad)) continue;
        const t = await this.ticketRepo.buscarPorId(c.id, true);
        if (!t || ['RESUELTO', 'CERRADO'].includes(t.estado) || (t.tipo === tipo && t.prioridad === prioridad)) continue;
        await this.ticketRepo.reclasificarPorIA(t.id, { tipo, prioridad, slaHoras: SLA_HORAS[prioridad], justificacion: c.motivo || 'Revisión de la IA aceptada por el Administrador' });
        await this.auditoria.registrar(ctx, 'REVISION_IA', 'ticket', t.codigo, String(c.motivo || 'Revisión de la IA').slice(0, 200), `${t.tipo}/${t.prioridad}`, `${tipo}/${prioridad}`);
        n++;
      }
      return R.ok(`${n} ticket(s) actualizado(s) según la revisión de la IA.`, { actualizados: n }, 'TicketService');
    });
  }

  /** El Administrador puede corregir la clasificación de la IA. */
  async corregirClasificacion(id, { tipo, prioridad }, ctx) {
    const permiso = this.seguridad.verificarPermiso(ctx.usuario.rol, 'gestionarTickets'); if (!permiso.exito) return permiso;
    tipo = String(tipo || '').toUpperCase(); prioridad = String(prioridad || '').toUpperCase();
    if (!TIPOS.includes(tipo)) return R.fallo(`Tipo inválido. Use: ${TIPOS.join(', ')}.`, null, 'TicketService');
    if (!PRIORIDADES.includes(prioridad)) return R.fallo(`Prioridad inválida. Use: ${PRIORIDADES.join(', ')}.`, null, 'TicketService');
    return this.driver.transaccion(async () => {
      const t = await this.ticketRepo.buscarPorId(id, true);
      if (!t) return R.fallo('Ticket no encontrado.', null, 'TicketService', 404);
      if (tipo === t.tipo && prioridad === t.prioridad) return R.fallo('La clasificación indicada es igual a la actual.', null, 'TicketService');
      const corregido = t.origen === 'IA' && (tipo !== t.ia_tipo || prioridad !== t.ia_prioridad);
      await this.ticketRepo.actualizarClasificacion(t.id, { tipo, prioridad, slaHoras: SLA_HORAS[prioridad], corregido });
      await this.auditoria.registrar(ctx, 'CORREGIR_CLASIFICACION', 'ticket', t.codigo, corregido ? 'Corrección de la clasificación de la IA' : 'Cambio de clasificación', `${t.tipo}/${t.prioridad}`, `${tipo}/${prioridad}`);
      return R.ok(`Ticket ${t.codigo} reclasificado a ${tipo} / ${prioridad}.`, await this.ticketRepo.buscarPorId(t.id), 'TicketService');
    });
  }

  async asignar(id, responsableId, ctx) {
    const permiso = this.seguridad.verificarPermiso(ctx.usuario.rol, 'gestionarTickets'); if (!permiso.exito) return permiso;
    const u = (await this.ticketRepo.usuariosActivos()).find(x => x.id === Number(responsableId));
    if (!u) return R.fallo('Seleccione un responsable activo.', null, 'TicketService');
    return this.driver.transaccion(async () => {
      const t = await this.ticketRepo.buscarPorId(id, true);
      if (!t) return R.fallo('Ticket no encontrado.', null, 'TicketService', 404);
      await this.ticketRepo.asignar(t.id, u.id);
      await this.auditoria.registrar(ctx, 'ASIGNAR', 'ticket', t.codigo, `Responsable: ${u.nombre}`, t.responsable || 'Sin asignar', u.nombre);
      return R.ok(`Ticket ${t.codigo} asignado a ${u.nombre}.`, await this.ticketRepo.buscarPorId(t.id), 'TicketService');
    });
  }

  /** Cambio de estado: lo puede hacer el Administrador o el responsable asignado. */
  async cambiarEstado(id, estado, nota, ctx) {
    const permiso = this.seguridad.verificarPermiso(ctx.usuario.rol, 'verTickets'); if (!permiso.exito) return permiso;
    estado = String(estado || '').toUpperCase();
    if (!ESTADOS.includes(estado)) return R.fallo(`Estado inválido. Use: ${ESTADOS.join(', ')}.`, null, 'TicketService');
    return this.driver.transaccion(async () => {
      const t = await this.ticketRepo.buscarPorId(id, true);
      if (!t) return R.fallo('Ticket no encontrado.', null, 'TicketService', 404);
      if (!this.#esAdmin(ctx) && t.responsable_id !== ctx.usuario.id) return R.fallo('Solo el Administrador o el responsable asignado pueden cambiar el estado del ticket.', null, 'TicketService', 403);
      if (!TRANSICIONES[t.estado].includes(estado)) return R.fallo(`Transición no permitida: ${t.estado} → ${estado}.`, null, 'TicketService', 409);
      await this.ticketRepo.cambiarEstado(t.id, estado);
      if (nota && String(nota).trim()) await this.ticketRepo.agregarComentario(t.id, ctx.usuario.id, String(nota).trim().slice(0, 1000));
      await this.auditoria.registrar(ctx, 'CAMBIO_ESTADO', 'ticket', t.codigo, nota ? String(nota).trim().slice(0, 200) : null, t.estado, estado);
      return R.ok(`Ticket ${t.codigo}: ${t.estado} → ${estado}.`, await this.ticketRepo.buscarPorId(t.id), 'TicketService');
    });
  }

  async comentar(id, texto, ctx) {
    const permiso = this.seguridad.verificarPermiso(ctx.usuario.rol, 'verTickets'); if (!permiso.exito) return permiso;
    texto = String(texto || '').trim();
    if (!texto) return R.fallo('Escriba el comentario.', null, 'TicketService');
    const t = await this.ticketRepo.buscarPorId(id);
    if (!t) return R.fallo('Ticket no encontrado.', null, 'TicketService', 404);
    if (!this.#puedeVer(t, ctx)) return R.fallo('No tiene acceso a este ticket.', null, 'TicketService', 403);
    await this.ticketRepo.agregarComentario(t.id, ctx.usuario.id, texto.slice(0, 1000));
    return R.ok('Comentario agregado.', await this.obtener(id, ctx).then(r => r.datos), 'TicketService', 201);
  }

  // ---------- Alertas de stock mínimo (reposición automática) ----------
  /**
   * Se llama cada vez que cambian las existencias de un producto.
   *  · stock <= mínimo  -> crea (una sola vez) el ticket de REPOSICION; si llega a 0 lo escala a CRITICA.
   *  · stock >  mínimo  -> resuelve automáticamente el ticket de reposición abierto.
   */
  async revisarStock(productoId, ctx = SISTEMA) {
    const p = await this.ticketRepo.producto(productoId);
    if (!p || !p.activo) return null;
    const activo = await this.ticketRepo.reposicionActiva(p.id);
    if (p.existencias <= p.stock_minimo) {
      const prioridad = p.existencias === 0 ? 'CRITICA' : p.existencias <= Math.floor(p.stock_minimo / 2) ? 'ALTA' : 'MEDIA';
      if (activo) {
        const t = await this.ticketRepo.buscarPorId(activo.id);
        if (prioridad === 'CRITICA' && t.prioridad !== 'CRITICA') {
          await this.ticketRepo.actualizarClasificacion(t.id, { tipo: t.tipo, prioridad, slaHoras: SLA_HORAS[prioridad], corregido: false });
          await this.auditoria.registrar(ctx, 'ESCALAR', 'ticket', t.codigo, `Producto ${p.referencia} agotado`, t.prioridad, prioridad);
        }
        return t;
      }
      const responsable = await this.ticketRepo.primerUsuarioActivo('ADMIN');
      const t = await this.ticketRepo.crear({
        titulo: `Reponer ${p.referencia} - ${p.nombre}`,
        descripcion: `Alerta automática: existencias ${p.existencias} (stock mínimo ${p.stock_minimo}). Registrar la compra de reposición al proveedor.`,
        tipo: 'REPOSICION', prioridad, productoId: p.id, creadorId: null, responsableId: responsable?.id ?? null,
        origen: 'AUTOMATICO', slaHoras: SLA_HORAS[prioridad], soloSiNoExiste: true
      });
      if (t) await this.auditoria.registrar(ctx, 'CREAR', 'ticket', t.codigo, `Reposición automática: ${p.referencia} con ${p.existencias} uds (mínimo ${p.stock_minimo})`, null, t.estado);
      return t;
    }
    if (activo) {
      const t = await this.ticketRepo.buscarPorId(activo.id);
      await this.ticketRepo.cambiarEstado(t.id, 'RESUELTO');
      await this.ticketRepo.agregarComentario(t.id, ctx?.usuario?.id ?? null, `Resuelto automáticamente: las existencias subieron a ${p.existencias} (stock mínimo ${p.stock_minimo}).`);
      await this.auditoria.registrar(ctx, 'CAMBIO_ESTADO', 'ticket', t.codigo, 'Reposición completada (automático)', t.estado, 'RESUELTO');
    }
    return null;
  }

  /** Revisa todo el catálogo (al iniciar el sistema y tras restaurar los datos de prueba). */
  async barrido() {
    for (const { id } of await this.ticketRepo.productosBajoMinimo()) await this.revisarStock(id, SISTEMA);
  }
}
