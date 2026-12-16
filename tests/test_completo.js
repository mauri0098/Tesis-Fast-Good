/**
 * TEST COMPLETO (11/12) — prueba TODO lo que hace el sistema, como lo haría tu prima, contra la base real.
 *
 * Crea datos marcados "PRUEBA-T" (plan TZ, platos, insumos, combos, pedidos, un usuario) y NO los borra:
 * se van con sql/limpieza_entrega.sql. Correrlo ANTES de la limpieza.
 *
 * Cómo correrlo: con el servidor prendido →  node tests/test_completo.js
 *   (TEST_BASE_URL=http://localhost:3998 para otro puerto). Usa TEST_ADMIN_USER, TEST_ADMIN_PASS, ADMIN_PIN y JWT_SECRET del .env
 *   (no se muestran). Manda 4 pedidos por la web pública (el límite es 5 cada 10 minutos).
 *
 * Partes:
 *   1. CARGA DE DATOS: categoría de insumos, insumos, compra (con kg → g), salida, plan, platos con receta,
 *      editar receta, combos con su menú, desactivar y activar, la tienda, usuarios
 *   2. PEDIDO A COCINA: pedir, "Hecho" → la heladera sube y los insumos bajan
 *   3. RECORRIDO DE PEDIDOS: web todo de heladera (1 → 6 → armado 3 → 4 cobrado), panel con personalizado
 *      (1 → 2 → cocinado 6 → 3 → 4) y anular (vuelven las viandas)
 *   4. PEDIDOS AL MISMO TIEMPO: 6 pedidos juntos por 10 viandas → solo 5 entran, la heladera nunca queda negativa
 *   5. DATOS MALOS → 400 y PERMISOS: sin login → 401 en las 44 rutas del panel · cocinero → 403
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const fechas = require(path.join(__dirname, '..', 'frontend', 'compartido', 'fechas.js'));
const supabase = require(path.join(__dirname, '..', 'backend', 'config', 'supabaseClient'));
const jwt = require('jsonwebtoken');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const MARCA = 'PRUEBA-T';
let pasaron = 0;
const fallas = [];

// ── Herramientas ────────────────────────────────────────────────────────────
// comprobar → anota ✅ o ❌ con el detalle
function comprobar(nombre, salioBien, detalle) {
  if (salioBien) {
    pasaron++;
    console.log('  ✅ ' + nombre + (detalle ? ' — ' + detalle : ''));
  } else {
    fallas.push(nombre + ' — ' + detalle);
    console.log('  ❌ ' + nombre + ' — ' + detalle);
  }
  return salioBien;
}

// pedir → llama a una ruta. SALIDA: { st, data, ms }
async function pedir(metodo, ruta, cuerpo, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) { headers.Authorization = 'Bearer ' + token; }
  const opciones = { method: metodo, headers: headers };
  if (cuerpo !== undefined) { opciones.body = JSON.stringify(cuerpo); }
  const t0 = Date.now();
  const r = await fetch(BASE + ruta, opciones);
  const texto = await r.text();
  let data = texto;
  try { data = JSON.parse(texto); } catch (e) { /* no era JSON */ }
  return { st: r.status, data: data, ms: Date.now() - t0 };
}

// corto → el detalle de una respuesta en una línea
function corto(r) {
  let texto = JSON.stringify(r.data);
  if (texto && texto.length > 160) { texto = texto.slice(0, 160) + '…'; }
  return 'status=' + r.st + ' ' + texto;
}

// leerFila → lee una fila de la base directo (solo lectura), para comprobar lo que quedó guardado
async function leerFila(tabla, columnas, id) {
  const { data } = await supabase.from(tabla).select(columnas).eq('id', id).maybeSingle();
  return data;
}

