// ============================================================================
// cocinero.js — Tareas de Cocina (pantallas/cocina/cocinero.html): "Para stock" y "Pedidos de clientes"
//
// Funciones:
//   describirDia          → de una fecha 'AAAA-MM-DD' saca "25/10", si es hoy / mañana / atrasada / más adelante
//                           y el nombre de su pestaña ("Hoy", "Mañana", "Martes")
//   cargarParaStock       → pide los pedidos a cocina sin hacer (GET /api/ordenes-produccion/pendientes) y dibuja "Para stock"
//                           (11/11: el cocinero ve solo lo de hoy y lo atrasado; el admin, todo. Igual en "Pedidos de clientes")
//   dibujarTabla          → dibuja una de las dos tablas: las pestañas de días, el filtro (día + buscador) y las páginas.
//                           24/10, Pedidos de clientes: una pestaña por DÍA DE COCINA ("Lunes 26", con HOY; los días
//                           pasados en rojo con "· quedó N"), abre sola en hoy y el pie "Mostrando N viandas para cocinar hoy".
//                           25/10: también escribe el número del botón de la vista (los platos de hoy + los atrasados)
//   crearFilaStock        → una fila de "Para stock" (un plato de un pedido a cocina) con "Detalles" y "✓ Hecho"
//   crearFilaCliente      → una fila de "Pedidos de clientes" (29/10: un PLATO personalizado de un pedido) con
//                           "Detalles" y "✓ Cocinado" (05/11: antes "✓ Listo para entregar"). 24/10: Código · Vianda · Cantidad · Personalización · Estado
//   cambiarVista          → muestra "Para stock" o "Pedidos de clientes"
//   construirResumen      → arma el panel "Resumen del turno": los platos del día elegido (lo que falta y lo hecho) y el avance
//   abrirResumen          → abre ese panel en un día (09/12: las flechas ‹ › lo vuelven a llamar con otro día). Pide lo hecho
//                           ese día: GET /api/ordenes-produccion/hechos-hoy?fecha= y GET /api/cocina/cocinados?fecha=
//   abrirPedidoCocina     → ventana "Detalles" de un pedido a cocina (GET /api/ordenes-produccion/:id, solo lee)
//   abrirDetallesPedido   → ventana "Detalles" de un pedido de cliente (con lo que ya tiene la pantalla).
//                           30/11: también quién lo pidió y el total de viandas del pedido
//   cerrarDetallesPedido, cerrarModalListo, cerrarVentanaCocina → cierran las ventanas
//   abrirEliminarProduccion / confirmarEliminarProduccion → (11/11) "Eliminar" una producción sin hacer (solo la
//                           administración): pregunta y DELETE /api/ordenes-produccion/detalles/:id
//   marcarListo / confirmarListo → "✓ Cocinado" de UN plato (03/12: antes marcaba todos): pregunta y PUT /api/pedidos/:id/listo-cocinero
//                           con { id_detalle }. Cuando es el último plato, el pedido pasa al Armado y, si quedaron insumos en
//                           negativo, lo avisa. (05/11: el pedido pasa al
//                           Armado; "Listo para entregar" lo pone el Armado)
//   quitarPedidoDeLaTabla → saca de la tabla y del resumen un pedido que ya quedó listo
//   mostrarAviso          → el aviso flotante de arriba a la derecha
//
// 28/10 (código de plato): el código ("F3") con pastillaCodigo (escape.js) en las dos tablas, en las dos ventanas
// "Detalles" y en el resumen. El buscador también encuentra por código.
// 29/10 (para leer rápido): las dos grillas quedan Código · Plato · Cantidad · Estado · Fecha de entrega · botones.
// El número de pedido y la fecha del pedido van solo en "Detalles". Los números se escriben "Pedido #057" / "Cocina #112"
// (numeroPedido, de escape.js).
// 24/10 (Pedidos de clientes): cada personalizado se cocina el DÍA DE PRODUCCIÓN, el anterior a la entrega (30/11: diaDeProduccion, de
// fechas.js). Las pestañas, el color, el orden y el Resumen van por ese día de cocina. La fila dice "Cocinar: mar 27/10"
// y "Entrega: 28/10", y "A cocinar: 1" / "De la heladera: 9" (este último, solo en la primera fila de cada pedido).
// 24/10 (más simple): en Pedidos de clientes la fila ya no dice el día ni las viandas de la heladera (están en "Detalles");
// la barra tiene una pestaña por día de cocina, cada día de la semana con su color.
// "✓ Hecho" lo hace marcarHecho (pedidosCocina.js, el mismo de Producción): no se toca.
// Necesita antes: roles.js, api.js, escape.js, fechas.js, paginacion.js y pedidosCocina.js.
// Todo lo que viene de la base pasa por escHtml (o se pone con textContent).
// ============================================================================

// ── Lo que la pantalla tiene en memoria ──────────────────────────────────────
// Se declara fuera de DOMContentLoaded para que las demás funciones también lo vean.
let _tareasActivas = [];          // los pedidos de clientes en preparación (con sus platos a cocinar)
let _platosParaStock = [];        // los platos de pedidos a cocina sin hacer
let _hechosHoy = [];              // lo que la cocina marcó "Hecho" el día del resumen (para el resumen)
let _cocinadosHoy = [];           // (09/12) los personalizados ya cocinados de los pedidos que se cocinan el día del resumen
let diaResumen = '';              // (09/12) el día que muestra el resumen, 'AAAA-MM-DD' ('' = todavía no se abrió: hoy)
const DIAS_RESUMEN_ATRAS = 7;     // (09/12) el resumen deja ir hasta 7 días para atrás...
const DIAS_RESUMEN_ADELANTE = 6;  // ...y el administrador hasta 6 para adelante (el cocinero, hasta hoy)

// El cocinero marca "Hecho" y "Listo". Administración (6, 5, 1) ve toda la cocina, solo para mirar.
const esCocinero = parseInt(localStorage.getItem('usuario_rol') || '0', 10) === FG_ROLES.ROL.COCINERO;

// Lo elegido en cada vista: el día (pestaña) y lo escrito en el buscador.
// 24/10: en clientes arranca vacío ('') = "todavía no se eligió": dibujarTabla abre solo en el día de hoy
const filtrosVista = {
  stock:    { dia: 'todos', texto: '' },
  clientes: { dia: '', texto: '' }
};

// Las páginas de cada tabla (lo que devuelve crearPaginacion): así una recarga no vuelve a la página 1
const paginacionVista = { stock: null, clientes: null };

// Dónde va cada cosa de cada vista y qué dice si no hay nada.
// idCantidad (25/10): el circulito del botón de la vista ("Para stock 2", "Pedidos de clientes 6"); lo escribe dibujarTabla
const VISTAS = {
  stock: {
    idDias: 'diasStock', idBuscar: 'buscarStock', idCuerpo: 'cuerpoParaStock',
    idPaginacion: 'paginacionStock', idResumen: 'resumenParaStock', idCantidad: 'cantidadParaStock',
    columnas: 6, nombreDatos: 'platos', vacio: 'No hay nada pendiente para stock.'
  },
  clientes: {
    idDias: 'diasClientes', idBuscar: 'buscarClientes', idCuerpo: 'tablaTareas',
    idPaginacion: 'paginacionClientes', idResumen: 'resumenClientes', idCantidad: 'contador-badge',
    columnas: 6, nombreDatos: 'platos', vacio: 'No hay pedidos en preparación en este momento.'
  }
};

const NOMBRES_DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const NOMBRES_DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];   // para "Cocinar: mar 27/10" (24/10)

// El nombre de la pestaña de hoy, mañana y lo atrasado (lo que viene después lleva el nombre del día)
const ETIQUETAS_DIA = { atrasado: 'Atrasados', hoy: 'Hoy', manana: 'Mañana' };

// Un pedido sin fecha de entrega (no debería pasar): va a su propia pestaña
const SIN_FECHA = { clave: 'sin-fecha', etiqueta: 'Sin fecha', tipo: 'despues', diaMes: '—', diaCorto: '' };

// El puntito de color de cada día de la semana en las pestañas de Pedidos de clientes (24/10). La clave es getDay()
// (1 = lunes … 5 = viernes); los colores están en cocinero.css. Sábado y domingo no se cocina: no tienen
const CLASE_PUNTO_DIA = { 1: 'punto-lunes', 2: 'punto-martes', 3: 'punto-miercoles', 4: 'punto-jueves', 5: 'punto-viernes' };


