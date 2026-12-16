/**
 * TEST DE ESTRÉS (16/12) — muchos pedidos y muchas consultas a la vez, y algunos "ataques", para ver si el
 * sistema se pone lento o se rompe. Va contra la base REAL: correrlo ANTES de sql/limpieza_entrega.sql.
 *
 * Cómo correrlo: con el servidor RECIÉN prendido (los límites por IP arrancan en 0)
 *   TEST_BASE_URL=http://localhost:3998 node tests/test_estres.js
 *   Necesita una corrida antes de tests/test_completo.js (usa su combo "PRUEBA-T Combo x2" y su plato C).
 *
 * Partes:
 *   1. LECTURA: 400 consultas de las pantallas pesadas (Inicio, Consultar pedidos, Heladera, Armado, Compras…), de a 25 juntas
 *   2. ESCRITURA: 200 pedidos del panel, de a 20 juntos (personalizados "ESTRÉS": no usan la heladera)
 *   3. MEZCLA: 60 pedidos y 240 consultas, todo junto
 *   4. ATAQUES: cuerpo gigante, JSON roto, 50 combos, fuerza bruta al login, muchos pedidos web
 *   5. ¿Sigue vivo y rápido después de todo?
 * Los pedidos quedan marcados "PRUEBA-T ESTRÉS" y se van con la limpieza.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const fechas = require(path.join(__dirname, '..', 'frontend', 'compartido', 'fechas.js'));
const supabase = require(path.join(__dirname, '..', 'backend', 'config', 'supabaseClient'));

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const fallas = [];
let pasaron = 0;

// comprobar → anota ✅ o ❌
function comprobar(nombre, salioBien, detalle) {
  if (salioBien) {
    pasaron++;
    console.log('  ✅ ' + nombre + ' — ' + detalle);
  } else {
    fallas.push(nombre + ' — ' + detalle);
    console.log('  ❌ ' + nombre + ' — ' + detalle);
  }
}

// pedir → una llamada al servidor. SALIDA: { st, ms, data }
async function pedir(metodo, ruta, cuerpo, token, cuerpoCrudo) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) { headers.Authorization = 'Bearer ' + token; }
  const opciones = { method: metodo, headers: headers };
  if (cuerpo !== undefined) { opciones.body = JSON.stringify(cuerpo); }
  if (cuerpoCrudo !== undefined) { opciones.body = cuerpoCrudo; }
  const t0 = Date.now();
  try {
    const r = await fetch(BASE + ruta, opciones);
    const texto = await r.text();
    let data = texto;
    try { data = JSON.parse(texto); } catch (e) { /* no era JSON */ }
    return { st: r.status, ms: Date.now() - t0, data: data };
  } catch (e) {
    return { st: 0, ms: Date.now() - t0, data: e.message };              // 0 = el servidor no contestó
  }
}

// enTandas → corre "tareas" (funciones que devuelven una promesa) de a "juntas" por vez. SALIDA: los resultados
async function enTandas(tareas, juntas) {
  const resultados = [];
  let siguiente = 0;
  async function trabajador() {
    while (siguiente < tareas.length) {
      const yo = siguiente;
      siguiente++;
      resultados[yo] = await tareas[yo]();
    }
  }
  const trabajadores = [];
  for (let i = 0; i < juntas; i++) { trabajadores.push(trabajador()); }
  await Promise.all(trabajadores);
  return resultados;
}

// medir → los tiempos de una tanda: mitad (p50), el 95 % (p95), el peor, y cuántos fallaron
function medir(resultados) {
  const tiempos = resultados.map(r => r.ms).sort((a, b) => a - b);
  const errores = resultados.filter(r => r.st === 0 || r.st >= 500);
  const codigos = {};
  resultados.forEach(r => { codigos[r.st] = (codigos[r.st] || 0) + 1; });
  return {
    p50: tiempos[Math.floor(tiempos.length * 0.5)],
    p95: tiempos[Math.floor(tiempos.length * 0.95)],
    peor: tiempos[tiempos.length - 1],
    errores: errores.length,
    codigos: JSON.stringify(codigos),
  };
}

