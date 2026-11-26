// CAPA 2: PERSISTENCIA - Repositorios de usuarios, movimientos, pagos, compras y auditoría (PostgreSQL)
export class UsuarioRepository {
  constructor(driver) { this.db = driver; }
  listar() { return this.db.query('SELECT id,nombre,email,rol,activo,creado FROM usuarios ORDER BY id'); }
  buscarPorEmail(email) { return this.db.uno('SELECT * FROM usuarios WHERE email = ?', [String(email).toLowerCase().trim()]); }
  buscarPorId(id) { return this.db.uno('SELECT id,nombre,email,rol,activo,creado FROM usuarios WHERE id = ?', [Number(id)]); }
  crear({ nombre, email, password_hash, rol }) {
    return this.db.uno('INSERT INTO usuarios (nombre,email,password_hash,rol) VALUES (?,?,?,?) RETURNING id,nombre,email,rol,activo,creado',
      [nombre, String(email).toLowerCase().trim(), password_hash, rol]);
  }
  async actualizar(id, { nombre, rol, activo }) {
    await this.db.query('UPDATE usuarios SET nombre=?, rol=?, activo=? WHERE id=?', [nombre, rol, activo ? 1 : 0, Number(id)]);
    return this.buscarPorId(id);
  }
  cambiarPassword(id, hash) { return this.db.query('UPDATE usuarios SET password_hash=? WHERE id=?', [hash, Number(id)]); }
  async contarAdminsActivos() { return (await this.db.uno(`SELECT COUNT(*) AS c FROM usuarios WHERE rol='ADMIN' AND activo=1`)).c; }
}

export class MovimientoRepository {
  constructor(driver) { this.db = driver; }
  registrar({ productoId, tipo, cantidad, stockResultante, referencia = null, nota = null, usuarioId = null }) {
    return this.db.query(`INSERT INTO movimientos_inventario (producto_id,tipo,cantidad,stock_resultante,referencia,nota,usuario_id) VALUES (?,?,?,?,?,?,?)`,
      [productoId, tipo, cantidad, stockResultante, referencia, nota, usuarioId]);
  }
  listar({ productoId = null, tipo = null, limite = 300 } = {}) {
    const where = [], params = [];
    if (productoId) { where.push('m.producto_id = ?'); params.push(Number(productoId)); }
    if (tipo) { where.push('m.tipo = ?'); params.push(tipo); }
    return this.db.query(`
      SELECT m.*, p.referencia AS referencia_producto, p.nombre AS producto, u.nombre AS usuario
      FROM movimientos_inventario m
      JOIN productos p ON p.id = m.producto_id
      LEFT JOIN usuarios u ON u.id = m.usuario_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY m.id DESC LIMIT ?`, [...params, limite]);
  }
}

export class PagoRepository {
  constructor(driver) { this.db = driver; }
  async registrar({ pedidoId, monto, metodo, usuarioId }) {
    return (await this.db.uno('INSERT INTO pagos (pedido_id,monto,metodo,usuario_id) VALUES (?,?,?,?) RETURNING id', [pedidoId, monto, metodo, usuarioId])).id;
  }
  listarPorPedido(pedidoId) {
    return this.db.query(`SELECT g.*, u.nombre AS usuario FROM pagos g LEFT JOIN usuarios u ON u.id = g.usuario_id WHERE g.pedido_id = ? ORDER BY g.id`, [Number(pedidoId)]);
  }
}

export class CompraRepository {
  constructor(driver) { this.db = driver; }
  async crear({ proveedorId, nota, usuarioId, items }) {
    const codigo = 'CMP-' + (await this.db.uno(`SELECT nextval('seq_compra') AS n`)).n;
    const total = items.reduce((a, i) => a + i.cantidad * i.costoUnitario, 0);
    const { id } = await this.db.uno('INSERT INTO compras (codigo,proveedor_id,total,nota,usuario_id) VALUES (?,?,?,?,?) RETURNING id', [codigo, proveedorId, total, nota, usuarioId]);
    for (const i of items) await this.db.query('INSERT INTO compra_items (compra_id,producto_id,cantidad,costo_unitario) VALUES (?,?,?,?)', [id, i.productoId, i.cantidad, i.costoUnitario]);
    return { id, codigo, total };
  }
  listar() {
    return this.db.query(`
      SELECT c.*, pr.nombre AS proveedor, u.nombre AS usuario,
             (SELECT COUNT(*) FROM compra_items WHERE compra_id = c.id) AS lineas
      FROM compras c LEFT JOIN proveedores pr ON pr.id = c.proveedor_id LEFT JOIN usuarios u ON u.id = c.usuario_id
      ORDER BY c.id DESC`);
  }
  async buscarPorId(id) {
    const c = await this.db.uno(`SELECT c.*, pr.nombre AS proveedor, u.nombre AS usuario FROM compras c
      LEFT JOIN proveedores pr ON pr.id = c.proveedor_id LEFT JOIN usuarios u ON u.id = c.usuario_id WHERE c.id = ?`, [Number(id)]);
    if (!c) return null;
    c.items = await this.db.query(`SELECT ci.*, p.referencia, p.nombre FROM compra_items ci JOIN productos p ON p.id = ci.producto_id WHERE compra_id = ?`, [c.id]);
    return c;
  }
}