// ─────────────────────────────────────────────────────────────────────────────
// describirDia → todo lo que la pantalla muestra de una fecha
// ENTRADA: fechaISO, 'AAAA-MM-DD' (la fecha de entrega, la de cocina o la de un pedido)
// SALIDA:  { clave, etiqueta, tipo, diaMes, diaCorto, diaSemana, diaLargo }
//          clave: la pestaña ('atrasado', 'hoy', 'manana' o la misma fecha) · etiqueta: su nombre
//          tipo: 'atrasado' | 'hoy' | 'manana' | 'despues' (el color) · diaMes: "25/10" · diaCorto (24/10): "mar"
//          24/10, para las pestañas de Pedidos de clientes: diaSemana: 0 (domingo) a 6 (sábado) · diaLargo: "Jueves 29"
// Ej (hoy 28/10): '2026-10-29' → { clave: 'manana', etiqueta: 'Mañana', tipo: 'manana', diaMes: '29/10', diaCorto: 'jue',
//                                  diaSemana: 4, diaLargo: 'Jueves 29' }
//                 '2026-11-03' → { clave: '2026-11-03', etiqueta: 'Martes', tipo: 'despues', diaMes: '03/11', diaCorto: 'mar', … }
// ─────────────────────────────────────────────────────────────────────────────
function describirDia(fechaISO) {
  const fecha = parseFechaLocal(fechaISO);                        // la fecha, a medianoche (fechas.js)
  const hoy = parseFechaLocal(fechaLocalISO(new Date()));         // hoy, a medianoche
  const distancia = Math.round((fecha - hoy) / 86400000);         // cuántos días faltan (86.400.000 ms = 1 día; negativo = ya pasó)
  const diaMes = String(fecha.getDate()).padStart(2, '0') + '/' + String(fecha.getMonth() + 1).padStart(2, '0');  // "25/10"

  // Qué tipo de día es (el último que se cumple gana)
  let tipo = 'despues';                                           // más adelante
  if (distancia === 1) tipo = 'manana';
  if (distancia === 0) tipo = 'hoy';
  if (distancia < 0) tipo = 'atrasado';

  // El nombre de la pestaña: "Hoy", "Mañana", "Atrasados" o el día de la semana (a más de 6 días, "03/11")
  const nombreDia = distancia <= 6 ? NOMBRES_DIAS[fecha.getDay()] : diaMes;
  const etiqueta = ETIQUETAS_DIA[tipo] || nombreDia;
  const clave = tipo === 'despues' ? fechaISO : tipo;             // lo atrasado va todo junto en una pestaña
  const diaLargo = NOMBRES_DIAS[fecha.getDay()] + ' ' + fecha.getDate();   // ej: "Jueves 29" (24/10)
  return {
    clave: clave, etiqueta: etiqueta, tipo: tipo, diaMes: diaMes, diaCorto: NOMBRES_DIAS_CORTOS[fecha.getDay()],
    diaSemana: fecha.getDay(), diaLargo: diaLargo
  };
}


// ─────────────────────────────────────────────────────────────────────────────
// cargarParaStock → pide los platos de pedidos a cocina que no están hechos y dibuja "Para stock"
// ENTRADA: nada
// SALIDA:  nada. Llena _platosParaStock y la tabla (con su número, 25/10: dibujarTabla). Deja todo listo para que
//          marcarHecho (pedidosCocina.js) encuentre el plato tocado y vuelva a llamar a esta función.
// Ej: [{ id: 21, id_orden: 112, fecha_para: '2026-10-29', plato: 'Canelones', cantidad: 12, … }] → 1 fila "#112 Canelones … 12 viandas"
// ─────────────────────────────────────────────────────────────────────────────
async function cargarParaStock() {
  // 1. Se piden los pendientes
  let pendientes = null;
  try {
    const respuesta = await apiFetch('/api/ordenes-produccion/pendientes');
    if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);  // si el servidor dio error, va al catch
    pendientes = await respuesta.json();
  } catch (error) {                                               // si no se pudo...
    console.error('No se pudieron cargar los pendientes de cocina:', error);  // ...el detalle a la consola
    document.getElementById('cuerpoParaStock').innerHTML =
      '<tr><td colspan="6" class="loading-text texto-error">Error al cargar los pendientes de cocina</td></tr>';
    return;
  }

  // 1b. (11/11) El cocinero ve solo lo que es para HOY o ya está atrasado (fecha_para de hoy o anterior).
  //     El administrador y el dueño ven todos los pedidos a cocina, de cualquier día.
  //     "AAAA-MM-DD" se compara como texto. Ej (hoy 11/11): '2026-11-11' → sí · '2026-11-10' → sí (atrasado) · '2026-11-12' → no
  if (esCocinero) { // ¿es el cocinero? SÍ: rol 2 → solo hoy y lo atrasado · NO: admin o dueño → todos
    const hoy = fechaLocalISO(new Date());
    pendientes = pendientes.filter(plato => plato.fecha_para <= hoy);
  }

  // 2. A cada plato se le agrega su día y el texto donde busca el buscador; y se guardan por número
  const porId = {};                                               // { id del renglón: plato } (para "Hecho")
  pendientes.forEach(plato => {
    plato.dia = describirDia(plato.fecha_para);                   // "29/10", mañana…
    // Lo que encuentra el buscador: el número (aunque ya no se vea en la grilla), el código y el plato.
    // Ej: "#112 cocina #112 f3 canelones"
    plato.busqueda = ('#' + plato.id_orden + ' ' + numeroPedido(plato.id_orden, 'cocina') + ' ' + (plato.codigo_plato || '') + ' ' + (plato.plato || '')).toLowerCase();
    porId[plato.id] = plato;
  });

  // 3. Lo que necesita marcarHecho (pedidosCocina.js): si hay botón, qué recargar y los platos por número
  listasPendientes.listaParaStock = { conBotonHecho: esCocinero, recargar: cargarParaStock, porId: porId };

  // 4. Se guardan y se dibuja (también el resumen, por si está abierto). El número de "Para stock" lo escribe
  //    dibujarTabla (25/10: solo lo de hoy y lo atrasado)
  _platosParaStock = pendientes;
  dibujarTabla('stock');
  construirResumen(_tareasActivas);
}


