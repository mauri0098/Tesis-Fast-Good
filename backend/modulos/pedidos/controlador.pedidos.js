// ============================================================================
// controlador.pedidos.js — lo que hace cada ruta del módulo PEDIDOS.
// QUÉ VA: leer y validar req (params, query, body), tomar el usuario de req.usuario (nunca del body),
//         llamar al modelo y decidir qué responder (200, 201, 400, 404, 409, 500).
// QUÉ NO VA: supabase.from(...) ni supabase.rpc(...): eso es del modelo.
// Funciones:
//   listarPlanesConCombos → GET /api/panel/planes-con-combos: los planes con sus combos y la heladera real
//   crearPedidoPanel      → POST /api/panel/pedidos-combos: guarda un pedido de WhatsApp o del local
// ============================================================================

const modelo = require('./modelo.pedidos');
const modeloCatalogo = require('../catalogo/modelo.catalogo');          // traerCombosBD (la consulta de la tienda)
const { errorInterno } = require('../../utils/errores');
const { METODOS_PAGO } = require('../../utils/constantes');
const { leerFechaPara } = require('../../utils/validaciones');
const fechas = require('../../../frontend/compartido/fechas.js');      // días hábiles (el mismo del front)

const TIPOS_ENTREGA = ['Delivery', 'Retiro en local'];
const MAXIMO_COMBOS_POR_PEDIDO = 10;                                    // la base controla lo mismo


// listarPlanesConCombos → GET /api/panel/planes-con-combos (pantalla Cargar pedido)
// ENTRADA: nada · SALIDA: 200 con el arreglo · 500 si falla la base (401 / 403 los pone la ruta)
// Ej: → [ { id: 9, nombre: "Keto", combos: [ { id: 21, nombre: "Keto x10", cantidad: 10, precio: 149000,
//          menu: [ { id: 7, codigo_plato: "F1", nombre: "Hamburguesa", stock_heladera: 9 } ] } ] } ]
// Distinto a la tienda: va el stock REAL de la heladera (sin tope), por eso es una ruta con login.
async function listarPlanesConCombos(req, res) {
  // 1. LEER: nada
  // 2. REVISAR: nada

  // 3. PEDIR: los combos activos con su plan y su menú
  const { data, error } = await modeloCatalogo.traerCombosBD();
  // ¿falló la base? SÍ: se cayó Supabase · NO: vinieron los combos
  if (error) {
    return errorInterno(res, error);
  }

  // 4. ARMAR: un elemento por plan, con sus combos.
  //    planesPorId = { 9: el plan Keto } → para encontrar el plan de cada combo sin recorrer la lista
  const planes = [];
  const planesPorId = {};
  data.forEach((combo) => {
    // 4a. ¿El combo tiene un plan activo?
    const tienePlanActivo = Boolean(combo.planes) && Boolean(combo.planes.activo);
    // ¿no lo tiene? SÍ: Keto desactivado → se saltea · NO: sigue
    if (!tienePlanActivo) {
      return;                                                           // return adentro del forEach = saltear este combo
    }

    // 4b. Su menú: los platos que siguen en el menú y están activos, con la heladera real
    //     (un forEach adentro de otro: cada combo trae su menú)
    const menu = [];
    combo.combo_productos.forEach((renglon) => {
      const plato = renglon.productos;
      const sePuedeElegir = Boolean(renglon.activo) && Boolean(plato) && Boolean(plato.activo);
      // ¿no se puede elegir? SÍ: lo sacaron del menú o está desactivado · NO: sigue
      if (!sePuedeElegir) {
        return;
      }
      let enHeladera = Number(plato.stock_heladera);
      // ¿no vino un número? SÍ: vacío → 0 · NO: 14
      if (isNaN(enHeladera)) {
        enHeladera = 0;
      }
      let codigo = '';
      // ¿tiene código? SÍ: "F3" · NO: queda "" (la pantalla busca por código)
      if (plato.codigo_plato) {
        codigo = plato.codigo_plato;
      }
      menu.push({ id: plato.id, codigo_plato: codigo, nombre: plato.nombre, stock_heladera: enHeladera });
    });
    // ¿quedó sin platos? SÍ: no se puede vender → se saltea · NO: sigue
    if (menu.length === 0) {
      return;
    }

    // 4c. Los platos por código. numeric: true → "F2" va antes que "F10"
    menu.sort((platoA, platoB) => platoA.codigo_plato.localeCompare(platoB.codigo_plato, 'es', { numeric: true }));

    // 4d. Su plan: si es el primer combo de ese plan, se crea el plan
    const idPlan = combo.planes.id;
    // ¿el plan todavía no está? SÍ: el primer combo de Keto · NO: ya estaba
    if (planesPorId[idPlan] === undefined) {
      planesPorId[idPlan] = { id: idPlan, nombre: combo.planes.nombre, combos: [] };
      planes.push(planesPorId[idPlan]);
    }
    planesPorId[idPlan].combos.push({
      id: combo.id,
      nombre: combo.nombre,
      cantidad: combo.cantidad,
      precio: Number(combo.precio),
      menu: menu,
    });
  });

  // 5. ORDENAR: los planes por número y los combos de chico a grande.
  //    Ej: Keto 9 − Mantenimiento 2 = 7 → positivo → Mantenimiento va primero · x5 − x10 = −5 → x5 va primero
  planes.sort((planA, planB) => planA.id - planB.id);
  planes.forEach((plan) => {
    plan.combos.sort((comboA, comboB) => comboA.cantidad - comboB.cantidad);
  });

  // 6. RESPONDER
  res.json(planes);
}