export class AuditoriaRepository {
  constructor(driver) { this.db = driver; }
  registrar({ usuarioId = null, usuarioNombre = null, accion, entidad, entidadId = null, detalle = null, valorAnterior = null, valorNuevo = null, ip = null }) {
    return this.db.query('INSERT INTO auditoria (usuario_id,usuario_nombre,accion,entidad,entidad_id,detalle,valor_anterior,valor_nuevo,ip) VALUES (?,?,?,?,?,?,?,?,?)',
      [usuarioId, usuarioNombre, accion, entidad, entidadId == null ? null : String(entidadId), detalle, valorAnterior, valorNuevo, ip]);
  }
  /** Filtros: entidad, accion, usuarioId, desde/hasta (YYYY-MM-DD), buscar (texto en detalle/usuario/entidad_id). */
  listar({ entidad = null, accion = null, usuarioId = null, desde = null, hasta = null, buscar = null, limite = 300 } = {}) {
    const where = [], params = [];
    if (entidad) { where.push('entidad = ?'); params.push(entidad); }
    if (accion) { where.push('accion = ?'); params.push(accion); }
    if (usuarioId) { where.push('usuario_id = ?'); params.push(Number(usuarioId)); }
    if (desde) { where.push('fecha >= ?::date'); params.push(desde); }
    if (hasta) { where.push("fecha < (?::date + INTERVAL '1 day')"); params.push(hasta); }
    if (buscar) { where.push('(detalle ILIKE ? OR usuario_nombre ILIKE ? OR entidad_id ILIKE ?)'); params.push(`%${buscar}%`, `%${buscar}%`, `%${buscar}%`); }
    return this.db.query(`SELECT * FROM auditoria ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, [...params, limite]);
  }
  acciones() { return this.db.query('SELECT DISTINCT accion FROM auditoria ORDER BY accion'); }
  /** Indicadores de trazabilidad (Estrategia 2): operaciones críticas con usuario asociado y accesos fallidos. */
  async indicadores() {
    const ped = await this.db.uno('SELECT COUNT(*) AS t, COUNT(vendedor_id) AS c FROM pedidos');
    const mov = await this.db.uno('SELECT COUNT(*) AS t, COUNT(usuario_id) AS c FROM movimientos_inventario');
    const aud = await this.db.uno('SELECT COUNT(*) AS t, COUNT(usuario_id) AS c FROM auditoria');
    const fall = await this.db.uno(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'LOGIN_FALLIDO' AND fecha >= LOCALTIMESTAMP(0) - INTERVAL '24 hours'`);
    const pct = (c, t) => t ? Math.round((c / t) * 1000) / 10 : 100;
    return {
      pedidosConUsuarioPct: pct(ped.c, ped.t), movimientosConUsuarioPct: pct(mov.c, mov.t),
      eventosConUsuarioPct: pct(aud.c, aud.t), totalEventos: aud.t, loginsFallidos24h: fall.n
    };
  }
}

const TSELECT = `
  SELECT t.*, p.referencia AS producto_referencia, p.nombre AS producto_nombre,
         uc.nombre AS creador, ur.nombre AS responsable, ur.rol AS responsable_rol,
         (t.estado IN ('ABIERTO','EN_PROGRESO') AND t.vence IS NOT NULL AND t.vence < LOCALTIMESTAMP(0)) AS vencido,
         ROUND((EXTRACT(EPOCH FROM (COALESCE(t.resuelto, LOCALTIMESTAMP(0)) - t.creado)) / 3600.0)::numeric, 1)::float AS horas_abierto,
         ROUND((EXTRACT(EPOCH FROM (t.vence - LOCALTIMESTAMP(0))) / 3600.0)::numeric, 1)::float AS horas_restantes
  FROM tickets t
  LEFT JOIN productos p ON p.id = t.producto_id
  LEFT JOIN usuarios uc ON uc.id = t.creador_id
  LEFT JOIN usuarios ur ON ur.id = t.responsable_id`;