// ─────────────────────────────────────────────────────────────────────────────
// dibujarTabla → dibuja una de las dos tablas con lo elegido en su barra
// ENTRADA: vista, 'stock' o 'clientes'
// SALIDA:  nada. Arma las pestañas (Todos · ● Hoy · ● Mañana · ● Martes…, una por cada día que aparece),
//          filtra por día y por lo escrito, y dibuja la página que corresponde con "Mostrando X de Y".
//          24/10, Pedidos de clientes: una pestaña por día de cocina con algo por hacer, en orden de fecha:
//          ● Viernes 23 · quedó 1 (un día que ya pasó: en rojo) · ● Lunes 26 HOY · ● Martes 27 · … · Todos (al final).
//          La primera vez (y cuando el día elegido se termina) abre sola en HOY; si hoy no hay nada, en el día atrasado;
//          si tampoco, en "Todos" con el cartelito gris "Hoy no hay nada para cocinar". El pie dice
//          "Mostrando 11 viandas para cocinar hoy" (las viandas de las filas que se ven, de todas las páginas).
// Ej: dibujarTabla('stock') con la pestaña "Hoy" elegida → solo los platos para hoy
// ─────────────────────────────────────────────────────────────────────────────
function dibujarTabla(vista) {
  const config = VISTAS[vista];
  const filtro = filtrosVista[vista];
  const esClientes = vista === 'clientes';

  // Pedidos de clientes (29/10): una fila por PLATO personalizado; las del mismo pedido quedan juntas (los pedidos ya
  // vienen ordenados por día de cocina). Cada fila sabe su pedido, su día de cocina, sus viandas y si la que sigue
  // es del mismo pedido (para la línea).
  // flatMap: [{ id: 57, pedido_detalles: [A, B] }] → [{ pedido: 57, det: A, sigueElMismo: true }, { pedido: 57, det: B, sigueElMismo: false }]
  const filasClientes = _tareasActivas.flatMap(pedido =>
    pedido.pedido_detalles.map((det, posicion) => ({
      pedido: pedido,                                             // el pedido de este plato
      det: det,                                                   // el plato
      dia: pedido.pestana,                                        // la pestaña de su DÍA DE COCINA (24/10: "Lunes 26")
      cantidad: Number(det.cantidad) || 0,                        // sus viandas (24/10: para "quedó N" y el pie)
      sigueElMismo: posicion < pedido.pedido_detalles.length - 1, // ¿la fila de abajo es del mismo pedido?
      busqueda: ('#' + pedido.id + ' ' + numeroPedido(pedido.id, 'cliente') + ' ' + (det?.productos?.codigo_plato || '') + ' '
        + (det?.productos?.nombre || '') + ' ' + (det.observaciones_plato || '')).toLowerCase()  // ej: "#57 pedido #057 f4 merluza sin sal"
    }))
  );

  const datos = vista === 'stock' ? _platosParaStock : filasClientes;   // los platos de cocina o los platos de clientes
  const crearFila = vista === 'stock' ? crearFilaStock : crearFilaCliente;

  // 1. Los días que aparecen, en orden (los datos ya vienen ordenados por fecha), y cuántas viandas tiene cada uno
  const dias = [];                                                // las pestañas, sin repetir
  const yaEsta = {};                                              // { clave: true } de las que ya están
  const viandasDelDia = {};                                       // { clave: viandas } (24/10: para "· quedó 1")
  datos.forEach(item => {
    viandasDelDia[item.dia.clave] = (viandasDelDia[item.dia.clave] || 0) + (Number(item.cantidad) || 0);
    if (yaEsta[item.dia.clave]) return;                           // ya tiene su pestaña (return = saltear y seguir)
    yaEsta[item.dia.clave] = true;
    dias.push(item.dia);
  });

  // 1b. (25/10) El circulito del botón de la vista: cuántas filas (platos) hay para HOY o ATRASADAS, lo que hay que
  //     hacer ya; los días que vienen no cuentan. Se escribe acá porque esta función se llama cada vez que algo cambia
  //     (al cargar, al marcar "✓ Hecho" o "✓ Listo", y cada 60 segundos en "Para stock").
  //     filter = las filas que cumplen. Ej (lunes 26): 1 del viernes + 5 de hoy + 2 de martes y jueves → 6
  const paraHacerYa = datos.filter(item => {
    const esDeHoyOAtrasado = item.dia.tipo === 'hoy' || item.dia.tipo === 'atrasado';
    return esDeHoyOAtrasado;
  });
  document.getElementById(config.idCantidad).textContent = paraHacerYa.length;

  // 2. El día elegido. Si todavía no se eligió ('') o ya no tiene nada (se terminó): en "Para stock", "Todos";
  //    en clientes (24/10), hoy; si hoy no hay nada, el primer día atrasado; si tampoco, "Todos".
  //    find = la primera pestaña que cumple, o undefined
  const pestanaHoy = dias.find(dia => dia.tipo === 'hoy');
  const pestanaAtrasada = dias.find(dia => dia.tipo === 'atrasado');
  let diaParaAbrir = 'todos';
  if (pestanaAtrasada) diaParaAbrir = pestanaAtrasada.clave;
  if (pestanaHoy) diaParaAbrir = pestanaHoy.clave;               // hoy gana
  const diaSinNada = filtro.dia !== 'todos' && !yaEsta[filtro.dia];  // no se eligió o el elegido ya no tiene nada
  if (diaSinNada) filtro.dia = esClientes ? diaParaAbrir : 'todos';

  // 3. Las pestañas: un día con su puntito de color, y "Todos" (en stock, al principio; en clientes, al final)
  const claseTodos = filtro.dia === 'todos' ? ' activo' : '';
  const claseDiaTodos = esClientes ? ' pestana-dia' : '';          // en clientes, "Todos" del mismo tamaño que los días (sin puntito)
  const pestanaTodos = '<button type="button" class="pestana-estado' + claseDiaTodos + claseTodos + '" data-dia="todos">Todos</button>';
  let htmlDias = esClientes ? '' : pestanaTodos;
  dias.forEach(dia => {
    const claseElegida = filtro.dia === dia.clave ? ' activo' : '';
    if (!esClientes) {                                            // "Para stock": como siempre (return = seguir con el siguiente)
      htmlDias += `
      <button type="button" class="pestana-estado${claseElegida}" data-dia="${escHtml(dia.clave)}">
        <span class="punto-pestana punto-${dia.tipo}"></span>${escHtml(dia.etiqueta)}
      </button>`;
      return;
    }
    // Pedidos de clientes (24/10): "● Lunes 26 HOY" o, si ya pasó, en rojo "● Viernes 23 · quedó 1"
    const esAtrasado = dia.tipo === 'atrasado';
    const claseAtrasado = esAtrasado ? ' pestana-atrasada' : '';
    const etiquetaHoy = dia.tipo === 'hoy' ? '<span class="etiqueta-hoy">HOY</span>' : '';
    const quedo = esAtrasado ? ' · quedó ' + viandasDelDia[dia.clave] : '';
    htmlDias += `
      <button type="button" class="pestana-estado pestana-dia${claseAtrasado}${claseElegida}" data-dia="${escHtml(dia.clave)}">
        <span class="punto-pestana ${dia.clasePunto}"></span>${escHtml(dia.etiqueta)}${quedo}${etiquetaHoy}
      </button>`;
  });
  if (esClientes) htmlDias += pestanaTodos;
  document.getElementById(config.idDias).innerHTML = htmlDias;

  // 4. Lo que se ve: el día elegido y lo escrito en el buscador (en minúscula: "Canel" encuentra "canelones")
  const texto = filtro.texto.trim().toLowerCase();
  const visibles = datos.filter(item => {
    const pasaDia = filtro.dia === 'todos' || item.dia.clave === filtro.dia;
    const pasaTexto = texto === '' || item.busqueda.includes(texto);
    return pasaDia && pasaTexto;
  });

  // 5. Las páginas (paginacion.js): la misma página en la que estaba (si ya no existe, la última).
  //    En clientes (24/10) el pie lo escribe el paso 6, no paginacion.js
  const mensajeVacio = datos.length > 0 ? 'No hay nada con ese filtro.' : config.vacio;
  const paginaAnterior = paginacionVista[vista] ? paginacionVista[vista].paginaActual() : 1;
  const contenedorResumen = esClientes ? null : document.getElementById(config.idResumen);
  paginacionVista[vista] = crearPaginacion({
    datos: visibles,
    porPagina: 15,
    contenedorTabla: document.getElementById(config.idCuerpo),
    contenedorPaginacion: document.getElementById(config.idPaginacion),
    funcionRenderFila: crearFila,
    filaVacia: '<tr class="empty-row"><td colspan="' + config.columnas + '" class="loading-text">' + mensajeVacio + '</td></tr>',
    paginaInicial: paginaAnterior,
    contenedorResumen: contenedorResumen,
    nombreDatos: config.nombreDatos
  });
  if (!esClientes) return;                                        // "Para stock" ya está

  // 6. Pedidos de clientes (24/10): el cartelito gris y el pie.
  //    a. "Hoy no hay nada para cocinar": hay pedidos, pero ninguno para hoy ni atrasado
  const sinNadaHoy = datos.length > 0 && !pestanaHoy && !pestanaAtrasada;
  document.getElementById('avisoSinHoy').hidden = !sinNadaHoy;

  //    b. "Mostrando 11 viandas para cocinar hoy": las viandas de lo que se ve y de qué día
  let viandasVisibles = 0;
  visibles.forEach(item => { viandasVisibles = viandasVisibles + item.cantidad; });
  const diaElegido = dias.find(dia => dia.clave === filtro.dia);  // la pestaña elegida (undefined en "Todos")
  const tipoElegido = diaElegido ? diaElegido.tipo : 'todos';
  const nombreElegido = diaElegido ? diaElegido.etiqueta.toLowerCase() : '';   // ej: "martes 27"
  const PARA_CUANDO = {                                           // lo que dice el final del pie, según el día elegido
    todos:    'para cocinar en total',
    hoy:      'para cocinar hoy',
    atrasado: 'sin hacer del ' + nombreElegido,
    manana:   'para cocinar el ' + nombreElegido,
    despues:  'para cocinar el ' + nombreElegido
  };
  const palabraViandas = viandasVisibles === 1 ? 'vianda' : 'viandas';
  const textoPie = 'Mostrando <strong>' + viandasVisibles + '</strong> ' + palabraViandas + ' ' + escHtml(PARA_CUANDO[tipoElegido]);
  document.getElementById(config.idResumen).innerHTML = datos.length > 0 ? textoPie : '';   // sin pedidos, el pie vacío
}