(async () => {
  console.log('\n══════ TEST COMPLETO — ' + new Date().toISOString() + ' ══════');
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Cordoba' }).format(new Date());
  const entrega = fechas.fechaLocalISO(fechas.sumarDiasHabiles(fechas.parseFechaLocal(hoy), 4));
  const sufijo = String(Date.now()).slice(-5);                    // para que cada corrida tenga nombres distintos
  // la abreviatura del plan, distinta en cada corrida: 'T' + 3 letras sacadas del sufijo. Ej: 99268 → '268' → 'TCGI'
  const ABREV = 'T' + sufijo.slice(-3).split('').map(d => 'ABCDEFGHIJ'[Number(d)]).join('');

  // Login del admin y un token de cocinero (rol 2)
  const login = await pedir('POST', '/api/login', { nombre: process.env.TEST_ADMIN_USER, contraseña: process.env.TEST_ADMIN_PASS });
  const tk = login.data && login.data.token;
  if (!comprobar('Login del admin', login.st === 200 && Boolean(tk), 'status=' + login.st)) { return terminar(); }
  const tkCocinero = jwt.sign({ id: '00000000-0000-4000-8000-000000000002', rol: 2 }, process.env.JWT_SECRET, { expiresIn: '15m' });

  // ══ 1. CARGA DE DATOS ══
  console.log('\n── 1. CARGA DE DATOS ──');
  let r = await pedir('POST', '/api/categorias-insumos', { nombre: MARCA + ' Categoría ' + sufijo }, tk);
  comprobar('Crear categoría de insumos', r.st === 200 || r.st === 201, corto(r));
  const { data: catIns } = await supabase.from('categorias_insumos').select('id').eq('nombre', MARCA + ' Categoría ' + sufijo).maybeSingle();
  r = await pedir('POST', '/api/categorias-insumos', { nombre: MARCA + ' Categoría ' + sufijo }, tk);
  comprobar('Categoría repetida → no la crea dos veces', r.st >= 400 && r.st < 500, corto(r));

  // Insumos: harina (g), leche (ml), huevo (u), con stock 0
  const insumos = {};
  const ALTA = [['harina', 'g'], ['leche', 'ml'], ['huevo', 'u']];
  for (const [nombre, unidad] of ALTA) {
    r = await pedir('POST', '/api/insumos', { nombre: MARCA + ' ' + nombre + ' ' + sufijo, stock_actual: 0, stock_minimo: 100, unidad_medida: unidad, id_categoria_insumo: catIns ? catIns.id : null }, tk);
    const { data: fila } = await supabase.from('insumos').select('id, stock_actual').eq('nombre', MARCA + ' ' + nombre + ' ' + sufijo).maybeSingle();
    if (fila) { insumos[nombre] = fila.id; }
    comprobar('Crear insumo ' + nombre + ' (' + unidad + ')', (r.st === 200 || r.st === 201) && Boolean(fila), corto(r));
  }

  // Compra: 2 kg de harina (se guarda en g), 5 l de leche, 30 huevos
  r = await pedir('POST', '/api/compras', { fecha: hoy, proveedor: MARCA + ' Proveedor', items: [
    { id_insumo: insumos.harina, cantidad: 2, unidad: 'kg', fecha_vencimiento: entrega },
    { id_insumo: insumos.leche, cantidad: 5, unidad: 'lts', fecha_vencimiento: entrega },
    { id_insumo: insumos.huevo, cantidad: 30, unidad: 'u', fecha_vencimiento: entrega }] }, tk);
  comprobar('Registrar compra (3 insumos)', r.st === 200 || r.st === 201, corto(r));
  let harina = await leerFila('insumos', 'stock_actual', insumos.harina);
  let leche = await leerFila('insumos', 'stock_actual', insumos.leche);
  comprobar('Compra: 2 kg de harina → 2000 g y 5 l de leche → 5000 ml', harina && Number(harina.stock_actual) === 2000 && leche && Number(leche.stock_actual) === 5000,
    'harina ' + (harina && harina.stock_actual) + ' · leche ' + (leche && leche.stock_actual));
  const { data: lotes } = await supabase.from('lotes_insumo').select('id, cantidad_restante').eq('id_insumo', insumos.harina);
  comprobar('Compra: la harina tiene su lote con 2000', Array.isArray(lotes) && lotes.length === 1 && Number(lotes[0].cantidad_restante) === 2000, JSON.stringify(lotes));

  // Salida manual: se echaron a perder 200 g de harina
  r = await pedir('POST', '/api/salidas-stock', { motivo: 'merma', items: [{ id_insumo: insumos.harina, cantidad: 200, unidad: 'g' }] }, tk);
  harina = await leerFila('insumos', 'stock_actual', insumos.harina);
  comprobar('Salida de stock (merma 200 g) → harina 1800', (r.st === 200 || r.st === 201) && harina && Number(harina.stock_actual) === 1800, corto(r) + ' · stock ' + (harina && harina.stock_actual));
  r = await pedir('POST', '/api/salidas-stock', { motivo: 'merma', items: [{ id_insumo: insumos.harina, cantidad: 999999, unidad: 'g' }] }, tk);
  comprobar('Salida de más de lo que hay → 400 (no queda negativo)', r.st === 400, corto(r));

  // Editar insumo
  r = await pedir('PUT', '/api/insumos/' + insumos.huevo, { nombre: MARCA + ' huevo editado ' + sufijo, stock_minimo: 12, stock_actual: 30, unidad_medida: 'u', id_categoria_insumo: catIns ? catIns.id : null }, tk);
  const huevo = await leerFila('insumos', 'nombre, stock_actual', insumos.huevo);
  comprobar('Editar insumo (nombre y mínimo)', r.st === 200 && huevo && huevo.nombre.indexOf('editado') > 0, corto(r));
  comprobar('Editar insumo no toca el stock (sigue 30)', huevo && Number(huevo.stock_actual) === 30, 'stock ' + (huevo && huevo.stock_actual));

  // Plan nuevo con abreviatura TZ
    r = await pedir('POST', '/api/planes', { nombre: MARCA + ' Plan ' + sufijo, abreviatura: ABREV, descripcion: 'Plan de prueba' }, tk);
  const { data: plan } = await supabase.from('planes').select('id, codigo_plan, ultimo_numero_plato').eq('nombre', MARCA + ' Plan ' + sufijo).maybeSingle();
  comprobar('Crear plan con abreviatura TZ', (r.st === 200 || r.st === 201) && plan && plan.codigo_plan === ABREV, corto(r));
  if (!plan) { return terminar(); }
  r = await pedir('POST', '/api/planes', { nombre: MARCA + ' Otro ' + sufijo, abreviatura: ABREV, descripcion: '' }, tk);
  comprobar('Otro plan con la misma abreviatura TZ → no lo deja', r.st >= 400 && r.st < 500, corto(r));
  r = await pedir('PUT', '/api/planes/' + plan.id, { nombre: MARCA + ' Plan ' + sufijo, descripcion: 'Descripción editada' }, tk);
  comprobar('Editar plan', r.st === 200, corto(r));

  // Platos con receta: A (harina + huevo) y B (leche), C y D (para la prueba de pedidos al mismo tiempo)
  const platos = {};
  const RECETAS = [
    ['A', [{ id_insumo: insumos.harina, cantidad_necesaria: 100, unidad_medida: 'g' }, { id_insumo: insumos.huevo, cantidad_necesaria: 1, unidad_medida: 'u' }]],
    ['B', [{ id_insumo: insumos.leche, cantidad_necesaria: 200, unidad_medida: 'ml' }]],
    ['C', [{ id_insumo: insumos.harina, cantidad_necesaria: 10, unidad_medida: 'g' }]],
  ];
  for (const [letra, receta] of RECETAS) {
    r = await pedir('POST', '/api/productos/con-receta', { nombre: MARCA + ' Plato ' + letra + ' ' + sufijo, id_plan: plan.id, precio: 10000, descuento: 0, insumos: receta }, tk);
    const { data: fila } = await supabase.from('productos').select('id, codigo_plato, precio').eq('nombre', MARCA + ' Plato ' + letra + ' ' + sufijo).maybeSingle();
    if (fila) { platos[letra] = fila; }
    comprobar('Crear plato ' + letra + ' con receta', (r.st === 200 || r.st === 201) && Boolean(fila), corto(r));
  }
  comprobar('Los platos reciben código TZ1, TZ2, TZ3', platos.A && platos.A.codigo_plato === ABREV + '1' && platos.B && platos.B.codigo_plato === ABREV + '2' && platos.C && platos.C.codigo_plato === ABREV + '3',
    [platos.A, platos.B, platos.C].map(p => p && p.codigo_plato).join(', '));
  const { data: recetaA } = await supabase.from('producto_insumo').select('id').eq('id_producto', platos.A.id);
  comprobar('La receta de A tiene 2 insumos', Array.isArray(recetaA) && recetaA.length === 2, 'tiene ' + (recetaA && recetaA.length));

  // Editar receta y precio de B
  r = await pedir('POST', '/api/recetas', { id_producto: platos.B.id, precio: 12000, descuento: 10, insumos: [{ id_insumo: insumos.leche, cantidad_necesaria: 250, unidad_medida: 'ml' }, { id_insumo: insumos.huevo, cantidad_necesaria: 2, unidad_medida: 'u' }] }, tk);
  const filaB = await leerFila('productos', 'precio, descuento', platos.B.id);
  const { data: recetaB } = await supabase.from('producto_insumo').select('id').eq('id_producto', platos.B.id);
  comprobar('Editar receta de B (precio 12000, desc 10%, 2 insumos)', r.st === 200 && filaB && Number(filaB.precio) === 12000 && recetaB && recetaB.length === 2, corto(r));

  // Combos: x4 (A y B) y x2 (solo C), con su menú
  const combos = {};
  for (const [nombre, cantidad, precio, letras] of [['x4', 4, 40000, ['A', 'B']], ['x2', 2, 20000, ['C']]]) {
    r = await pedir('POST', '/api/combos', { nombre: MARCA + ' Combo ' + nombre + ' ' + sufijo, id_plan: plan.id, cantidad: cantidad, precio: precio }, tk);
    const { data: fila } = await supabase.from('combos').select('id').eq('nombre', MARCA + ' Combo ' + nombre + ' ' + sufijo).maybeSingle();
    if (fila) { combos[nombre] = fila.id; }
    comprobar('Crear combo ' + nombre, (r.st === 200 || r.st === 201) && Boolean(fila), corto(r));
    for (const letra of letras) {
      r = await pedir('POST', '/api/combos/' + combos[nombre] + '/menu', { id_producto: platos[letra].id }, tk);
      comprobar('Agregar plato ' + letra + ' al menú del combo ' + nombre, r.st === 200 || r.st === 201, corto(r));
    }
  }
  r = await pedir('POST', '/api/combos/' + combos.x4 + '/menu', { id_producto: platos.A.id }, tk);
  comprobar('Agregar dos veces el mismo plato al menú → no lo duplica', r.st >= 400 || r.st === 200, corto(r));
  const { data: menuX4 } = await supabase.from('combo_productos').select('id').eq('id_combo', combos.x4).eq('activo', true);
  comprobar('El menú del x4 tiene 2 platos (no duplicados)', menuX4 && menuX4.length === 2, 'tiene ' + (menuX4 && menuX4.length));

  // La tienda muestra el combo con su menú
  r = await pedir('GET', '/api/v1/combos');
  const enTienda = Array.isArray(r.data) && r.data.find(c => c.id === combos.x4);
  comprobar('La tienda muestra el combo x4', Boolean(enTienda), 'status=' + r.st);
  // Desactivar y volver a activar el combo
  r = await pedir('PUT', '/api/combos/' + combos.x4 + '/activo', { activo: false }, tk);
  let tienda = await pedir('GET', '/api/v1/combos');
  comprobar('Desactivar combo → desaparece de la tienda', r.st === 200 && Array.isArray(tienda.data) && !tienda.data.find(c => c.id === combos.x4), corto(r));
  r = await pedir('PUT', '/api/combos/' + combos.x4 + '/activo', { activo: true }, tk);
  tienda = await pedir('GET', '/api/v1/combos');
  comprobar('Activarlo otra vez → vuelve a la tienda', r.st === 200 && Array.isArray(tienda.data) && Boolean(tienda.data.find(c => c.id === combos.x4)), corto(r));

  // Usuarios: crear un cocinero, que entre, editarlo y desactivarlo
  const usuarioNuevo = 'pruebat' + sufijo;
  r = await pedir('POST', '/api/usuarios/crear', { nombre: MARCA, apellido: 'Cocinero', nombre_usuario: usuarioNuevo, email: usuarioNuevo + '@prueba.test', telefono: '3510000000', id_rol: 2, contraseña: 'Prueba1234!' }, tk);
  comprobar('Crear usuario cocinero', r.st === 200 || r.st === 201, corto(r));
  let loginNuevo = await pedir('POST', '/api/login', { nombre: usuarioNuevo, contraseña: 'Prueba1234!' });
  comprobar('El cocinero nuevo puede entrar', loginNuevo.st === 200, 'status=' + loginNuevo.st);
  const { data: filaUsuario } = await supabase.from('usuarios').select('id').eq('nombre_usuario', usuarioNuevo).maybeSingle();
  if (filaUsuario) {
    r = await pedir('PUT', '/api/usuarios/' + filaUsuario.id, { nombre: MARCA, apellido: 'Cocinero editado', nombre_usuario: usuarioNuevo, email: usuarioNuevo + '@prueba.test', telefono: '3510000001', id_rol: 2 }, tk);
    comprobar('Editar usuario', r.st === 200, corto(r));
    r = await pedir('PUT', '/api/planes/' + plan.id + '/cocinero', { id_cocinero: filaUsuario.id, id_cocinero_suplente: null }, tk);
    comprobar('Asignar el cocinero al plan', r.st === 200, corto(r));
  }
  r = await pedir('POST', '/api/usuarios/crear', { nombre: MARCA, apellido: 'X', nombre_usuario: usuarioNuevo, email: 'otro' + sufijo + '@prueba.test', telefono: '1', id_rol: 2, contraseña: 'Prueba1234!' }, tk);
  comprobar('Usuario con nombre repetido → no lo crea', r.st >= 400 && r.st < 500, corto(r));

  // ══ 2. PEDIDO A COCINA → HECHO → HELADERA ══
  console.log('\n── 2. PEDIDO A COCINA ──');
  r = await pedir('POST', '/api/ordenes-produccion', { fecha_para: hoy, items: [{ id_producto: platos.A.id, cantidad: 10 }, { id_producto: platos.B.id, cantidad: 6 }, { id_producto: platos.C.id, cantidad: 10 }] }, tk);
  const idOrden = r.data && r.data.id_orden;
  comprobar('Pedir a cocina 10 A, 6 B y 10 C', (r.st === 200 || r.st === 201) && Boolean(idOrden), corto(r));
  r = await pedir('GET', '/api/ordenes-produccion/pendientes', undefined, tk);
  comprobar('Aparece en pendientes', r.st === 200 && JSON.stringify(r.data).indexOf(MARCA + ' Plato A ' + sufijo) >= 0, 'status=' + r.st);
  r = await pedir('GET', '/api/cocina/tareas', undefined, tkCocinero);
  comprobar('El cocinero ve sus tareas (200)', r.st === 200, 'status=' + r.st);
  const { data: detallesOrden } = await supabase.from('orden_produccion_detalles').select('id, id_producto').eq('id_orden_produccion', idOrden);
  for (const det of (detallesOrden || [])) {
    r = await pedir('POST', '/api/ordenes-produccion/detalles/' + det.id + '/hecho', { aunque_falten_insumos: false }, tk);
    comprobar('Hecho del plato ' + det.id_producto, r.st === 200, corto(r));
  }
  r = await pedir('POST', '/api/ordenes-produccion/detalles/' + (detallesOrden && detallesOrden[0] && detallesOrden[0].id) + '/hecho', {}, tk);
  comprobar('Hecho dos veces → no suma otra vez', r.st >= 400 && r.st < 500, corto(r));
  const heladeraA = await leerFila('productos', 'stock_heladera', platos.A.id);
  const heladeraC = await leerFila('productos', 'stock_heladera', platos.C.id);
  comprobar('Heladera: A = 10 y C = 10', heladeraA && heladeraA.stock_heladera === 10 && heladeraC && heladeraC.stock_heladera === 10, 'A ' + (heladeraA && heladeraA.stock_heladera) + ' · C ' + (heladeraC && heladeraC.stock_heladera));
  harina = await leerFila('insumos', 'stock_actual', insumos.harina);
  comprobar('Insumos: harina bajó 10×100 (A) + 10×10 (C) = 1100 → 700 g', harina && Number(harina.stock_actual) === 700, 'harina ' + (harina && harina.stock_actual));
  const hechos = await pedir('GET', '/api/ordenes-produccion/hechos-hoy', undefined, tk);
  comprobar('Aparecen en "hechos hoy"', hechos.st === 200 && JSON.stringify(hechos.data).indexOf(MARCA) >= 0, 'status=' + hechos.st);

  // ══ 3. RECORRIDO DE PEDIDOS ══
  console.log('\n── 3. RECORRIDO DE PEDIDOS ──');
  const cliente = { cliente_nombre: MARCA + ' Cliente', cliente_direccion: 'Calle Prueba 123', cliente_telefono: '3515550000', cliente_email: '',
    fecha_entrega: entrega, metodo_pago: 'Efectivo', tipo_entrega: 'Retiro en local', barrio_id: null, observaciones: 'PRUEBA: no preparar' };

  // 3a. Web: combo x4 con 2 A + 2 B, todo de la heladera
  r = await pedir('POST', '/api/pedidos-combos', Object.assign({ combos: [{ id_combo: combos.x4, platos: [{ producto_id: platos.A.id, cantidad: 2, personalizado: null }, { producto_id: platos.B.id, cantidad: 2, personalizado: null }] }] }, cliente));
  const idWeb = r.data && r.data.id_pedido;
  comprobar('Web: pedido de combo x4 (2 A + 2 B)', r.st === 200 && Boolean(idWeb), corto(r));
  comprobar('Web: el total lo calcula el servidor ($40.000)', r.data && Number(r.data.total) === 40000, 'total ' + (r.data && r.data.total));
  r = await pedir('POST', '/api/pedidos-combos', Object.assign({ combos: [{ id_combo: combos.x4, platos: [{ producto_id: platos.A.id, cantidad: 3, personalizado: null }] }] }, cliente));
  comprobar('Web: el combo no suma justo (3 de 4) → 400', r.st === 400, corto(r));
  r = await pedir('POST', '/api/pedidos-combos', Object.assign({ combos: [{ id_combo: combos.x4, platos: [{ producto_id: platos.C.id, cantidad: 4, personalizado: null }] }] }, cliente));
  comprobar('Web: plato que no está en el menú del combo → 400', r.st === 400, corto(r));
  r = await pedir('POST', '/api/panel/pedidos-combos', Object.assign({}, cliente, { total: 1, combos: [{ id_combo: combos.x4, precio: 1, platos: [{ producto_id: platos.A.id, cantidad: 4, personalizado: '' }] }], fecha_entrega: hoy }), tk);
  comprobar('Panel: entrega para hoy (sin día de producción) → 400', r.st === 400, corto(r));

  if (idWeb) {
    r = await pedir('PUT', '/api/pedidos/' + idWeb + '/estado', { estado_id: 2 }, tk);
    let fila = await leerFila('pedidos', 'id_estado', idWeb);
    comprobar('Web: confirmar (1 → 2) → pasa solo a 6 "Por armar"', r.st === 200 && fila && fila.id_estado === 6, corto(r) + ' · estado ' + (fila && fila.id_estado));
    r = await pedir('PUT', '/api/pedidos/' + idWeb + '/estado', { estado_id: 4 }, tk);
    comprobar('Web: saltar a Entregado sin armar → no deja', r.st >= 400 && r.st < 500, corto(r));
    r = await pedir('POST', '/api/pedidos/' + idWeb + '/armado', { fecha: entrega }, tk);
    fila = await leerFila('pedidos', 'id_estado, armado_en', idWeb);
    comprobar('Web: armado → 3 "Listo para entregar"', r.st === 200 && fila && fila.id_estado === 3 && Boolean(fila.armado_en), corto(r));
    r = await pedir('GET', '/api/envios?fecha=' + entrega, undefined, tk);
    // Envíos del día muestra SOLO los Delivery: este es 'Retiro en local', así que NO tiene que estar
    comprobar('Envíos del día: un Retiro en local no aparece (solo Delivery)', r.st === 200 && JSON.stringify(r.data).indexOf('"id":' + idWeb + ',') < 0, 'status=' + r.st);
    r = await pedir('PUT', '/api/pedidos/' + idWeb + '/estado', { estado_id: 4 }, tk);
    r = await pedir('PUT', '/api/pedidos/' + idWeb + '/pagado', { pagado: true }, tk);
    fila = await leerFila('pedidos', 'id_estado, pagado', idWeb);
    comprobar('Web: entregado (4) y cobrado', fila && fila.id_estado === 4 && fila.pagado === true, corto(r));
    r = await pedir('PUT', '/api/pedidos/' + idWeb + '/estado', { estado_id: 3 }, tk);
    fila = await leerFila('pedidos', 'id_estado', idWeb);
    comprobar('Web: volver de Entregado a Listo (se equivocó) → permitido', r.st === 200 && fila && fila.id_estado === 3, corto(r));
    await pedir('PUT', '/api/pedidos/' + idWeb + '/estado', { estado_id: 4 }, tk);
  }

  // 3b. Panel (Cargar pedido): combo x4 con 3 A de heladera + 1 A "sin sal" (personalizado)
  r = await pedir('POST', '/api/panel/pedidos-combos', Object.assign({ combos: [{ id_combo: combos.x4, platos: [{ producto_id: platos.A.id, cantidad: 3, personalizado: '' }, { producto_id: platos.A.id, cantidad: 1, personalizado: 'sin sal' }] }] }, cliente, { cliente_nombre: MARCA + ' Cliente panel' }), tk);
  const idPanel = r.data && r.data.id_pedido;
  comprobar('Panel: pedido con un personalizado "sin sal"', (r.st === 200 || r.st === 201) && Boolean(idPanel), corto(r));
  if (idPanel) {
    r = await pedir('PUT', '/api/pedidos/' + idPanel + '/estado', { estado_id: 2 }, tk);
    let fila = await leerFila('pedidos', 'id_estado', idPanel);
    comprobar('Panel: confirmar → queda en 2 (falta cocinar el personalizado)', r.st === 200 && fila && fila.id_estado === 2, corto(r) + ' · estado ' + (fila && fila.id_estado));
    r = await pedir('POST', '/api/pedidos/' + idPanel + '/armado', { fecha: entrega }, tk);
    comprobar('Panel: armar sin cocinar → 409', r.st === 409, corto(r));
    const { data: detPersonalizado } = await supabase.from('pedido_detalles').select('id').eq('id_pedido', idPanel).eq('personalizado', true).maybeSingle();
    const harinaAntes = await leerFila('insumos', 'stock_actual', insumos.harina);
    r = await pedir('PUT', '/api/pedidos/' + idPanel + '/listo-cocinero', { id_detalle: detPersonalizado && detPersonalizado.id }, tk);
    comprobar('Panel: el admin no puede tocar "Cocinado" en un plato de otro cocinero (403)', r.st === 403, corto(r));
    // lo toca el cocinero del plan (el que creó el test)
    r = await pedir('PUT', '/api/pedidos/' + idPanel + '/listo-cocinero', { id_detalle: detPersonalizado && detPersonalizado.id }, loginNuevo.data && loginNuevo.data.token);
    fila = await leerFila('pedidos', 'id_estado', idPanel);
    const harinaDespues = await leerFila('insumos', 'stock_actual', insumos.harina);
    comprobar('Panel: el cocinero toca "✓ Cocinado" → pasa a 6 "Por armar"', r.st === 200 && fila && fila.id_estado === 6, corto(r) + ' · estado ' + (fila && fila.id_estado));
    comprobar('Panel: al cocinar se descuenta la receta del personalizado (100 g de harina)', harinaAntes && harinaDespues && Number(harinaAntes.stock_actual) - Number(harinaDespues.stock_actual) === 100,
      (harinaAntes && harinaAntes.stock_actual) + ' → ' + (harinaDespues && harinaDespues.stock_actual));
    r = await pedir('POST', '/api/pedidos/' + idPanel + '/armado', { fecha: entrega }, tk);
    await pedir('PUT', '/api/pedidos/' + idPanel + '/estado', { estado_id: 4 }, tk);
    fila = await leerFila('pedidos', 'id_estado', idPanel);
    comprobar('Panel: armado y entregado (4)', fila && fila.id_estado === 4, corto(r));
  }

  // 3c. Anular: un pedido web de 4 A → vuelven a la heladera
  const antesAnular = await leerFila('productos', 'stock_heladera', platos.A.id);
  r = await pedir('POST', '/api/pedidos-combos', Object.assign({ combos: [{ id_combo: combos.x4, platos: [{ producto_id: platos.A.id, cantidad: 3, personalizado: null }, { producto_id: platos.B.id, cantidad: 1, personalizado: null }] }] }, cliente));
  const idAnular = r.data && r.data.id_pedido;
  const conPedido = await leerFila('productos', 'stock_heladera', platos.A.id);
  comprobar('Anular: el pedido baja 3 A de la heladera', idAnular && antesAnular && conPedido && antesAnular.stock_heladera - conPedido.stock_heladera === 3, corto(r));
  r = await pedir('POST', '/api/pedidos/' + idAnular + '/anular', { pin: 'mal' }, tk);
  comprobar('Anular con PIN equivocado → no anula', r.st >= 400 && r.st < 500, corto(r));
  r = await pedir('POST', '/api/pedidos/' + idAnular + '/anular', { pin: process.env.ADMIN_PIN }, tk);
  const despuesAnular = await leerFila('productos', 'stock_heladera', platos.A.id);
  comprobar('Anular → vuelven las 3 A', r.st === 200 && despuesAnular && despuesAnular.stock_heladera === antesAnular.stock_heladera, corto(r));
  r = await pedir('PUT', '/api/pedidos/' + idAnular + '/estado', { estado_id: 2 }, tk);
  comprobar('Anulado → no cambia más de estado (409)', r.st === 409, corto(r));

  // ══ 4. PEDIDOS AL MISMO TIEMPO ══
  console.log('\n── 4. PEDIDOS AL MISMO TIEMPO ──');
  const libresC = await leerFila('productos', 'stock_heladera', platos.C.id);
  const cuerpoC = Object.assign({ combos: [{ id_combo: combos.x2, platos: [{ producto_id: platos.C.id, cantidad: 2, personalizado: '' }] }] }, cliente, { cliente_nombre: MARCA + ' Simultáneo' });
  const juntos = await Promise.all([1, 2, 3, 4, 5, 6].map(() => pedir('POST', '/api/panel/pedidos-combos', cuerpoC, tk)));
  const entraron = juntos.filter(x => x.st === 200 || x.st === 201).length;
  const rechazados = juntos.filter(x => x.st === 400 || x.st === 409).length;
  const finalC = await leerFila('productos', 'stock_heladera', platos.C.id);
  comprobar('6 pedidos de 2 C al mismo tiempo, con ' + (libresC && libresC.stock_heladera) + ' libres → entran ' + Math.floor(libresC.stock_heladera / 2), entraron === Math.floor(libresC.stock_heladera / 2),
    'entraron ' + entraron + ' · rechazados ' + rechazados + ' · ' + juntos.map(x => x.st).join(','));
  comprobar('La heladera de C nunca queda negativa', finalC && finalC.stock_heladera >= 0, 'quedó ' + (finalC && finalC.stock_heladera));
  const msMax = Math.max.apply(null, juntos.map(x => x.ms));
  comprobar('Los 6 juntos responden en menos de 5 s', msMax < 5000, 'el más lento: ' + msMax + ' ms');

  // ══ 5. DATOS MALOS Y PERMISOS ══
  console.log('\n── 5. DATOS MALOS Y PERMISOS ──');
  const MALOS = [
    ['Plan sin nombre', 'POST', '/api/planes', { nombre: '', abreviatura: 'QQ' }],
    ['Plan con abreviatura de números', 'POST', '/api/planes', { nombre: MARCA + ' malo', abreviatura: '12' }],
    ['Combo con precio negativo', 'POST', '/api/combos', { nombre: MARCA + ' malo', id_plan: plan.id, cantidad: 4, precio: -5 }],
    ['Combo con cantidad 0', 'POST', '/api/combos', { nombre: MARCA + ' malo', id_plan: plan.id, cantidad: 0, precio: 100 }],
    ['Insumo con nombre de 1000 letras', 'POST', '/api/insumos', { nombre: 'x'.repeat(1000), stock_actual: 0, stock_minimo: 0, unidad_medida: 'g' }],
    ['Insumo con stock negativo', 'POST', '/api/insumos', { nombre: MARCA + ' malo', stock_actual: -5, stock_minimo: 0, unidad_medida: 'g', id_categoria_insumo: 1 }],
    ['Insumo con unidad "l"', 'POST', '/api/insumos', { nombre: MARCA + ' malo', stock_actual: 0, stock_minimo: 0, unidad_medida: 'l', id_categoria_insumo: 1 }],
    ['Editar insumo con stock negativo', 'PUT', '/api/insumos/' + insumos.huevo, { nombre: MARCA + ' malo', stock_actual: -1, stock_minimo: 0, unidad_medida: 'u', id_categoria_insumo: 1 }],
    ['Editar insumo número "abc"', 'PUT', '/api/insumos/abc', { nombre: MARCA + ' malo', stock_actual: 1, stock_minimo: 0, unidad_medida: 'u', id_categoria_insumo: 1 }],
    ['Compra con cantidad "abc"', 'POST', '/api/compras', { fecha: hoy, items: [{ id_insumo: insumos.harina, cantidad: 'abc', unidad: 'g' }] }],
    ['Compra vacía', 'POST', '/api/compras', { fecha: hoy, items: [] }],
    ['Plato con precio "gratis"', 'POST', '/api/productos/con-receta', { nombre: MARCA + ' malo', id_plan: plan.id, precio: 'gratis', insumos: [] }],
    ['Pedido a cocina para ayer', 'POST', '/api/ordenes-produccion', { fecha_para: '2020-01-01', items: [{ id_producto: platos.A.id, cantidad: 1 }] }],
    ['Pedido a cocina con cantidad 1,5', 'POST', '/api/ordenes-produccion', { fecha_para: hoy, items: [{ id_producto: platos.A.id, cantidad: 1.5 }] }],
    ['Usuario sin contraseña', 'POST', '/api/usuarios/crear', { nombre: 'x', apellido: 'x', nombre_usuario: 'x' + sufijo, email: 'x' + sufijo + '@x.test', id_rol: 2 }],
    ['Estado inexistente (99)', 'PUT', '/api/pedidos/' + (idWeb || 1) + '/estado', { estado_id: 99 }],
    ['Pedido número "abc"', 'PUT', '/api/pedidos/abc/pagado', { pagado: true }],
    // 16/12: los largos y topes nuevos
    ['Login con contraseña de 1000 letras', 'POST', '/api/login', { nombre: 'x', contraseña: 'x'.repeat(1000) }],
    ['Registro con nombre de 60 letras', 'POST', '/api/register', { nombre: 'x'.repeat(60), apellido: 'x', email: 'x' + sufijo + '@x.test', contraseña: 'Prueba1234!' }],
    ['Crear usuario con usuario de 40 letras', 'POST', '/api/usuarios/crear', { nombre: 'x', apellido: 'x', nombre_usuario: 'x'.repeat(40), email: 'y' + sufijo + '@x.test', contraseña: 'Prueba1234!', id_rol: 2 }],
    ['Editar usuario con email de 150 letras', 'PUT', '/api/usuarios/00000000-0000-4000-8000-000000000009', { nombre: 'x', apellido: 'x', nombre_usuario: 'x', email: 'x'.repeat(150), id_rol: 2 }],
    ['Plato con nombre de 200 letras', 'POST', '/api/productos/con-receta', { nombre: 'x'.repeat(200), id_plan: plan.id, precio: 100, insumos: [{ id_insumo: insumos.harina, cantidad_necesaria: 1, unidad_medida: 'g' }] }],
    ['Plato a $999.999.999', 'POST', '/api/productos/con-receta', { nombre: MARCA + ' caro', id_plan: plan.id, precio: 999999999, insumos: [{ id_insumo: insumos.harina, cantidad_necesaria: 1, unidad_medida: 'g' }] }],
    ['Receta con descuento 500', 'POST', '/api/recetas', { id_producto: platos.A.id, precio: 100, descuento: 500, insumos: [{ id_insumo: insumos.harina, cantidad_necesaria: 1, unidad_medida: 'g' }] }],
    ['Receta con cantidad 0', 'POST', '/api/recetas', { id_producto: platos.A.id, insumos: [{ id_insumo: insumos.harina, cantidad_necesaria: 0, unidad_medida: 'g' }] }],
    ['Compra con proveedor de 300 letras', 'POST', '/api/compras', { fecha: hoy, proveedor: 'x'.repeat(300), items: [{ id_insumo: insumos.harina, cantidad: 1, unidad: 'g' }] }],
    ['Compra de 99.999.999', 'POST', '/api/compras', { fecha: hoy, items: [{ id_insumo: insumos.harina, cantidad: 99999999, unidad: 'g' }] }],
  ];
  for (const [nombre, metodo, ruta, cuerpo] of MALOS) {
    r = await pedir(metodo, ruta, cuerpo, tk);
    comprobar('Dato malo: ' + nombre + ' → 400', r.st === 400, corto(r));
  }
  r = await pedir('POST', '/api/panel/pedidos-combos', Object.assign({ combos: [{ id_combo: 999999, platos: [{ producto_id: platos.A.id, cantidad: 4, personalizado: '' }] }] }, cliente), tk);
  comprobar('Panel: combo que no existe → 400', r.st === 400 || r.st === 404, corto(r));

  // Sin login → 401 en TODAS las rutas del panel que escriben
  const RUTAS_PANEL = [
    ['PUT', '/api/pedidos/1/pagado'], ['PUT', '/api/pedidos/1/transferencia-confirmada'], ['PUT', '/api/pedidos/1/pago'], ['PUT', '/api/pedidos/1/datos'],
    ['PUT', '/api/pedidos/1/estado'], ['PUT', '/api/pedidos/1/listo-cocinero'], ['POST', '/api/pedidos/1/anular'], ['PUT', '/api/planes/1/cocinero'],
    ['PUT', '/api/productos/1/cocinero'], ['POST', '/api/insumos'], ['PUT', '/api/insumos/1'], ['DELETE', '/api/insumos/1'], ['POST', '/api/categorias-insumos'],
    ['DELETE', '/api/categorias-insumos/1'], ['POST', '/api/recetas'], ['DELETE', '/api/recetas/1'], ['POST', '/api/productos/1/imagen'], ['POST', '/api/compras'],
    ['POST', '/api/salidas-stock'], ['PUT', '/api/viandas-stock/1/minimo'], ['POST', '/api/viandas-stock/descarte'], ['POST', '/api/ordenes-produccion'],
    ['POST', '/api/pedir-cocina/faltantes'], ['POST', '/api/ordenes-produccion/detalles/1/hecho'], ['DELETE', '/api/ordenes-produccion/detalles/1'],
    ['POST', '/api/pedidos/1/armado'], ['PUT', '/api/planes/1/abreviatura'], ['POST', '/api/planes'], ['PUT', '/api/planes/1'], ['PUT', '/api/planes/1/activo'],
    ['POST', '/api/planes/1/imagen'], ['POST', '/api/combos/1/imagen'], ['POST', '/api/productos/con-receta'], ['PUT', '/api/productos/1/plan'],
    ['POST', '/api/usuarios/crear'], ['PUT', '/api/usuarios/1'], ['DELETE', '/api/usuarios/1'], ['POST', '/api/combos'], ['PUT', '/api/combos/1/activo'],
    ['PUT', '/api/combos/1'], ['POST', '/api/combos/1/menu'], ['PUT', '/api/combos/1/menu/1/quitar'], ['POST', '/api/panel/pedidos-combos'],
  ];
  const sin401 = [];
  for (const [metodo, ruta] of RUTAS_PANEL) {
    r = await pedir(metodo, ruta, {});
    if (r.st !== 401) { sin401.push(metodo + ' ' + ruta + ' → ' + r.st); }
  }
  comprobar('Sin login → 401 en las ' + RUTAS_PANEL.length + ' rutas del panel que escriben', sin401.length === 0, sin401.join(' · '));

  // Cocinero → 403 en lo que es solo del admin o la dueña
  const SOLO_ADMIN = [['POST', '/api/planes'], ['POST', '/api/combos'], ['POST', '/api/insumos'], ['POST', '/api/compras'], ['POST', '/api/usuarios/crear'],
    ['DELETE', '/api/usuarios/1'], ['POST', '/api/pedidos/1/anular'], ['PUT', '/api/pedidos/1/pagado'], ['POST', '/api/ordenes-produccion'],
    ['POST', '/api/panel/pedidos-combos'], ['GET', '/api/usuarios'], ['GET', '/api/pedidos'], ['GET', '/api/movimientos?desde=' + hoy + '&hasta=' + hoy]];
  const sin403 = [];
  for (const [metodo, ruta] of SOLO_ADMIN) {
    r = await pedir(metodo, ruta, metodo === 'GET' ? undefined : {}, tkCocinero);
    if (r.st !== 403) { sin403.push(metodo + ' ' + ruta + ' → ' + r.st); }
  }
  comprobar('Cocinero → 403 en ' + SOLO_ADMIN.length + ' rutas de admin', sin403.length === 0, sin403.join(' · '));
  r = await pedir('GET', '/api/pedidos', undefined, 'token.falso.123');
  comprobar('Token falso → 401', r.st === 401, 'status=' + r.st);

  terminar();
})().catch((e) => { console.log('💥 El test se cortó: ' + e.message); terminar(); });

function terminar() {
  console.log('\n══════ RESUMEN ══════');
  console.log('  ✅ Pasaron:  ' + pasaron);
  console.log('  ❌ Fallaron: ' + fallas.length);
  fallas.forEach(f => console.log('     · ' + f));
  process.exitCode = fallas.length === 0 ? 0 : 1;
}