export class TicketRepository {
  constructor(driver) { this.db = driver; }

  async crear({ titulo, descripcion, tipo, prioridad, productoId = null, creadorId = null, responsableId = null, origen, iaTipo = null, iaPrioridad = null, iaJustificacion = null, slaHoras, soloSiNoExiste = false }) {
    const n = (await this.db.uno(`SELECT nextval('seq_ticket') AS n`)).n;
    const codigo = 'TCK-' + n;
    const r = await this.db.uno(`INSERT INTO tickets
      (codigo,titulo,descripcion,tipo,prioridad,producto_id,creador_id,responsable_id,origen,ia_tipo,ia_prioridad,ia_justificacion,sla_horas,vence)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, LOCALTIMESTAMP(0) + (?::int * INTERVAL '1 hour'))
      ${soloSiNoExiste ? 'ON CONFLICT DO NOTHING' : ''} RETURNING id`,
      [codigo, titulo, descripcion, tipo, prioridad, productoId, creadorId, responsableId, origen, iaTipo, iaPrioridad, iaJustificacion, slaHoras, slaHoras]);
    return r ? this.buscarPorId(r.id) : null;
  }

  buscarPorId(id, bloquear = false) {
    // FOR UPDATE no admite OUTER JOIN: se bloquea primero solo la fila del ticket.
    if (bloquear) return this.db.uno('SELECT id FROM tickets WHERE id = ? FOR UPDATE', [Number(id)]).then(x => x ? this.buscarPorId(id) : null);
    return this.db.uno(`${TSELECT} WHERE t.id = ?`, [Number(id)]);
  }

  listar({ estado, tipo, prioridad, responsableId, buscar, soloUsuarioId, vencidos, limite = 500 } = {}) {
    const where = [], params = [];
    if (estado === 'ACTIVOS') where.push(`t.estado IN ('ABIERTO','EN_PROGRESO')`);
    else if (estado) { where.push('t.estado = ?'); params.push(estado); }
    if (tipo) { where.push('t.tipo = ?'); params.push(tipo); }
    if (prioridad) { where.push('t.prioridad = ?'); params.push(prioridad); }
    if (responsableId) { where.push('t.responsable_id = ?'); params.push(Number(responsableId)); }
    if (buscar) { where.push('(t.titulo ILIKE ? OR t.descripcion ILIKE ? OR t.codigo ILIKE ?)'); params.push(`%${buscar}%`, `%${buscar}%`, `%${buscar}%`); }
    if (vencidos) where.push(`(t.estado IN ('ABIERTO','EN_PROGRESO') AND t.vence < LOCALTIMESTAMP(0))`);
    if (soloUsuarioId) { where.push('(t.creador_id = ? OR t.responsable_id = ?)'); params.push(Number(soloUsuarioId), Number(soloUsuarioId)); }
    return this.db.query(`${TSELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY (t.estado IN ('RESUELTO','CERRADO')), CASE t.prioridad WHEN 'CRITICA' THEN 0 WHEN 'ALTA' THEN 1 WHEN 'MEDIA' THEN 2 ELSE 3 END, t.id DESC LIMIT ?`, [...params, limite]);
  }