// ─────────────────────────────────────────────────────────────────────────────
// crearFilaStock → la fila de un plato de un pedido a cocina
// ENTRADA: plato, uno de /pendientes (con su .dia, ver cargarParaStock)
// SALIDA:  el <tr>: Código · plato (plan) · "12 viandas" · Por hacer · fecha de entrega · botones
//          (27/10: si le faltan insumos, debajo del plato "⚠ faltan 700 g de Carne" en rojo)
// Ej: { codigo_plato: 'F7', plato: 'Canelones', plan: 'Keto', cantidad: 12 } → "F7 | Canelones (Keto) | 12 viandas | Por hacer | 25/10"
// 29/10: el número del pedido a cocina y la fecha del pedido ya no van acá: están en "Detalles".
// "✓ Hecho" solo para el cocinero: lo escucha marcarHecho (pedidosCocina.js) por su clase btn-hecho y su data-id.
// ─────────────────────────────────────────────────────────────────────────────
function crearFilaStock(plato) {
  // Lo que va en la fila, calculado antes (nada de "? :" adentro del HTML)
  const idOrden = Number(plato.id_orden);
  const cantidad = Number(plato.cantidad);
  const palabraViandas = cantidad === 1 ? 'vianda' : 'viandas';
  const plan = plato.plan ? ' <span class="plan-plato">(' + escHtml(plato.plan) + ')</span>' : '';
  const botonHecho = esCocinero
    ? '<button type="button" class="btn-hecho boton-hecho" data-id="' + Number(plato.id) + '">✓ Hecho</button>'
    : '';
  // (11/11) "Eliminar" (por si se pidió mal): solo la administración. El cocinero no lo ve (y el servidor tampoco lo deja)
  let botonEliminar = '';
  if (!esCocinero) { // ¿es la administración? SÍ: admin o dueño → ve "Eliminar" · NO: el cocinero → no
    botonEliminar = '<button type="button" class="boton-eliminar-produccion" onclick="abrirEliminarProduccion(' + Number(plato.id) + ')">Eliminar</button>';
  }
  // (27/10) Si le faltan insumos para cocinarlo: "⚠ faltan 700 g de Carne" en rojo, debajo del plato (marcaFaltantes,
  // de pedidosCocina.js). Es solo un aviso: "✓ Hecho" pregunta "¿Las cocinaste igual?" antes de marcar
  const faltan = marcaFaltantes(plato.faltantes);

  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td class="col-codigo">${pastillaCodigo(plato.codigo_plato, '')}</td>
    <td class="celda-plato"><span class="nombre-plato">${escHtml(plato.plato)}</span>${plan}${faltan}</td>
    <td><span class="pastilla-cantidad"><b>${cantidad}</b> ${palabraViandas}</span></td>
    <td class="col-estado"><span class="etiqueta-estado estado-por-hacer">Por hacer</span></td>
    <td><span class="pastilla-fecha fecha-${plato.dia.tipo}">${escHtml(plato.dia.diaMes)}</span></td>
    <td class="celda-botones">
      <div class="botones-fila">
        <button type="button" class="boton-detalles-cocina" onclick="abrirPedidoCocina(${idOrden})">Detalles</button>${botonHecho}${botonEliminar}
      </div>
    </td>`;
  return tr;
}


// ─────────────────────────────────────────────────────────────────────────────
// crearFilaCliente → la fila de UN plato personalizado de un pedido de cliente (29/10: antes, una fila por pedido)
// ENTRADA: fila, una de las que arma dibujarTabla: { pedido, det, sigueElMismo }
// SALIDA:  el <tr>: Código · Vianda a cocinar · Cantidad · Personalización · Estado · botones
//          24/10 (más simple): el código en negrita, sin pastilla; "3 viandas" (el número en negrita); la etiqueta roja
//          ("SIN SAL") en su columna. Sin el día de cocina, la entrega ni las viandas de la heladera: están en "Detalles"
// Ej: plato F4 "Merluza con calabaza" sin lácteos, 1 vianda → "F4 | Merluza con calabaza | 1 vianda | SIN LÁCTEOS | Por hacer"
// El número de pedido va en "Detalles".
// Cada fila lleva data-pedido-id: así confirmarListo y quitarPedidoDeLaTabla encuentran TODAS las del pedido, igual que antes.
// ─────────────────────────────────────────────────────────────────────────────
function crearFilaCliente(fila) {
  const pedido = fila.pedido;
  const det = fila.det;
  const idPedido = Number(pedido.id);

  // Lo que va en la fila, calculado antes. El código, el plato y el texto personalizado vienen de la base: escHtml
  const codigo = det?.productos?.codigo_plato || '—';              // ?. = "si vino el producto, su código" (ej: "F4")
  const nombre = det?.productos?.nombre || '—';                    // ?. = "si vino el producto, su nombre"
  const cantidad = Number(det.cantidad);
  const palabraViandas = cantidad === 1 ? 'vianda' : 'viandas';
  const textoPersonalizado = det.observaciones_plato || 'personalizado';   // ej: "sin sal" (sin texto: "personalizado")
  const etiqueta = det.personalizado
    ? '<span class="etiqueta-personalizado">' + escHtml(textoPersonalizado) + '</span>'
    : '<span class="dato-vacio">—</span>';

  // "✓ Cocinado" (03/12: marca SOLO este plato; antes marcaba todos los del cocinero en el pedido). La administración solo mira.
  const idDetalle = Number(det.id);
  const accion = esCocinero
    ? '<button type="button" class="btn-listo boton-listo" onclick="marcarListo(' + idPedido + ', ' + idDetalle + ', this)">✓ Cocinado</button>'
    : '<span class="solo-lectura">Solo lectura</span>';

  const tr = document.createElement('tr');
  tr.dataset.pedidoId = pedido.id;
  if (fila.sigueElMismo) tr.classList.add('sigue-mismo-pedido');  // la línea de abajo, más suave: el plato de abajo es del mismo pedido
  tr.innerHTML = `
    <td class="col-codigo"><b class="codigo-texto">${escHtml(codigo)}</b></td>
    <td class="celda-vianda"><span class="nombre-plato dos-renglones">${escHtml(nombre)}</span></td>
    <td class="celda-cantidad"><b>${cantidad}</b> <span class="palabra-viandas">${palabraViandas}</span></td>
    <td class="celda-personalizacion">${etiqueta}</td>
    <td class="col-estado"><span class="etiqueta-estado estado-por-hacer">Por hacer</span></td>
    <td class="celda-botones">
      <div class="botones-fila">
        <button type="button" class="boton-detalles-cocina btn-detalles" onclick="abrirDetallesPedido(${idPedido})">Detalles</button>${accion}
      </div>
    </td>`;
  return tr;
}


// ─────────────────────────────────────────────────────────────────────────────
// cambiarVista → muestra una de las dos vistas y marca su botón
// ENTRADA: vista, 'stock' o 'clientes'
// SALIDA:  nada (se ve una sección y se esconde la otra; el botón elegido queda blanco con letra verde)
// Ej: cambiarVista('clientes') → se ve "Pedidos de clientes"
// ─────────────────────────────────────────────────────────────────────────────
function cambiarVista(vista) {
  const esStock = vista === 'stock';
  document.getElementById('vistaStock').hidden = !esStock;
  document.getElementById('vistaClientes').hidden = esStock;

  const botonStock = document.getElementById('botonVistaStock');
  const botonClientes = document.getElementById('botonVistaClientes');
  botonStock.classList.toggle('vista-elegida', esStock);         // toggle con true pone la clase; con false la saca
  botonClientes.classList.toggle('vista-elegida', !esStock);
  botonStock.setAttribute('aria-pressed', String(esStock));       // para los lectores de pantalla
  botonClientes.setAttribute('aria-pressed', String(!esStock));
}


// ─────────────────────────────────────────────────────────────────────────────
// construirResumen → arma el panel "Resumen del turno"
// ENTRADA: tareas, los pedidos de clientes (_tareasActivas). Usa también _platosParaStock, _hechosHoy, _cocinadosHoy
//          y diaResumen (09/12: el día que se mira; antes, siempre hoy).
// SALIDA:  nada. Escribe "Avance: 2 de 8 hechos", la barra y la lista "Platos a cocinar hoy":
//          primero lo de stock (lo hecho hoy, tachado y con ✓) y después los personalizados de clientes.
//          "Hoy": en stock, lo que es para hoy; en clientes (24/10), los que se COCINAN hoy (el día hábil anterior a la entrega).
//          (30/11) Agrupado por pedido: el título de cada pedido con su total y abajo sus platos.
// Ej: "Cocina #112 · para stock  22" → "☐ Canelones de verdura  12" · "☑ ~~Albóndigas~~  10"
//     "Pedido #055 · cliente  2"     → "☐ Pollo con arroz · SIN SAL  2"
// ─────────────────────────────────────────────────────────────────────────────
function construirResumen(tareas) {
  const panelBody = document.getElementById('panel-body');
  if (!panelBody) return;
  // El día que se mira (09/12): el de las flechas o, si el panel no se abrió nunca, hoy. 'AAAA-MM-DD'
  let diaElegido = fechaLocalISO(new Date());
  // ¿ya se eligió un día? SÍ: se abrió el panel ('2026-12-08') · NO: la pantalla recién carga ('')
  if (diaResumen) {
    diaElegido = diaResumen;
  }

  // 1. Lo de stock: lo pendiente para ese día y lo que ya se hizo ese día
  const renglones = [];                                           // { nombre, obs, origen, cantidad, hecho }
  _platosParaStock.forEach(plato => {
    if (plato.fecha_para !== diaElegido) return;                  // no es para ese día (return = saltear y seguir)
    renglones.push({ codigo: plato.codigo_plato, nombre: plato.plato, obs: '', origen: 'para stock', pedido: numeroPedido(plato.id_orden, 'cocina'), cantidad: plato.cantidad, hecho: false });
  });
  _hechosHoy.forEach(plato => {
    renglones.push({ codigo: plato.codigo_plato, nombre: plato.plato, obs: '', origen: 'para stock', pedido: numeroPedido(plato.id_orden, 'cocina'), cantidad: plato.cantidad, hecho: true });
  });
  // (28/10: cada renglón lleva también su código, para la pastillita: { codigo: 'F3', … })
  // (09/12) Los personalizados de clientes que ya se cocinaron, tachados como lo hecho de stock
  _cocinadosHoy.forEach(plato => {
    renglones.push({ codigo: plato.codigo_plato, nombre: plato.plato || '—', obs: plato.observaciones_plato || '', origen: 'cliente', pedido: numeroPedido(plato.id_pedido, 'cliente'), cantidad: plato.cantidad, hecho: true });
  });

  // 2. Los personalizados que se cocinan hoy (24/10: por día de cocina; antes, por fecha de entrega).
  //    flatMap: de cada pedido saca sus platos y los junta en una sola lista (así no hay un forEach adentro de otro).
  //    Ej: [{ id: 53, platos: [A, B] }, { id: 54, platos: [C] }] → [A (del 53), B (del 53), C (del 54)]
  const platosClientes = tareas.flatMap(pedido =>
    pedido.pedido_detalles.map(det => ({ det: det, idPedido: pedido.id, diaCocina: pedido.dia_cocina }))
  );
  platosClientes.forEach(item => {
    if (item.diaCocina !== diaElegido) return;                    // no se cocina ese día (return = saltear y seguir)
    renglones.push({
      codigo: item.det?.productos?.codigo_plato,
      nombre: item.det?.productos?.nombre || '—',
      obs: item.det.observaciones_plato || '',
      origen: 'cliente',
      pedido: numeroPedido(item.idPedido, 'cliente'),             // ej: "Pedido #055" (29/10)
      cantidad: item.det.cantidad,
      hecho: false
    });
  });

  // 3. El avance: cuántos renglones están hechos de todos (filter = los que cumplen)
  const hechos = renglones.filter(renglon => renglon.hecho).length;
  const porcentaje = renglones.length > 0 ? Math.round((hechos / renglones.length) * 100) : 0;
  document.getElementById('textoAvanceResumen').innerHTML = '<b>' + hechos + '</b> de ' + renglones.length + ' hechos';
  document.getElementById('barraAvanceResumen').style.width = porcentaje + '%';   // la barra verde (el ancho cambia con el avance)

  if (renglones.length === 0) {
    panelBody.innerHTML = '<p class="panel-vacio">No hay platos para este día.</p>';
    return;
  }

  // 4. (30/11) Agrupados por pedido: primero por número de pedido y, adentro, por nombre de plato.
  //    sort compara de a dos: negativo = a va antes. Ej: "Cocina #112" vs "Pedido #055" → "C" va antes que "P"
  //    → los pedidos a cocina van arriba; dos platos del mismo pedido: "Canelones" antes que "Pollo"
  renglones.sort((a, b) => {
    if (a.pedido !== b.pedido) {                                  // ¿son de pedidos distintos? SÍ: #112 y #055 · NO: los dos del #055
      return a.pedido.localeCompare(b.pedido, 'es');
    }
    return (a.nombre || '').localeCompare(b.nombre || '', 'es');
  });

  // 5. Cada pedido con sus platos, en una sola pasada: { 'Pedido #055': { pedido, origen, total, html } }.
  //    El primer plato de un pedido crea su grupo; los demás se suman a ese mismo grupo.
  const grupos = {};
  const ordenGrupos = [];                                         // los pedidos en el orden en que aparecen
  renglones.forEach(renglon => {
    const esPrimeroDelPedido = grupos[renglon.pedido] === undefined;
    // ¿es el primer plato de este pedido? SÍ: el pollo del #055 · NO: los canelones del #055 (el grupo ya existe)
    if (esPrimeroDelPedido) {
      grupos[renglon.pedido] = { pedido: renglon.pedido, origen: renglon.origen, total: 0, html: '' };
      ordenGrupos.push(renglon.pedido);
    }
    const grupo = grupos[renglon.pedido];
    grupo.total = grupo.total + Number(renglon.cantidad);

    // El renglón: la casilla (con ✓ si está hecho), el plato (con su personalizado) y cuántas
    const claseHecho = renglon.hecho ? ' renglon-hecho' : '';
    const casilla = renglon.hecho
      ? '<span class="casilla-resumen casilla-marcada"><svg aria-hidden="true"><use href="#icono-check"></use></svg></span>'
      : '<span class="casilla-resumen"></span>';
    const obs = renglon.obs ? ' · <span class="obs-resumen">' + escHtml(renglon.obs) + '</span>' : '';
    grupo.html += `
      <div class="renglon-resumen${claseHecho}">
        ${casilla}
        <div class="textos-renglon">
          <div class="nombre-renglon">${pastillaCodigo(renglon.codigo, renglon.nombre)}${escHtml(renglon.nombre)}${obs}</div>
        </div>
        <b class="cantidad-renglon">${Number(renglon.cantidad)}</b>
      </div>`;
  });

  // 6. Se dibuja: el título de cada pedido ("Pedido #055 · cliente   6") y abajo sus platos
  let html = '';
  ordenGrupos.forEach(clave => {
    const grupo = grupos[clave];
    html += `
      <section class="grupo-resumen">
        <div class="titulo-grupo-resumen">
          <span>${escHtml(grupo.pedido)} <span class="origen-grupo-resumen">· ${escHtml(grupo.origen)}</span></span>
          <b>${grupo.total}</b>
        </div>
        ${grupo.html}
      </section>`;
  });
  panelBody.innerHTML = html;
}


// ─────────────────────────────────────────────────────────────────────────────
// abrirResumen → abre el panel "Resumen del turno" en un día (el botón de arriba a la derecha y las flechas ‹ ›)
// ENTRADA: dia, 'AAAA-MM-DD' (las flechas lo mandan en su data-dia). Sin nada (el botón de arriba): hoy.
// SALIDA:  nada. Abre el panel, escribe "Hoy, miércoles 09/12" (u otro día: "Martes 08/12"), deja las flechas
//          apuntando al día de antes y al de después, pide lo hecho ESE día (stock y clientes) y arma la lista.
//          Si lo hecho no se pudo pedir, la lista sale igual (sin los tachados).
// Ej: abrirResumen() → hoy · la flecha ‹ → abrirResumen('2026-12-08') → "Martes 08/12"
// Hasta dónde se puede ir: 7 días para atrás; para adelante, el cocinero hasta hoy y el administrador hasta 6 días.
// ─────────────────────────────────────────────────────────────────────────────
async function abrirResumen(dia) {
  // 1. El día que se mira: el que llega o, sin nada, hoy
  const hoy = fechaLocalISO(new Date());                          // hoy, 'AAAA-MM-DD'
  let diaElegido = hoy;
  // ¿vino un día? SÍ: tocaron ‹ o › ('2026-12-08') · NO: tocaron "Resumen del turno" (undefined)
  if (dia) {
    diaElegido = dia;
  }
  diaResumen = diaElegido;                                        // construirResumen dibuja este día

  // 2. El título: "Hoy, miércoles 09/12" o "Martes 08/12"
  const fecha = parseFechaLocal(diaElegido);                      // el día como fecha (a medianoche)
  const nombreDia = NOMBRES_DIAS[fecha.getDay()];                 // "Miércoles"
  const diaMes = describirDia(diaElegido).diaMes;                 // "09/12"
  let titulo = nombreDia + ' ' + diaMes;                          // "Martes 08/12"
  // ¿es hoy? SÍ: '2026-12-09' · NO: '2026-12-08'
  if (diaElegido === hoy) {
    titulo = 'Hoy, ' + nombreDia.toLowerCase() + ' ' + diaMes;    // "Hoy, miércoles 09/12"
  }
  document.getElementById('fechaResumen').textContent = titulo;

  // 3. Las flechas: a qué día lleva cada una y si se puede tocar.
  //    "AAAA-MM-DD" se compara como texto. Ej (hoy 09/12, cocinero): ‹ lleva al 08/12 (sí) · › lleva al 10/12 (no: es mañana)
  const anterior = fechaLocalISO(new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() - 1));
  const siguiente = fechaLocalISO(new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() + 1));
  const fechaHoy = parseFechaLocal(hoy);
  const limiteAtras = fechaLocalISO(new Date(fechaHoy.getFullYear(), fechaHoy.getMonth(), fechaHoy.getDate() - DIAS_RESUMEN_ATRAS));
  let limiteAdelante = hoy;                                       // el cocinero: hasta hoy
  // ¿es el administrador o el dueño? SÍ: rol 6, 5 o 1 · NO: el cocinero
  if (!esCocinero) {
    limiteAdelante = fechaLocalISO(new Date(fechaHoy.getFullYear(), fechaHoy.getMonth(), fechaHoy.getDate() + DIAS_RESUMEN_ADELANTE));
  }
  const botonAnterior = document.getElementById('botonDiaAnterior');
  const botonSiguiente = document.getElementById('botonDiaSiguiente');
  botonAnterior.dataset.dia = anterior;
  botonAnterior.disabled = anterior < limiteAtras;                // más atrás de 7 días: apagada
  botonSiguiente.dataset.dia = siguiente;
  botonSiguiente.disabled = siguiente > limiteAdelante;           // más adelante del límite: apagada

  document.getElementById('panel-body').innerHTML = '<p class="panel-vacio">Cargando...</p>';
  document.getElementById('fondoResumen').style.display = 'block';   // se abre (si ya estaba abierto, sigue igual)

  // 4. Lo hecho ese día en "Para stock"
  try {
    const respuesta = await apiFetch('/api/ordenes-produccion/hechos-hoy?fecha=' + diaElegido);
    if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);  // si el servidor dio error, va al catch
    _hechosHoy = await respuesta.json();
  } catch (error) {
    console.error('No se pudo cargar lo hecho:', error);          // el detalle a la consola
    _hechosHoy = [];                                              // la lista sale sin los hechos
  }

  // 5. (09/12) Los personalizados ya cocinados de los pedidos que se cocinan ese día
  try {
    const respuesta = await apiFetch('/api/cocina/cocinados?fecha=' + diaElegido);
    if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);  // si el servidor dio error, va al catch
    _cocinadosHoy = await respuesta.json();
  } catch (error) {
    console.error('No se pudieron cargar los cocinados:', error); // el detalle a la consola
    _cocinadosHoy = [];                                           // la lista sale sin los cocinados
  }

  // 6. Se dibuja ese día
  construirResumen(_tareasActivas);
}


// ─────────────────────────────────────────────────────────────────────────────
// abrirPedidoCocina → la ventana "Detalles" de un pedido a cocina (desde "Para stock")
// ENTRADA: idOrden, el número del pedido a cocina
// SALIDA:  nada. Abre la ventana y la llena con lo que manda GET /api/ordenes-produccion/:id (solo lee):
//          fecha de pedido · fecha de entrega · pidió · total, la tabla de sus platos (lo hecho, tachado) y el avance.
// Ej: abrirPedidoCocina(112) → "Pedido a cocina #112" · 24/10 · 25/10 · Mauri · 22 viandas · "1 de 2 platos hechos"
// ─────────────────────────────────────────────────────────────────────────────
async function abrirPedidoCocina(idOrden) {
  const numero = Number(idOrden);
  const cuerpo = document.getElementById('cuerpoPedidoCocina');
  document.getElementById('tituloPedidoCocina').textContent = numeroPedido(numero, 'cocina');   // ej: "Cocina #112" (29/10)
  cuerpo.innerHTML = '<p class="panel-vacio">Cargando...</p>';
  document.getElementById('modalPedidoCocina').style.display = 'block';   // se abre

  // 1. Se pide el pedido con todos sus platos
  let pedido = null;
  try {
    const respuesta = await apiFetch('/api/ordenes-produccion/' + numero);
    if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);  // si el servidor dio error, va al catch
    pedido = await respuesta.json();
  } catch (error) {
    console.error('No se pudo cargar el pedido a cocina:', error);   // el detalle a la consola
    cuerpo.innerHTML = '<p class="panel-vacio texto-error">No se pudo cargar el pedido a cocina.</p>';
    return;
  }

  // 2. Los datos de arriba, calculados antes
  const fechaPedido = pedido.fecha_pedido ? describirDia(fechaLocalISO(fechaDeTimestamp(pedido.fecha_pedido))).diaMes : '—';
  const fechaEntrega = describirDia(pedido.fecha_para).diaMes;
  const pidio = pedido.pidio || '—';

  // 3. Una fila por plato: lo hecho va tachado y con "Hecho" en verde
  let totalViandas = 0;
  let hechos = 0;
  let filas = '';
  pedido.platos.forEach(plato => {
    totalViandas = totalViandas + Number(plato.cantidad);
    if (plato.hecho) hechos = hechos + 1;
    const claseHecho = plato.hecho ? ' class="plato-hecho"' : '';
    const claseEstado = plato.hecho ? 'estado-hecho' : 'estado-por-hacer';
    const textoEstado = plato.hecho ? 'Hecho' : 'Por hacer';
    const palabraViandas = Number(plato.cantidad) === 1 ? 'vianda' : 'viandas';
    filas += `
      <tr>
        <td${claseHecho}>${pastillaCodigo(plato.codigo_plato, plato.plato)}${escHtml(plato.plato)}</td>
        <td class="cantidad-detalles"><b>${Number(plato.cantidad)}</b> <span>${palabraViandas}</span></td>
        <td class="estado-detalles"><span class="etiqueta-estado ${claseEstado}">${textoEstado}</span></td>
      </tr>`;
  });
  const palabraPlatos = pedido.platos.length === 1 ? 'plato hecho' : 'platos hechos';

  // 4. Todo junto: los 4 datos, la tabla y el avance
  cuerpo.innerHTML = `
    <div class="datos-detalles">
      <div class="dato-detalles"><span class="nombre-dato">Fecha de pedido</span><span class="valor-dato">${escHtml(fechaPedido)}</span></div>
      <div class="dato-detalles"><span class="nombre-dato">Fecha de entrega</span><span class="valor-dato">${escHtml(fechaEntrega)}</span></div>
      <div class="dato-detalles"><span class="nombre-dato">Pidió</span><span class="valor-dato">${escHtml(pidio)}</span></div>
      <div class="dato-detalles"><span class="nombre-dato">Total</span><span class="valor-dato">${conPlural(totalViandas, 'vianda', 'viandas')}</span></div>
    </div>
    <p class="titulo-seccion-ventana">Viandas que se pidieron</p>
    <div class="caja-tabla-detalles">
      <table class="tabla-detalles">
        <thead><tr><th>Plato</th><th class="cantidad-detalles">Cantidad</th><th class="estado-detalles">Estado</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <div class="fila-avance avance-pedido">
      <span class="nombre-avance">Avance del pedido</span>
      <span class="texto-avance"><b>${hechos}</b> de ${pedido.platos.length} ${palabraPlatos}</span>
    </div>
    <div class="barra-avance"><div id="barraAvancePedido" class="relleno-avance"></div></div>`;
  const porcentaje = Math.round((hechos / pedido.platos.length) * 100);   // el servidor nunca manda un pedido sin platos
  document.getElementById('barraAvancePedido').style.width = porcentaje + '%';
}


// ─────────────────────────────────────────────────────────────────────────────
// cerrarVentanaCocina → cierra la ventana del pedido a cocina o el panel del resumen
// ENTRADA: idVentana ('modalPedidoCocina' o 'fondoResumen') y, si viene de un clic, el evento
// SALIDA:  nada. Con un clic, cierra solo si fue en lo oscuro de atrás (no adentro de la caja);
//          con la ✕, "Cerrar" o Escape se llama sin evento y cierra siempre.
// ─────────────────────────────────────────────────────────────────────────────
function cerrarVentanaCocina(idVentana, evento) {
  const ventana = document.getElementById(idVentana);
  if (evento && evento.target !== ventana) return;               // el clic fue adentro: no se cierra
  ventana.style.display = 'none';
}

// ── (11/11) Eliminar una producción sin hacer (Para stock, solo la administración) ──────────────────────
let _idProduccionAEliminar = null;   // el renglón que se está por eliminar, mientras la ventana está abierta

// ─────────────────────────────────────────────────────────────────────────────
// abrirEliminarProduccion → abre la ventana "¿Seguro que querés eliminar esta producción?" con el detalle
// ENTRADA: idDetalle = el número del renglón (lo pone el botón "Eliminar" de la fila)
// SALIDA:  nada. Escribe la pregunta y muestra la ventana.
// Ej: 21 → "¿Seguro que querés eliminar esta producción? 50 viandas de PRUEBA fideos para el 12/11 (Cocina #112)."
// ─────────────────────────────────────────────────────────────────────────────
function abrirEliminarProduccion(idDetalle) {
  // find = el plato de la lista que tiene ese número (o undefined si ya no está)
  const plato = _platosParaStock.find(p => Number(p.id) === Number(idDetalle));
  if (!plato) { // ¿ya no está en la lista? SÍ: alguien la tocó y se recargó · NO: está → sigue
    return;
  }
  _idProduccionAEliminar = Number(idDetalle);

  // La pregunta, armada antes (textContent: se muestra como texto, nunca como HTML)
  const cantidad = Number(plato.cantidad);
  let palabraViandas = 'viandas';
  if (cantidad === 1) { // ¿es una sola? SÍ: "1 vianda" · NO: "50 viandas"
    palabraViandas = 'vianda';
  }
  const numero = numeroPedido(plato.id_orden, 'cocina');           // ej: "Cocina #112"
  document.getElementById('textoEliminarProduccion').textContent =
    `¿Seguro que querés eliminar esta producción? ${cantidad} ${palabraViandas} de ${plato.plato} para el ${plato.dia.diaMes} (${numero}). Como todavía no se cocinó, no cambia la heladera ni los insumos.`;
  document.getElementById('modalEliminarProduccion').style.display = 'block';
}

// ─────────────────────────────────────────────────────────────────────────────
// confirmarEliminarProduccion → el "Sí, eliminar": la borra en el servidor y recarga "Para stock"
// ENTRADA: nada (usa _idProduccionAEliminar) · SALIDA: nada. Avisa arriba a la derecha cómo salió.
// Ej: 200 → "Producción eliminada" y la fila desaparece · 409 → "Ya se cocinó: no se puede eliminar"
// ─────────────────────────────────────────────────────────────────────────────
async function confirmarEliminarProduccion() {
  const idDetalle = _idProduccionAEliminar;
  cerrarVentanaCocina('modalEliminarProduccion');
  _idProduccionAEliminar = null;
  if (idDetalle === null) { // ¿no hay ninguna elegida? SÍ: (no debería pasar) · NO: sigue
    return;
  }

  try {
    const respuesta = await apiFetch(`/api/ordenes-produccion/detalles/${idDetalle}`, { method: 'DELETE' });
    const datos = await respuesta.json();
    if (!respuesta.ok) { // ¿el servidor dijo que no? SÍ: 409 (ya se cocinó) o 404 → su mensaje · NO: 200 → sigue
      mostrarAviso('error', datos.error);
      await cargarParaStock();                                    // por si cambió: así se ve como está de verdad
      return;
    }
    mostrarAviso('exito', 'Producción eliminada.');
    await cargarParaStock();                                      // la fila desaparece
  } catch (error) {
    mostrarAviso('error', 'No se pudo conectar con el servidor.');
  }
}


// ── DOMContentLoaded ──────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {

  const tbody          = document.getElementById('tablaTareas');
  const cocineroId     = localStorage.getItem('usuario_id');
  // El cocinero ve y marca sus platos. Administración (6, 5, 1) ve toda la cocina, solo para mirar.
  const soloLectura    = !esCocinero;

  // ── Las barras de las dos tablas: las pestañas de días y el buscador ──────
  // Un clic en una pestaña (closest = la pestaña tocada, o null) o algo escrito vuelven a dibujar esa tabla, desde la página 1
  ['stock', 'clientes'].forEach(vista => {
    const config = VISTAS[vista];
    document.getElementById(config.idDias).addEventListener('click', evento => {
      const pestana = evento.target.closest('[data-dia]');
      if (!pestana) return;                                       // se tocó entre las pestañas
      filtrosVista[vista].dia = pestana.dataset.dia;
      paginacionVista[vista] = null;                              // vuelve a la página 1
      dibujarTabla(vista);
    });
    document.getElementById(config.idBuscar).addEventListener('input', evento => {
      filtrosVista[vista].texto = evento.target.value;
      paginacionVista[vista] = null;
      dibujarTabla(vista);
    });
  });

  // "✓ Hecho" de "Para stock": el clic se escucha sobre la tabla entera, una sola vez (sirve para las filas nuevas).
  // Lo hace marcarHecho (pedidosCocina.js), el mismo de Producción.
  document.getElementById('cuerpoParaStock').addEventListener('click', evento => marcarHecho('listaParaStock', evento));

  // ── Helpers ──────────────────────────────────────────────────────────────
  // Sin pedidos o con error: la tabla vacía con el mensaje, el contador en 0 y el resumen sin clientes
  function setVacio(msg) {
    _tareasActivas = [];
    dibujarTabla('clientes');                                     // la barra con "Todos", la tabla vacía y el contador en 0 (25/10)
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6" class="loading-text">${msg}</td></tr>`;
    construirResumen([]);
  }

  // ── 1. Traer tareas filtradas por el cocinero logueado ───────────────────
  let enPrep;
  try {
    const url = cocineroId && !soloLectura
      ? `/api/cocina/tareas?cocinero_id=${encodeURIComponent(cocineroId)}`
      : '/api/cocina/tareas';
    const res = await apiFetch(url);
    enPrep = await res.json();

    // Cada cocinero ve solo sus platos pendientes dentro del pedido (es_mio lo marca el servidor).
    // Así la tabla y el resumen cuentan solo lo que le falta cocinar.
    // Aparte se guardan los platos que salen de la heladera (los normales: nacen listos), para "Sale de la heladera"
    // en "Detalles". (24/10: ya no se cuentan sus viandas: la cajita "De la heladera" se sacó.)
    enPrep = enPrep
      .map(pedido => {
        const detalles = pedido.pedido_detalles || [];
        const platosStock = detalles.filter(det => !det.personalizado && det.listo);   // los que salen de la heladera
        // (30/11) El total de viandas de TODO el pedido (para "Detalles"). Ej: 5 de la heladera + 1 sin sal → 6
        let totalViandas = 0;
        detalles.forEach(det => {
          totalViandas = totalViandas + (Number(det.cantidad) || 0);
        });
        return {
          ...pedido,
          total_viandas: totalViandas,
          platos_stock: platosStock,
          pedido_detalles: detalles.filter(det => det.es_mio && !det.listo)
        };
      })
      .filter(pedido => pedido.pedido_detalles.length > 0);
  } catch {
    setVacio('Error al cargar pedidos. Verificá que el servidor esté corriendo.');
    return;
  }

  if (enPrep.length === 0) {
    setVacio('No hay pedidos en preparación en este momento.');
    return;
  }

  // (25/10: el número de "Pedidos de clientes" ya no se escribe acá: lo escribe dibujarTabla, con lo de hoy y lo atrasado)

  // ── 2. El DÍA DE COCINA de cada pedido (30/11): su día de producción, el día anterior a la entrega (diaDeProduccion,
  //       de fechas.js: saltea domingos y los feriados de su lista, que hoy está vacía).
  //       Ej: entrega miércoles 02/12 → se cocina el martes 01/12 · entrega martes 08/12 → el lunes 07/12.
  //       pedido.dia_cocina = 'AAAA-MM-DD' · pedido.dia = cómo se muestra (pestaña y color) · pedido.diaEntrega = la entrega.
  //       Sin fecha de entrega (no debería pasar): "Sin fecha". Lo que encuentra el buscador lo arma dibujarTabla.
  //       24/10: pedido.pestana = la pestaña de su día de cocina, una por fecha: { clave: '2026-10-26', etiqueta: 'Lunes 26',
  //       tipo: 'hoy', clasePunto: 'punto-lunes' }. Cada día pasado tiene la suya (no van todos juntos en "Atrasados").
  enPrep.forEach(pedido => {
    const diaCocina = pedido.fecha_entrega ? fechaLocalISO(diaDeProduccion(parseFechaLocal(pedido.fecha_entrega))) : '';
    pedido.dia_cocina = diaCocina;
    pedido.dia = diaCocina ? describirDia(diaCocina) : SIN_FECHA;
    pedido.diaEntrega = pedido.fecha_entrega ? describirDia(pedido.fecha_entrega) : SIN_FECHA;
    pedido.pestana = {
      clave: diaCocina || SIN_FECHA.clave,                        // la fecha (o 'sin-fecha')
      etiqueta: pedido.dia.diaLargo || SIN_FECHA.etiqueta,        // "Lunes 26" (o "Sin fecha")
      tipo: pedido.dia.tipo,                                      // 'atrasado' (rojo), 'hoy' (con HOY), 'manana' o 'despues'
      clasePunto: CLASE_PUNTO_DIA[pedido.dia.diaSemana] || ''     // el color de su día de la semana (sin día: sin color)
    };
  });

  // ── 2b. (05/11) Solo lo que ya hay que cocinar: su día de cocina es HOY o ya pasó (atrasado, en rojo: sigue apareciendo
  //        hasta que se cocine). Lo que se cocina más adelante todavía no aparece. Un pedido sin fecha de entrega (no
  //        debería pasar) se sigue viendo, en "Sin fecha".
  //        Ej (hoy martes 04/11): entrega jueves 06/11 → se cocina el miércoles 05/11 → todavía no aparece
  //            (hoy miércoles) → aparece en Hoy · (hoy jueves, sin cocinar) → aparece en rojo, atrasado
  //            entrega lunes 10/11 → se cocina el viernes 07/11 (no se cocina sábado ni domingo)
  //        (11/11) Este filtro es SOLO para el cocinero. El administrador y el dueño ven TODO lo que hay por cocinar
  //        (hoy, mañana y el resto de la semana), cada día en su pestaña, para organizarse.
  if (esCocinero) { // ¿es el cocinero? SÍ: rol 2 → solo hoy y lo atrasado · NO: admin o dueño → ve todos los días
    enPrep = enPrep.filter(pedido => {
      const yaHayQueCocinarlo = pedido.dia.tipo === 'hoy' || pedido.dia.tipo === 'atrasado' || pedido.dia_cocina === '';
      return yaHayQueCocinarlo;
    });
  }

  // ── 3. Ordenar por día de cocina (y número) ──
  // sort compara de a dos: negativo = a va antes. "AAAA-MM-DD" se compara como texto; sin fecha, al final.
  enPrep.sort((a, b) => {
    const fechaA = a.dia_cocina || '9999-12-31';
    const fechaB = b.dia_cocina || '9999-12-31';
    if (fechaA !== fechaB) return fechaA.localeCompare(fechaB);
    return Number(a.id) - Number(b.id);
  });

  // ── 4. Sincronizar estado, dibujar la tabla y pintar el panel de resumen ──
  _tareasActivas = enPrep;
  dibujarTabla('clientes');
  construirResumen(_tareasActivas);
});