(async () => {
  console.log('\n══════ TEST DE ESTRÉS — ' + new Date().toISOString() + ' — ' + BASE + ' ══════');
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Cordoba' }).format(new Date());
  const hace30 = fechas.fechaLocalISO(new Date(fechas.parseFechaLocal(hoy).getTime() - 30 * 86400000));
  const entrega = fechas.fechaLocalISO(fechas.sumarDiasHabiles(fechas.parseFechaLocal(hoy), 4));

  // Preparación: login y el combo de prueba
  const login = await pedir('POST', '/api/login', { nombre: process.env.TEST_ADMIN_USER, contraseña: process.env.TEST_ADMIN_PASS });
  const tk = login.data && login.data.token;
  if (!tk) { console.log('💥 No se pudo entrar: ' + login.st); return terminar(); }
  const { data: combo } = await supabase.from('combos').select('id').like('nombre', 'PRUEBA-T Combo x2%').eq('activo', true).order('id', { ascending: false }).limit(1).maybeSingle();
  const { data: menu } = combo ? await supabase.from('combo_productos').select('id_producto').eq('id_combo', combo.id).eq('activo', true).limit(1).maybeSingle() : { data: null };
  if (!combo || !menu) { console.log('💥 Falta el combo de prueba: correr antes tests/test_completo.js'); return terminar(); }
  console.log('  (combo de prueba #' + combo.id + ', plato #' + menu.id_producto + ')');

  const cuerpoPedido = (n) => ({
    combos: [{ id_combo: combo.id, platos: [{ producto_id: menu.id_producto, cantidad: 2, personalizado: 'ESTRÉS ' + n }] }],
    cliente_nombre: 'PRUEBA-T ESTRÉS ' + n, cliente_direccion: 'Calle Prueba 1', cliente_telefono: '3510000000', cliente_email: '',
    fecha_entrega: entrega, metodo_pago: 'Efectivo', tipo_entrega: 'Retiro en local', barrio_id: null, observaciones: 'PRUEBA-T ESTRÉS: no preparar',
  });

  const LECTURAS = [
    '/api/pedidos?desde=' + hace30 + '&hasta=' + hoy,            // Inicio y Consultar pedidos (30 días)
    '/api/pedidos?entrega_desde=' + hace30,
    '/api/viandas-stock',                                         // Heladera
    '/api/insumos',                                               // Stock
    '/api/recetas',
    '/api/armado?fecha=' + entrega,                               // Armado
    '/api/envios?fecha=' + entrega,                               // Envíos
    '/api/cocina/tareas',                                         // Cocina
    '/api/compras/resumen?desde=' + hace30 + '&hasta=' + hoy,     // Compras
    '/api/movimientos?desde=' + hace30 + '&hasta=' + hoy,         // Movimientos (30 días: la más pesada)
    '/api/v1/combos',                                             // la tienda
  ];

  // ══ 1. LECTURA ══
  console.log('\n── 1. LECTURA: 400 consultas, de a 25 juntas ──');
  let t0 = Date.now();
  const lecturas = await enTandas(Array.from({ length: 400 }, (_, i) => () => pedir('GET', LECTURAS[i % LECTURAS.length], undefined, tk)), 25);
  let m = medir(lecturas);
  const segLectura = (Date.now() - t0) / 1000;
  comprobar('400 consultas sin errores del servidor', m.errores === 0, 'códigos ' + m.codigos);
  comprobar('Tiempos de las consultas (con 25 a la vez)', m.p95 < 8000, 'mitad ' + m.p50 + ' ms · 95 % ' + m.p95 + ' ms · peor ' + m.peor + ' ms · total ' + segLectura.toFixed(1) + ' s (' + (400 / segLectura).toFixed(1) + ' por segundo)');
  // la más lenta por ruta
  const porRuta = {};
  lecturas.forEach((r, i) => { const ruta = LECTURAS[i % LECTURAS.length].split('?')[0]; if (!porRuta[ruta] || r.ms > porRuta[ruta]) { porRuta[ruta] = r.ms; } });
  console.log('     la más lenta de cada una: ' + Object.keys(porRuta).map(k => k.replace('/api/', '') + ' ' + porRuta[k] + ' ms').join(' · '));

  // ══ 2. ESCRITURA ══
  console.log('\n── 2. ESCRITURA: 200 pedidos del panel, de a 20 juntos ──');
  const { count: antes } = await supabase.from('pedidos').select('id', { count: 'exact', head: true });
  t0 = Date.now();
  const pedidos = await enTandas(Array.from({ length: 200 }, (_, i) => () => pedir('POST', '/api/panel/pedidos-combos', cuerpoPedido(i), tk)), 20);
  m = medir(pedidos);
  const segPedidos = (Date.now() - t0) / 1000;
  const creados = pedidos.filter(r => r.st === 200 || r.st === 201).length;
  const { count: despues } = await supabase.from('pedidos').select('id', { count: 'exact', head: true });
  comprobar('200 pedidos sin errores del servidor', m.errores === 0, 'códigos ' + m.codigos);
  comprobar('Tiempos de los pedidos (20 a la vez)', m.p95 < 8000, 'mitad ' + m.p50 + ' ms · 95 % ' + m.p95 + ' ms · peor ' + m.peor + ' ms · total ' + segPedidos.toFixed(1) + ' s (' + (200 / segPedidos).toFixed(1) + ' por segundo)');
  comprobar('En la base hay exactamente los pedidos que dijeron "creado"', despues - antes === creados, 'dijeron creado ' + creados + ' · en la base +' + (despues - antes));
  const numeros = pedidos.map(r => r.data && r.data.id_pedido).filter(Boolean);
  const vistos = {};                                              // { número: true } los que ya aparecieron
  let repetidos = 0;
  numeros.forEach((n) => {
    // ¿ya apareció este número? SÍ: dos pedidos con el #500 · NO: es nuevo
    if (vistos[n]) {
      repetidos++;
    }
    vistos[n] = true;
  });
  comprobar('Ningún número de pedido repetido', repetidos === 0, numeros.length + ' números, ' + repetidos + ' repetidos');

  // ══ 3. MEZCLA ══
  console.log('\n── 3. MEZCLA: 60 pedidos y 240 consultas, todo junto (de a 30) ──');
  const tareasMezcla = [];
  for (let i = 0; i < 300; i++) {
    if (i % 5 === 0) { tareasMezcla.push(() => pedir('POST', '/api/panel/pedidos-combos', cuerpoPedido('M' + i), tk)); }
    else { tareasMezcla.push(() => pedir('GET', LECTURAS[i % LECTURAS.length], undefined, tk)); }
  }
  t0 = Date.now();
  const mezcla = await enTandas(tareasMezcla, 30);
  m = medir(mezcla);
  comprobar('Mezcla sin errores del servidor', m.errores === 0, 'códigos ' + m.codigos);
  comprobar('Tiempos de la mezcla (30 a la vez)', m.p95 < 10000, 'mitad ' + m.p50 + ' ms · 95 % ' + m.p95 + ' ms · peor ' + m.peor + ' ms · total ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');

  // ══ 4. ATAQUES ══
  console.log('\n── 4. ATAQUES ──');
  let r = await pedir('POST', '/api/panel/pedidos-combos', undefined, tk, JSON.stringify({ basura: 'x'.repeat(2 * 1024 * 1024) }));
  comprobar('Cuerpo de 2 MB → lo rechaza (413) sin caerse', r.st === 413, 'status ' + r.st + ' en ' + r.ms + ' ms');
  r = await pedir('POST', '/api/panel/pedidos-combos', undefined, tk, '{"combos": [ esto no es json');
  comprobar('JSON roto → 400, no 500', r.st === 400, 'status ' + r.st + ' ' + String(JSON.stringify(r.data)).slice(0, 80));
  const cincuenta = cuerpoPedido('X');
  cincuenta.combos = Array.from({ length: 50 }, () => cincuenta.combos[0]);
  r = await pedir('POST', '/api/panel/pedidos-combos', cincuenta, tk);
  comprobar('Pedido con 50 combos → 400', r.st === 400, 'status ' + r.st + ' ' + String(JSON.stringify(r.data)).slice(0, 80));
  const muchos = cuerpoPedido('Y');
  muchos.combos[0].platos = Array.from({ length: 5000 }, () => ({ producto_id: menu.id_producto, cantidad: 1, personalizado: 'x' }));
  r = await pedir('POST', '/api/panel/pedidos-combos', muchos, tk);
  comprobar('Combo con 5000 renglones → lo rechaza rápido', r.st >= 400 && r.st < 500 && r.ms < 3000, 'status ' + r.st + ' en ' + r.ms + ' ms');
  r = await pedir('GET', '/api/pedidos?desde=2000-01-01&hasta=2099-12-31', undefined, tk);
  comprobar('Consultar pedidos de 100 años → no tumba el servidor', r.st !== 0 && r.st < 500, 'status ' + r.st + ' en ' + r.ms + ' ms');
  r = await pedir('GET', "/api/pedidos?desde=2026-01-01'%20OR%201=1--&hasta=2026-12-31", undefined, tk);
  comprobar('Inyección SQL en la fecha → 400', r.st === 400, 'status ' + r.st);

  // Fuerza bruta al login: 12 claves malas seguidas → a partir de la 11 tiene que cortar (429)
  const intentos = await enTandas(Array.from({ length: 12 }, () => () => pedir('POST', '/api/login', { nombre: 'adivinando', contraseña: 'mal' + Math.random() })), 12);
  const cortados = intentos.filter(x => x.st === 429).length;
  comprobar('Fuerza bruta al login → corta con 429', cortados > 0, cortados + ' de 12 cortados · ' + medir(intentos).codigos);
  // Muchos pedidos por la web pública: 8 seguidos → después del 5 corta (429)
  const web = await enTandas(Array.from({ length: 8 }, (_, i) => () => pedir('POST', '/api/pedidos-combos', cuerpoPedido('WEB' + i))), 8);
  const webCortados = web.filter(x => x.st === 429).length;
  comprobar('Muchos pedidos web desde la misma IP → corta con 429', webCortados >= 3, webCortados + ' de 8 cortados · ' + medir(web).codigos);
  // Ráfaga de 300 visitas a la tienda (pública) de a 50
  const tienda = await enTandas(Array.from({ length: 300 }, () => () => pedir('GET', '/api/v1/combos')), 50);
  m = medir(tienda);
  comprobar('300 visitas a la tienda de a 50 → sin errores (o cortadas con 429)', m.errores === 0, 'códigos ' + m.codigos + ' · mitad ' + m.p50 + ' ms · peor ' + m.peor + ' ms');

  // ══ 5. ¿SIGUE VIVO? ══
  console.log('\n── 5. DESPUÉS DE TODO ──');
  r = await pedir('GET', '/');
  comprobar('El servidor sigue vivo', r.st === 200, 'status ' + r.st);
  const finales = await enTandas(LECTURAS.map(ruta => () => pedir('GET', ruta, undefined, tk)), 1);
  m = medir(finales);
  comprobar('Una consulta de cada pantalla, sola, después del estrés', m.errores === 0 && m.peor < 5000, 'mitad ' + m.p50 + ' ms · peor ' + m.peor + ' ms');
  terminar();
})().catch((e) => { console.log('💥 ' + e.message); terminar(); });

function terminar() {
  console.log('\n══════ RESUMEN ══════');
  console.log('  ✅ Pasaron:  ' + pasaron);
  console.log('  ❌ Fallaron: ' + fallas.length);
  fallas.forEach(f => console.log('     · ' + f));
}