  actualizarClasificacion(id, { tipo, prioridad, slaHoras, corregido }) {
    return this.db.query(`UPDATE tickets SET tipo=?, prioridad=?, sla_horas=?, vence = creado + (?::int * INTERVAL '1 hour'),
      corregido_ia = CASE WHEN ? THEN 1 ELSE corregido_ia END, actualizado = LOCALTIMESTAMP(0) WHERE id=?`,
      [tipo, prioridad, slaHoras, slaHoras, Boolean(corregido), Number(id)]);
  }
  /** Reclasificación hecha por la IA (no cuenta como corrección humana: actualiza también lo que la IA propuso). */
  reclasificarPorIA(id, { tipo, prioridad, slaHoras, justificacion }) {
    return this.db.query(`UPDATE tickets SET tipo=?, prioridad=?, ia_tipo=?, ia_prioridad=?, ia_justificacion=?, sla_horas=?,
      vence = creado + (?::int * INTERVAL '1 hour'), actualizado = LOCALTIMESTAMP(0) WHERE id=?`,
      [tipo, prioridad, tipo, prioridad, String(justificacion || '').slice(0, 300), slaHoras, slaHoras, Number(id)]);
  }
  historial(codigo) {
    return this.db.query(`SELECT fecha, usuario_nombre, accion, detalle, valor_anterior, valor_nuevo FROM auditoria WHERE entidad = 'ticket' AND entidad_id = ? ORDER BY id DESC LIMIT 30`, [codigo]);
  }
  asignar(id, responsableId) {
    return this.db.query('UPDATE tickets SET responsable_id=?, actualizado=LOCALTIMESTAMP(0) WHERE id=?', [responsableId ? Number(responsableId) : null, Number(id)]);
  }
  cambiarEstado(id, estado) {
    const resuelve = estado === 'RESUELTO' || estado === 'CERRADO';
    return this.db.query(`UPDATE tickets SET estado=?, actualizado=LOCALTIMESTAMP(0),
      resuelto = CASE WHEN ? THEN COALESCE(resuelto, LOCALTIMESTAMP(0)) ELSE NULL END WHERE id=?`, [estado, resuelve, Number(id)]);
  }

  reposicionActiva(productoId) {
    return this.db.uno(`SELECT id FROM tickets WHERE producto_id = ? AND tipo = 'REPOSICION' AND estado IN ('ABIERTO','EN_PROGRESO')`, [Number(productoId)]);
  }

  agregarComentario(ticketId, usuarioId, texto) {
    return this.db.query('INSERT INTO ticket_comentarios (ticket_id,usuario_id,texto) VALUES (?,?,?)', [Number(ticketId), usuarioId, texto]);
  }
  comentarios(ticketId) {
    return this.db.query(`SELECT c.*, u.nombre AS usuario, u.rol FROM ticket_comentarios c LEFT JOIN usuarios u ON u.id = c.usuario_id WHERE c.ticket_id = ? ORDER BY c.id`, [Number(ticketId)]);
  }
  primerUsuarioActivo(rol) { return this.db.uno('SELECT id,nombre,rol FROM usuarios WHERE rol = ? AND activo = 1 ORDER BY id LIMIT 1', [rol]); }
  usuariosActivos() { return this.db.query('SELECT id,nombre,rol FROM usuarios WHERE activo = 1 ORDER BY rol, nombre'); }
  producto(id) { return this.db.uno('SELECT id,referencia,nombre,existencias,stock_minimo,activo FROM productos WHERE id = ?', [Number(id)]); }
  /** Tickets cuya clasificación fue corregida por el Administrador: sirven para que la IA local aprenda. */
  ejemplosCorregidos() { return this.db.query('SELECT titulo, descripcion, tipo, prioridad FROM tickets WHERE corregido_ia = 1 ORDER BY id DESC LIMIT 500'); }
  nombresClientes() { return this.db.query('SELECT nombre FROM clientes'); }
  productosBajoMinimo() { return this.db.query('SELECT id FROM productos WHERE activo = 1 AND existencias <= stock_minimo ORDER BY id'); }