// ── Marcar como listos los platos del cocinero en un pedido ──────────────────
// Se marca solo lo del cocinero logueado (el servidor lo toma del token). (05/11) Cuando todos sus platos, de todos
// los cocineros, están listos, el pedido pasa al Armado ("Listo para entregar" lo pone el Armado).
let _listoPendiente = null; // { pedidoId, idDetalle, btnEl } mientras el modal está abierto

// (03/12) La pregunta dice qué plato se marca (solo ese). Ej: "¿Cocinaste F2 Pollito teriyaki · sin sal (2 viandas) del Pedido #260?"
window.marcarListo = function (pedidoId, idDetalle, btnEl) {
  _listoPendiente = { pedidoId, idDetalle, btnEl };
  const pedido = _tareasActivas.find(p => Number(p.id) === Number(pedidoId));   // find: el pedido, o undefined
  const plato = pedido ? pedido.pedido_detalles.find(det => Number(det.id) === Number(idDetalle)) : undefined;
  const numero = numeroPedido(pedidoId, 'cliente');               // ej: "Pedido #260"
  let cualPlato = 'este plato';
  // ¿se encontró el plato? SÍ: "F2 Pollito teriyaki · sin sal (2 viandas)" · NO: (no debería pasar) "este plato"
  if (plato) {
    const codigo = plato.productos?.codigo_plato || '';
    const nombre = plato.productos?.nombre || 'plato';
    const texto = plato.observaciones_plato ? ' · ' + plato.observaciones_plato : '';
    const viandas = Number(plato.cantidad) === 1 ? '1 vianda' : plato.cantidad + ' viandas';
    cualPlato = (codigo + ' ' + nombre).trim() + texto + ' (' + viandas + ')';
  }
  document.getElementById('modalListoTexto').textContent = `¿Cocinaste ${cualPlato} del ${numero}?`;
  document.getElementById('modalListo').style.display = 'block';
  document.getElementById('modalListoConfirmar').focus();
};