// crearPedidoPanel → POST /api/panel/pedidos-combos (pantalla Cargar pedido: los de WhatsApp o del local)
// ENTRADA: body { combos: [{ id_combo, platos: [{ producto_id, cantidad, personalizado }] }], cliente_nombre,
//          cliente_telefono, cliente_email, tipo_entrega, cliente_direccion, fecha_entrega, metodo_pago, observaciones }
//          El usuario sale del login (req.usuario). Precios y total: los calcula la base.
// SALIDA: 201 { mensaje, id_pedido, total, combos } · 400 con un mensaje claro · 500 si falla la base
// Ej: Keto x10 con 9 Pollo + 1 "sin sal" → 201 { id_pedido: 82, total: 149000, … }
//     Sin viandas → 400 { error: "No quedan suficientes viandas de «Pollo»: pediste 9 y quedan 5" }
async function crearPedidoPanel(req, res) {
  // 1. LEER
  const datos = req.body;
  const combos = datos.combos;
  const esDelivery = datos.tipo_entrega === 'Delivery';
  const idUsuario = req.usuario.id;                                     // del token del login, NUNCA del body

  // 2. REVISAR
  // 2a. Combos: una lista de 1 a 10
  const cantidadInvalida = !Array.isArray(combos) || combos.length < 1 || combos.length > MAXIMO_COMBOS_POR_PEDIDO;
  // ¿no es una lista, o está vacía, o tiene más de 10? SÍ: [] · NO: [Keto x10]
  if (cantidadInvalida) {
    return res.status(400).json({ error: `El pedido tiene que tener entre 1 y ${MAXIMO_COMBOS_POR_PEDIDO} combos` });
  }

  // 2b. La forma de cada combo y de cada plato. De paso se arma lo que va a la base (SOLO esos 4 datos:
  //     si el navegador mandó un precio, no llega) y se mira si hay personalizados (cambian la fecha).
  //     "" → null: para la base, null = de la heladera ("" lo rechaza).
  //     (un forEach adentro de otro: cada combo trae sus platos)
  let hayDatoMalo = false;
  let hayPersonalizado = false;
  const combosParaLaBase = [];
  combos.forEach((combo) => {
    const comboMalArmado = !combo || typeof combo !== 'object' || !Array.isArray(combo.platos);
    // ¿el combo no tiene su lista de platos? SÍ: { platos: "hola" } · NO: { platos: [...] }
    if (comboMalArmado) {
      hayDatoMalo = true;
      return;
    }
    const platos = [];
    combo.platos.forEach((plato) => {
      const platoMalArmado = !plato || typeof plato !== 'object' || typeof plato.personalizado !== 'string';
      // ¿el plato no es un objeto, o "personalizado" no es texto? SÍ: { personalizado: 5 } · NO: { personalizado: "" }
      if (platoMalArmado) {
        hayDatoMalo = true;
        return;
      }
      let texto = null;
      const tieneTexto = plato.personalizado.trim() !== '';
      // ¿lleva texto? SÍ: "sin sal" → personalizado · NO: "" → de la heladera (null)
      if (tieneTexto) {
        texto = plato.personalizado;
        hayPersonalizado = true;
      }
      platos.push({ producto_id: plato.producto_id, cantidad: plato.cantidad, personalizado: texto });
    });
    combosParaLaBase.push({ id_combo: combo.id_combo, platos: platos });
  });
  // ¿algún combo o plato vino mal? SÍ: alguien tocó el pedido a mano · NO: sigue
  if (hayDatoMalo) {
    return res.status(400).json({ error: 'Hay un combo o un plato con datos inválidos' });
  }

  // 2c. Pago y entrega: solo de la lista
  // ¿el pago no es de la lista? SÍ: "Bitcoin" · NO: "Efectivo"
  if (!METODOS_PAGO.includes(datos.metodo_pago)) {
    return res.status(400).json({ error: 'Método de pago inválido' });
  }
  // ¿la entrega no es de la lista? SÍ: "Dron" · NO: "Delivery"
  if (!TIPOS_ENTREGA.includes(datos.tipo_entrega)) {
    return res.status(400).json({ error: 'Tipo de entrega inválido' });
  }

  // 2d. Los textos: que sean texto, los obligatorios no vacíos y ninguno muy largo.
  //     La dirección es obligatoria SOLO con Delivery. Se queda con el PRIMER problema.
  //     Ej de un renglón: { campo: 'cliente_telefono', nombre: 'El teléfono', maximo: 30, obligatorio: true }
  const textos = [
    { campo: 'cliente_nombre', nombre: 'El nombre', maximo: 100, obligatorio: true },
    { campo: 'cliente_telefono', nombre: 'El teléfono', maximo: 30, obligatorio: true },
    { campo: 'cliente_direccion', nombre: 'La dirección', maximo: 200, obligatorio: esDelivery },
    { campo: 'cliente_email', nombre: 'El email', maximo: 100, obligatorio: false },
    { campo: 'observaciones', nombre: 'Las observaciones', maximo: 500, obligatorio: false },
  ];
  let mensajeTexto = '';
  textos.forEach((texto) => {
    const valor = datos[texto.campo];
    const noEsTexto = typeof valor !== 'string';
    const quedaVacio = noEsTexto || valor.trim() === '';
    const faltaElObligatorio = texto.obligatorio && quedaVacio;
    const esMuyLargo = noEsTexto || valor.length > texto.maximo;
    // ¿ya se encontró un problema antes? SÍ: se queda con ese · NO: sigue mirando
    if (mensajeTexto !== '') {
      return;
    }
    // ¿falta uno obligatorio? SÍ: teléfono "" · NO: "351…"
    if (faltaElObligatorio) {
      mensajeTexto = texto.nombre + ' es obligatorio';
      return;
    }
    // ¿no es texto o es muy largo? SÍ: un nombre de 300 letras · NO: "Ana"
    if (esMuyLargo) {
      mensajeTexto = `${texto.nombre} admite hasta ${texto.maximo} caracteres`;
    }
  });
  // ¿algún texto está mal? SÍ: "El teléfono es obligatorio" · NO: sigue
  if (mensajeTexto !== '') {
    return res.status(400).json({ error: mensajeTexto });
  }

  // 2e. La fecha: que exista, que sea día de entrega (30/11: martes a sábado) y no antes de la primera posible
  //     (siempre un día de producción en el medio y corte a las 18: la misma cuenta que hace la pantalla)
  // ¿no es una fecha de verdad? SÍ: "2026-02-30" · NO: "2026-11-30"
  if (!leerFechaPara(datos.fecha_entrega)) {
    return res.status(400).json({ error: 'La fecha de entrega es obligatoria (formato AAAA-MM-DD)' });
  }
  // ¿no es día de entrega? SÍ: un domingo o un lunes · NO: un martes
  if (!fechas.esDiaHabil(fechas.parseFechaLocal(datos.fecha_entrega))) {
    return res.status(400).json({ error: 'Ese día no entregamos: las entregas son de martes a sábado (sin feriados)' });
  }
  const primera = fechas.primeraFechaEntrega(hayPersonalizado);
  const primeraFecha = fechas.fechaLocalISO(primera.fecha);            // "2026-11-30"
  // ¿es antes de la primera posible? SÍ: pedido el martes para el miércoles · NO: para el jueves
  if (datos.fecha_entrega < primeraFecha) {
    return res.status(400).json({ error: 'La primera fecha de entrega disponible es el ' + fechas.fechaDDMMAAAA(primera.fecha) });
  }

  // 3. PEDIR: la base revisa los combos, calcula el total y descuenta la heladera (todo o nada)
  let direccion = '';
  // ¿es Delivery? SÍ: va la dirección · NO: retira en el local, sin dirección
  if (esDelivery) {
    direccion = datos.cliente_direccion;
  }
  const { data, error } = await modelo.crearPedidoCombosBD({
    idUsuario: idUsuario,
    clienteNombre: datos.cliente_nombre,
    clienteDireccion: direccion,
    clienteTelefono: datos.cliente_telefono,
    clienteEmail: datos.cliente_email,
    fechaEntrega: datos.fecha_entrega,
    metodoPago: datos.metodo_pago,
    tipoEntrega: datos.tipo_entrega,
    observaciones: datos.observaciones,
    combos: combosParaLaBase,
  });

  // 4. RESPONDER
  // ¿falló la base? SÍ: se cayó Supabase · NO: sigue
  if (error) {
    return errorInterno(res, error);
  }
  const laBaseDijoQueNo = !data || !data.ok;
  // ¿la base no lo guardó? SÍ: "No quedan suficientes viandas…" · NO: se guardó
  if (laBaseDijoQueNo) {
    let mensaje = 'No se pudo crear el pedido';
    // ?. = si data vino, su error (si no vino, undefined en vez de romper)
    // ¿la base mandó un mensaje? SÍ: "No quedan…" · NO: queda el genérico
    if (data?.error) {
      mensaje = data.error;
    }
    return res.status(400).json({ error: mensaje });
  }
  res.status(201).json({
    mensaje: 'Pedido creado correctamente',
    id_pedido: data.id_pedido,
    total: data.total,
    combos: data.combos,
  });
}

module.exports = { listarPlanesConCombos, crearPedidoPanel };