  /** Series para la pestaña gráfica de estadísticas de tickets. `dias` = ventana de la gráfica diaria. */
  async estadisticas(dias) {
    const q = sql => this.db.query(sql);
    const activos = `estado IN ('ABIERTO','EN_PROGRESO')`;
    const [porEstado, porPrioridad, porTipo, porOrigen, porDia, porMes, tiempos, carga] = await Promise.all([
      q('SELECT estado, COUNT(*) AS n FROM tickets GROUP BY estado'),
      q(`SELECT prioridad, COUNT(*) FILTER (WHERE ${activos}) AS activos, COUNT(*) AS total FROM tickets GROUP BY prioridad`),
      q('SELECT tipo, COUNT(*) AS n FROM tickets GROUP BY tipo'),
      q('SELECT origen, COUNT(*) AS n FROM tickets GROUP BY origen'),
      this.db.query(`SELECT to_char(d::date, 'YYYY-MM-DD') AS dia,
          (SELECT COUNT(*) FROM tickets t WHERE t.creado::date = d::date) AS creados,
          (SELECT COUNT(*) FROM tickets t WHERE t.resuelto::date = d::date) AS resueltos
        FROM generate_series(CURRENT_DATE - (?::int - 1), CURRENT_DATE, INTERVAL '1 day') d ORDER BY d`, [dias]),
      q(`SELECT to_char(m, 'YYYY-MM') AS mes, (SELECT COUNT(*) FROM tickets t WHERE date_trunc('month', t.creado) = m) AS n
        FROM generate_series(date_trunc('month', CURRENT_DATE) - INTERVAL '5 months', date_trunc('month', CURRENT_DATE), INTERVAL '1 month') m ORDER BY m`),
      q(`SELECT prioridad, AVG(EXTRACT(EPOCH FROM (resuelto - creado)) / 3600.0) AS horas, COUNT(*) AS n FROM tickets WHERE resuelto IS NOT NULL GROUP BY prioridad`),
      q(`SELECT COALESCE(u.nombre, 'Sin asignar') AS responsable, COUNT(*) AS activos, COUNT(*) FILTER (WHERE t.vence < LOCALTIMESTAMP(0)) AS vencidos
        FROM tickets t LEFT JOIN usuarios u ON u.id = t.responsable_id WHERE t.${activos} GROUP BY 1 ORDER BY activos DESC, 1`)
    ]);
    const sla = await this.db.uno(`SELECT COUNT(*) FILTER (WHERE resuelto IS NOT NULL AND resuelto <= vence) AS dentro,
        COUNT(*) FILTER (WHERE resuelto IS NOT NULL AND resuelto > vence) AS fuera FROM tickets`);
    const ia = await this.db.uno(`SELECT COUNT(*) FILTER (WHERE origen = 'IA') AS total,
        COUNT(*) FILTER (WHERE origen = 'IA' AND corregido_ia = 0) AS sin_correccion,
        COUNT(*) FILTER (WHERE origen = 'IA' AND corregido_ia = 1) AS corregidos FROM tickets`);
    const tot = await this.db.uno(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE ${activos}) AS activos,
        COUNT(*) FILTER (WHERE ${activos} AND vence < LOCALTIMESTAMP(0)) AS vencidos, COUNT(*) FILTER (WHERE resuelto IS NOT NULL) AS resueltos FROM tickets`);
    return { porEstado, porPrioridad, porTipo, porOrigen, porDia, porMes, tiempos, carga, sla, ia, tot };
  }

  /** Indicadores de la Estrategia 1 (Documento 02). */
  async indicadores() {
    const base = await this.db.uno(`SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE estado IN ('ABIERTO','EN_PROGRESO')) AS activos,
        COUNT(*) FILTER (WHERE estado IN ('ABIERTO','EN_PROGRESO') AND vence < LOCALTIMESTAMP(0)) AS vencidos,
        COUNT(*) FILTER (WHERE resuelto IS NOT NULL) AS resueltos,
        COUNT(*) FILTER (WHERE resuelto IS NOT NULL AND resuelto <= vence) AS en_sla,
        AVG(EXTRACT(EPOCH FROM (resuelto - creado)) / 3600.0) FILTER (WHERE resuelto IS NOT NULL) AS horas_prom,
        COUNT(*) FILTER (WHERE origen = 'IA') AS ia_total,
        COUNT(*) FILTER (WHERE origen = 'IA' AND corregido_ia = 0) AS ia_sin_correccion,
        COUNT(*) FILTER (WHERE tipo = 'REPOSICION' AND date_trunc('month', creado) = date_trunc('month', LOCALTIMESTAMP(0))) AS reposiciones_mes
      FROM tickets`);
    const agot = await this.db.uno('SELECT COUNT(*) AS n FROM productos WHERE activo = 1 AND existencias = 0');
    const bajo = await this.db.uno('SELECT COUNT(*) AS n FROM productos WHERE activo = 1 AND existencias <= stock_minimo');
    const pct = (a, b) => b ? Math.round((a / b) * 1000) / 10 : null;
    return {
      total: base.total, activos: base.activos, vencidos: base.vencidos, resueltos: base.resueltos,
      tiempoPromedioResolucionHoras: base.horas_prom == null ? null : Math.round(base.horas_prom * 10) / 10,
      dentroSlaPct: pct(base.en_sla, base.resueltos),
      clasificacionesIA: base.ia_total, iaSinCorreccionPct: pct(base.ia_sin_correccion, base.ia_total),
      reposicionesMes: base.reposiciones_mes, productosAgotados: agot.n, productosBajoMinimo: bajo.n
    };
  }
}

/** Consultas de solo lectura que usa la ventana del asistente de IA (sin datos personales de clientes). */
export class AsistenteRepository {
  constructor(driver) { this.db = driver; }
  productos() { return this.db.query('SELECT referencia, nombre, existencias, stock_minimo, precio FROM productos WHERE activo = 1 ORDER BY nombre'); }
  productosDetalle() {
    return this.db.query(`SELECT p.referencia, p.nombre, c.nombre AS categoria, pr.nombre AS proveedor, p.existencias, p.stock_minimo, p.precio, p.costo
      FROM productos p LEFT JOIN categorias c ON c.id = p.categoria_id LEFT JOIN proveedores pr ON pr.id = p.proveedor_id WHERE p.activo = 1 ORDER BY p.nombre`);
  }
  pedidosPorEstado(vendedorId = null) {
    return this.db.query(`SELECT estado, COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM pedidos ${vendedorId ? 'WHERE vendedor_id = ?' : ''} GROUP BY estado`, vendedorId ? [vendedorId] : []);
  }
  pedidosPendientes(vendedorId = null) {
    return this.db.query(`SELECT codigo, total, creado FROM pedidos WHERE estado = 'Pendiente' ${vendedorId ? 'AND vendedor_id = ?' : ''} ORDER BY id DESC LIMIT 8`, vendedorId ? [vendedorId] : []);
  }
  pedidosRecientes(vendedorId = null) {
    return this.db.query(`SELECT codigo, estado, total, creado FROM pedidos ${vendedorId ? 'WHERE vendedor_id = ?' : ''} ORDER BY id DESC LIMIT 15`, vendedorId ? [vendedorId] : []);
  }
  comprasRecientes() {
    return this.db.query(`SELECT c.codigo, pr.nombre AS proveedor, c.total, c.fecha FROM compras c LEFT JOIN proveedores pr ON pr.id = c.proveedor_id ORDER BY c.id DESC LIMIT 8`);
  }
  movimientosRecientes() {
    return this.db.query(`SELECT m.tipo, p.referencia, m.cantidad, m.stock_resultante, m.fecha FROM movimientos_inventario m JOIN productos p ON p.id = m.producto_id ORDER BY m.id DESC LIMIT 12`);
  }
  async conteos() {
    const c = await this.db.uno(`SELECT (SELECT COUNT(*) FROM clientes WHERE activo = 1) AS clientes, (SELECT COUNT(*) FROM proveedores WHERE activo = 1) AS proveedores,
      (SELECT COUNT(*) FROM productos WHERE activo = 1) AS productos`);
    const u = await this.db.query('SELECT rol, COUNT(*) AS n FROM usuarios WHERE activo = 1 GROUP BY rol');
    return { ...c, usuariosPorRol: Object.fromEntries(u.map(x => [x.rol, x.n])) };
  }
  auditoriaReciente() { return this.db.query('SELECT fecha, usuario_nombre, accion, entidad, entidad_id, detalle FROM auditoria ORDER BY id DESC LIMIT 10'); }
  async ventas() {
    const q = f => this.db.uno(`SELECT COALESCE(SUM(total),0) AS t, COUNT(*) AS n FROM pedidos WHERE estado IN ('Confirmado','Despachado') AND ${f}`);
    return { hoy: await q('confirmado::date = CURRENT_DATE'), mes: await q("date_trunc('month', confirmado) = date_trunc('month', LOCALTIMESTAMP)") };
  }
  tickets(usuarioId = null) {
    return this.db.query(`SELECT codigo, titulo, tipo, prioridad, estado, (vence < LOCALTIMESTAMP(0)) AS vencido FROM tickets
      WHERE estado IN ('ABIERTO','EN_PROGRESO') ${usuarioId ? 'AND (creador_id = ? OR responsable_id = ?)' : ''}
      ORDER BY CASE prioridad WHEN 'CRITICA' THEN 0 WHEN 'ALTA' THEN 1 WHEN 'MEDIA' THEN 2 ELSE 3 END, id DESC LIMIT 10`, usuarioId ? [usuarioId, usuarioId] : []);
  }
}

/** Configuración clave/valor (proveedor y claves de IA). */
export class ConfigRepository {
  constructor(driver) { this.db = driver; }
  async todos() { return Object.fromEntries((await this.db.query('SELECT clave, valor FROM configuracion')).map(r => [r.clave, r.valor])); }
  guardar(clave, valor) { return this.db.query('INSERT INTO configuracion (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, cambio = LOCALTIMESTAMP(0)', [clave, valor]); }
  borrar(clave) { return this.db.query('DELETE FROM configuracion WHERE clave = ?', [clave]); }
}