// Cancelar, clic afuera o Escape: no se hace nada
window.cerrarModalListo = function (e) {
  const modal = document.getElementById('modalListo');
  if (e && e.target !== modal) return;
  modal.style.display = 'none';
  _listoPendiente = null;
};

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') window.cerrarModalListo();
});

// ── Ventana "Detalles" de un pedido de cliente ────────────────────────────────
// Muestra lo que la pantalla ya tiene en memoria (_tareasActivas): los platos que ve cada cocinero
// (los suyos sin terminar) o, para la administración, todos. No pide nada al servidor.
// 24/10: arriba Cocinar ("mar 27/10") · Entrega ("28/10"). Después "Se cocina aparte" (los personalizados, con su
// etiqueta y "Por hacer") y "Sale de la heladera" (con "ya está hecha").
// 24/10 (más simple): el título "Pedido" con el número en una pastilla verde ("#057"); el código en negrita, sin pastilla;
// solo 2 cajitas (se sacaron "A cocinar" y "De la heladera") y sin las observaciones.
window.abrirDetallesPedido = function (pedidoId) {
  // find devuelve el pedido con ese número, o undefined si ya no está (por ejemplo, ya se marcó listo)
  const pedido = _tareasActivas.find(p => Number(p.id) === Number(pedidoId));
  if (!pedido) return;
  const idPedido = Number(pedido.id);

  // Los personalizados: "P1  1 Canelones [SIN SAL]   Por hacer".
  // Todo lo que viene de la base pasa por escHtml (el texto personalizado lo escribe el cliente).
  let htmlPersonalizados = '';
  pedido.pedido_detalles.forEach(det => {
    const nombre = det?.productos?.nombre || '—';
    const codigo = det?.productos?.codigo_plato || '';            // ej: "P1" (sin código: nada)
    const etiqueta = det.observaciones_plato
      ? '<span class="etiqueta-personalizado">' + escHtml(det.observaciones_plato) + '</span>'
      : '';
    htmlPersonalizados += `
      <div class="renglon-detalles">
        <span class="plato-detalles"><b class="codigo-texto">${escHtml(codigo)}</b>${escHtml(det.cantidad)} ${escHtml(nombre)}${etiqueta}</span>
        <span class="etiqueta-estado estado-por-hacer">Por hacer</span>
      </div>`;
  });

  // Las viandas del stock: "F1  4 Fideos      ya está hecha" (salen de la heladera)
  let htmlStock = '';
  pedido.platos_stock.forEach(det => {
    const nombre = det?.productos?.nombre || '—';
    const codigo = det?.productos?.codigo_plato || '';
    htmlStock += `
      <div class="renglon-detalles">
        <span class="plato-detalles"><b class="codigo-texto">${escHtml(codigo)}</b>${escHtml(det.cantidad)} ${escHtml(nombre)}</span>
        <span class="ya-hecha">ya está hecha</span>
      </div>`;
  });
  const seccionStock = htmlStock
    ? '<p class="titulo-seccion-ventana">Sale de la heladera</p>' + htmlStock
    : '';

  // El título (24/10): "Pedido" y el número en su pastilla verde. Es un número (Number), no texto de la base
  const numero = '#' + String(idPedido).padStart(3, '0');         // ej: "#057"
  document.getElementById('modalPlatosTitulo').innerHTML = 'Pedido <span class="numero-detalles">' + numero + '</span>';

  // Las 4 cajitas de arriba: el día de cocina, la entrega y (30/11) quién lo pidió y el total de viandas del pedido
  const diaCocina = pedido.dia.diaCorto + ' ' + pedido.dia.diaMes;   // ej: "mar 27/10"
  const cliente = pedido.cliente_nombre || 'Sin nombre';
  document.getElementById('modalPlatosBody').innerHTML = `
    <div class="datos-detalles">
      <div class="dato-detalles"><span class="nombre-dato">Cocinar</span><span class="valor-dato">${escHtml(diaCocina)}</span></div>
      <div class="dato-detalles"><span class="nombre-dato">Entrega</span><span class="valor-dato">${escHtml(pedido.diaEntrega.diaMes)}</span></div>
      <div class="dato-detalles"><span class="nombre-dato">Pidió</span><span class="valor-dato">${escHtml(cliente)}</span></div>
      <div class="dato-detalles"><span class="nombre-dato">Total</span><span class="valor-dato">${conPlural(pedido.total_viandas, 'vianda', 'viandas')}</span></div>
    </div>
    <p class="titulo-seccion-ventana">Se cocina aparte</p>
    ${htmlPersonalizados}
    ${seccionStock}`;

  // (03/12) La ventana ya no tiene "✓ Cocinado": cada plato se marca con el botón de su fila (uno por plato)
  document.getElementById('botonListoDetalles').hidden = true;

  document.getElementById('modalPlatos').style.display = 'block';
};

// Cierra la ventana de platos. Si viene de un clic, solo cuando el clic fue en el fondo oscuro
// (igual que cerrarModalListo); con la ✕, "Cerrar" o Escape se llama sin evento y cierra siempre.
window.cerrarDetallesPedido = function (e) {
  const modal = document.getElementById('modalPlatos');
  if (e && e.target !== modal) return;
  modal.style.display = 'none';
};

// Escape cierra también la ventana del pedido a cocina y el resumen
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  window.cerrarDetallesPedido();
  cerrarVentanaCocina('modalPedidoCocina');
  cerrarVentanaCocina('fondoResumen');
});

window.confirmarListo = async function () {
  if (!_listoPendiente) return;
  const { pedidoId, idDetalle, btnEl } = _listoPendiente;
  window.cerrarModalListo();

  // (03/12) Se apaga solo el botón de ESTE plato mientras se guarda
  btnEl.disabled = true;
  btnEl.textContent = 'Actualizando...';

  try {
    const res = await apiFetch(`/api/pedidos/${pedidoId}/listo-cocinero`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + localStorage.getItem('fg_token')
      },
      body: JSON.stringify({ id_detalle: idDetalle })             // (03/12) qué plato se cocinó
    });
    const data = await res.json().catch(() => ({}));

    // (03/12) Salió bien: se saca de la pantalla SOLO ese plato (o el pedido entero, si era el último)
    if (res.ok) {
      const pedido = _tareasActivas.find(p => Number(p.id) === Number(pedidoId));
      // ¿era el último plato? SÍ: el pedido pasó a Por armar y se va de la lista · NO: se va solo ese plato
      if (data.completo) {
        quitarPedidoDeLaTabla(pedidoId);
      } else {
        pedido.pedido_detalles = pedido.pedido_detalles.filter(det => Number(det.id) !== Number(idDetalle));
        dibujarTabla('clientes');
        construirResumen(_tareasActivas);
      }

      // Los insumos que quedaron en negativo (el pedido pasó igual). Ej: "Faltaron 700 g de Carne, 2 u de Huevo"
      const avisos = data.avisos || [];
      const textoFaltantes = avisos.map(a => Number(a.falta) + ' ' + (a.unidad || '') + ' de ' + a.nombre).join(', ');
      // ¿quedó algún insumo en negativo? SÍ: aviso naranja "guarda con esto" · NO: el aviso de siempre
      if (avisos.length > 0) {
        mostrarAviso('error', 'Pedido completo: pasa al Armado, pero quedaron insumos en negativo.',
          'Faltaron ' + textoFaltantes + '. Avisale al administrador para cargar la compra.');
      } else if (data.completo) {
        mostrarAviso('exito', 'Pedido completo: pasa al Armado.');
      } else {
        mostrarAviso('info', data.mensaje || 'Plato cocinado.');
      }
      return;
    }

    const mensaje = res.status === 401
      ? 'Tu sesión expiró. Volvé a iniciar sesión.'
      : (data.error || 'No se pudo marcar como listo. Intentá de nuevo.');
    throw new Error(mensaje);

  } catch (err) {
    btnEl.disabled = false;
    btnEl.textContent = '✓ Cocinado';
    mostrarAviso('error', err.message || 'No se pudo conectar con el servidor.');
  }
};

function quitarPedidoDeLaTabla(pedidoId) {
  // Eliminar todas las filas de ese pedido de la tabla
  document.querySelectorAll(`tr[data-pedido-id="${pedidoId}"]`).forEach(f => f.remove());

  // Actualizar estado reactivo, volver a dibujar la tabla (sin ese pedido; sin ninguno, "No hay pedidos…")
  // y refrescar el resumen. El número de "Pedidos de clientes" lo vuelve a contar dibujarTabla (25/10: antes se le
  // restaba 1 acá)
  _tareasActivas = _tareasActivas.filter(p => String(p.id) !== String(pedidoId));
  dibujarTabla('clientes');
  construirResumen(_tareasActivas);
}

// Aviso flotante. tipo: 'exito' | 'info' | 'error'. detalle: texto secundario opcional.
function mostrarAviso(tipo, mensaje, detalle) {
  document.getElementById('avisoCocina')?.remove();

  const aviso = document.createElement('div');
  aviso.id = 'avisoCocina';
  aviso.className = `aviso-cocina aviso-cocina--${tipo}`;
  aviso.setAttribute('role', 'status');

  const texto = document.createElement('span');
  texto.textContent = (tipo === 'exito' ? '✓ ' : tipo === 'error' ? '⚠ ' : '') + mensaje;
  aviso.appendChild(texto);

  if (detalle) {
    const extra = document.createElement('span');
    extra.className = 'aviso-cocina-detalle';
    extra.textContent = detalle;
    aviso.appendChild(extra);
  }

  const cerrar = document.createElement('button');
  cerrar.className = 'aviso-cocina-cerrar';
  cerrar.textContent = '×';
  cerrar.onclick = () => aviso.remove();
  aviso.appendChild(cerrar);

  document.body.appendChild(aviso);
  // Los errores quedan hasta que se cierran; los demás se van solos
  if (tipo !== 'error') setTimeout(() => aviso.remove(), 5000);
}
