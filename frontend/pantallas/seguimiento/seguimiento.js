// ============================================================================
// seguimiento.js — Pantalla "Seguimiento" (09/12): dónde está un pedido ahora y todo lo que le pasó.
// Solo para el dueño (5) y el administrador del sistema (6). Solo MIRA: no guarda nada.
//
// EL RECORRIDO (qué pasa, en orden, y por dónde viaja el dato):
//   Al abrir la página  → traerPedidosBuscados('') → GET /api/seguimiento/pedidos → tabla pedidos (los en curso)
//                       → arregloResultados → renderizarResultados(arregloResultados, contenedorResultados, …) (de a 15 por página)
//   Tocar "Buscar"      → traerPedidosBuscados(texto) → GET /api/seguimiento/pedidos?buscar=texto → tabla pedidos
//                       → arregloResultados → renderizarResultados(arregloResultados, contenedorResultados, …) (vuelve a la página 1)
//   Tocar ‹ 1 2 3 ›     → paginacion.js dibuja esa página (no pasa por este archivo)
//   Tocar "Ver"         → se abre la ventana → traerSeguimiento(idPedido) → GET /api/seguimiento/pedidos/:id
//                         → tablas pedidos, pedido_detalles, movimientos_viandas, movimientos_stock y usuarios
//                       → seguimientoElegido → renderizarSeguimiento(seguimientoElegido, contenedorSeguimiento)
//   Tocar ✕, afuera o Escape → se cierra la ventana
//
// LAS FUNCIONES (cada una es de UNA sola clase):
//   TRAER       traerPedidosBuscados  → pide la lista de pedidos (en curso o los que coinciden) y la devuelve
//   TRAER       traerSeguimiento      → pide la línea de tiempo de un pedido y la devuelve
//   RENDERIZAR  renderizarResultados  → dibuja las filas de la tabla de pedidos, de a 15 por página (con crearPaginacion)
//   RENDERIZAR  renderizarSeguimiento → dibuja adentro de la ventana: cabecera, barrita de etapas y los pasos por etapa
// No hay FILTRAR ni ARMAR: el servidor busca y arma todo (un elemento = un renglón). No hay GUARDAR.
//
// Necesita antes: api.js (apiFetch), escape.js (escHtml) y paginacion.js (crearPaginacion).
// ============================================================================


// ---------- 1. LOS ARREGLOS (lo que viene de la base) ----------

// arregloResultados: los pedidos de la tabla. Lo LLENA traerPedidosBuscados
//   (GET /api/seguimiento/pedidos?buscar=). Lo DIBUJA renderizarResultados.
//   Un elemento: { id: 252, cliente: "PRUEBA H – Tomás (semana)", entrega: "jue 10/12", id_estado: 3, estado: "Listo para entregar" }
let arregloResultados = [];

// seguimientoElegido: el pedido que se está mirando, con su línea de tiempo (null = ninguno). Lo LLENA traerSeguimiento
//   (GET /api/seguimiento/pedidos/:id). Lo DIBUJA renderizarSeguimiento.
//   Es: { pedido: { id: 252, cliente: "Tomás", id_estado: 3, estado: "Listo para entregar", avance: 3,
//         entrega: "jue 10/12 · Delivery", viandas_total: "30 viandas · $453.000", pago: "Efectivo · falta cobrar", observaciones: "" },
//         etapas: [{ titulo: "Pedido", pasos: [{ fecha: "09/12 16:33", titulo: "Entró por la web", quien: "", hecho: true }, …] },
//                  { titulo: "Cocina", pasos: [{ fecha: "", titulo: 'D5 pollito teryaki "sin sal" ×2', quien: "Marta", hecho: true }] }, …] }
let seguimientoElegido = null;

// El color de la pastilla de cada estado (una tabla para elegir la clase). Ej: 3 → "estado-listo"
const CLASES_ESTADO = { 1: 'estado-registrado', 2: 'estado-preparacion', 6: 'estado-por-armar', 3: 'estado-listo', 4: 'estado-entregado', 5: 'estado-anulado' };

// Los 4 puntos de la barrita de la ventana, en orden. pedido.avance dice cuántos están prendidos (lo manda el servidor)
const NOMBRES_BARRITA = ['Entró', 'Cocina', 'Armado', 'Entregado'];

// Cuántos pedidos se ven por página en la tabla
const PEDIDOS_POR_PAGINA = 15;


// ---------- 2. LOS ELEMENTOS DEL HTML ----------

const formBuscarSeguimiento = document.getElementById('formBuscarSeguimiento');   // el buscador (Enter o "Buscar")
const buscadorSeguimiento = document.getElementById('buscadorSeguimiento');       // el casillero donde se escribe
const tituloResultados = document.getElementById('tituloResultados');             // "Pedidos en curso" / "Resultados"
const contenedorResultados = document.getElementById('contenedorResultados');     // las filas de la tabla (tbody)
const contadorSeguimiento = document.getElementById('contadorSeguimiento');       // "Mostrando 15 de 42 pedidos"
const paginacionSeguimiento = document.getElementById('paginacionSeguimiento');   // los botones ‹ 1 2 3 ›
const fondoSeguimiento = document.getElementById('fondoSeguimiento');             // la ventana (con lo oscuro de atrás)
const botonCerrarSeguimiento = document.getElementById('botonCerrarSeguimiento'); // la ✕ de la ventana
const contenedorSeguimiento = document.getElementById('contenedorSeguimiento');   // lo de adentro de la ventana


// ---------- 3. TRAER (solo piden al servidor y DEVUELVEN lo que llega) ----------

// traerPedidosBuscados → pide la lista de pedidos
// ENTRADA: texto ('' = los en curso; un número = ese pedido; un nombre = los clientes que lo contienen)
// SALIDA:  el arreglo de pedidos ([] si falló)
// Ej: traerPedidosBuscados('tomás') → [{ id: 252, cliente: "PRUEBA H – Tomás (semana)", entrega: "10/12", … }]
async function traerPedidosBuscados(texto) {
  try {
    // encodeURIComponent: deja el texto listo para ir en la dirección (los espacios y la ñ no la rompen)
    const respuesta = await apiFetch('/api/seguimiento/pedidos?buscar=' + encodeURIComponent(texto));
    // ¿el servidor contestó con error? SÍ: 400 / 500 · NO: 200
    if (!respuesta.ok) {
      throw new Error('El servidor respondió ' + respuesta.status);
    }
    const pedidos = await respuesta.json();
    return pedidos;
  } catch (error) {
    console.error('Error al traer los pedidos de seguimiento:', error);
    return [];
  }
}

// traerSeguimiento → pide la línea de tiempo de un pedido
// ENTRADA: idPedido (número) · SALIDA: { pedido, pasos } (null si falló o no existe)
// Ej: traerSeguimiento(252) → { pedido: { id: 252, … }, pasos: [ … ] }
async function traerSeguimiento(idPedido) {
  try {
    const respuesta = await apiFetch('/api/seguimiento/pedidos/' + idPedido);
    // ¿el servidor contestó con error? SÍ: 404 (no existe) / 500 · NO: 200
    if (!respuesta.ok) {
      throw new Error('El servidor respondió ' + respuesta.status);
    }
    const seguimiento = await respuesta.json();
    return seguimiento;
  } catch (error) {
    console.error('Error al traer el seguimiento del pedido:', error);
    return null;
  }
}


// ---------- 4. FILTRAR Y ARMAR ----------
// Nada: el servidor ya manda la lista elegida y la línea de tiempo armada.


// ---------- 5. RENDERIZAR (solo dibujan lo que les pasan) ----------

// renderizarResultados → dibuja las filas de la tabla de pedidos, de a 15 por página
// ENTRADA: arregloResultados, contenedorResultados (el tbody), paginacionSeguimiento (los botones ‹ 1 2 3 ›)
//          y contadorSeguimiento ("Mostrando 15 de 42 pedidos") · SALIDA: nada (cambia el HTML)
// Ej: 42 pedidos → página 1 con los pedidos 1 a 15, "Mostrando 15 de 42 pedidos" y "‹ 1 2 3 ›"
//     Cada fila: "#252 | Tomás | jue 10/12 | ● Listo para entregar | [Ver seguimiento]"
function renderizarResultados(arregloResultados, contenedorResultados, paginacionSeguimiento, contadorSeguimiento) {
  // crearPaginacion ← viene de paginacion.js: corta el arreglo en páginas de 15, dibuja la página que se ve,
  // los botones ‹ 1 2 3 › y el "Mostrando…". Sin pedidos, pone filaVacia y no hay botones.
  // Le pasamos una función (funcionRenderPagina) que recibe los pedidos de UNA página y devuelve sus filas como texto.
  // Ej: tocar "2" → la llama con los pedidos 16 a 30 y pega lo que devuelve en la tabla.
  crearPaginacion({
    datos: arregloResultados,
    porPagina: PEDIDOS_POR_PAGINA,
    contenedorTabla: contenedorResultados,
    contenedorPaginacion: paginacionSeguimiento,
    contenedorResumen: contadorSeguimiento,
    nombreDatos: 'pedidos',
    filaVacia: '<tr><td colspan="5" class="seguimiento-vacio">No hay pedidos para mostrar.</td></tr>',
    funcionRenderPagina: (pedidosDeLaPagina) => {
      let contenidoHTML = '';
      pedidosDeLaPagina.forEach((pedido) => {
        // Lo que va en el HTML, calculado antes (lo que viene de la base, con escHtml)
        const idPedido = escHtml(pedido.id);
        const cliente = escHtml(pedido.cliente);
        const entrega = escHtml(pedido.entrega);
        const estado = escHtml(pedido.estado);
        let claseEstado = 'estado-registrado';
        // ¿el estado tiene su color en la tabla? SÍ: 1 a 6 · NO: uno raro (queda el de Registrado)
        if (CLASES_ESTADO[pedido.id_estado]) {
          claseEstado = CLASES_ESTADO[pedido.id_estado];
        }
        contenidoHTML += `
          <tr>
            <td><span class="numero-pedido-seguimiento">#${idPedido}</span></td>
            <td><span class="cliente-seguimiento">${cliente}</span></td>
            <td><span class="entrega-seguimiento">${entrega}</span></td>
            <td><span class="pastilla-estado ${claseEstado}">${estado}</span></td>
            <td class="columna-ver">
              <button type="button" class="btn-detalles boton-ver-seguimiento" data-id-pedido="${idPedido}">Ver seguimiento</button>
            </td>
          </tr>`;
      });
      return contenidoHTML;                                       // las filas de ESTA página, como texto
    }
  });
}

// renderizarSeguimiento → dibuja adentro de la ventana: la cabecera, la barrita de etapas y los pasos de cada etapa
// ENTRADA: seguimientoElegido ({ pedido, etapas }, o null si no se pudo traer) y contenedorSeguimiento
// SALIDA:  nada (cambia el HTML)
// Ej: avance 3 → "✓ Entró ━ ✓ Cocina ━ ✓ Armado ━ ○ Entregado"
//     etapas [{ titulo: "Cocina", pasos: [{ fecha: "", titulo: 'D5 "sin sal" ×2', quien: "Marta", hecho: true }] }]
//     → "COCINA" y abajo "✓ D5 "sin sal" ×2 · Marta" (un renglón por paso, la hora a la derecha)
function renderizarSeguimiento(seguimientoElegido, contenedorSeguimiento) {
  // ¿no llegó nada? SÍ: falló el servidor o el pedido no existe · NO: llegó el pedido
  if (!seguimientoElegido) {
    contenedorSeguimiento.innerHTML = '<p class="seguimiento-vacio">No se pudo cargar el seguimiento de este pedido.</p>';
    return;
  }

  // 1. La cabecera: número, cliente, el estado de AHORA y los datos
  const pedido = seguimientoElegido.pedido;
  const idPedido = escHtml(pedido.id);
  const cliente = escHtml(pedido.cliente);
  const estado = escHtml(pedido.estado);
  const entrega = escHtml(pedido.entrega);                         // "jue 10/12 · Delivery"
  const viandasTotal = escHtml(pedido.viandas_total);             // "30 viandas · $453.000"
  const pago = escHtml(pedido.pago);                              // "Efectivo · falta cobrar"
  let claseEstado = 'estado-registrado';
  // ¿el estado tiene su color en la tabla? SÍ: 1 a 6 · NO: uno raro
  if (CLASES_ESTADO[pedido.id_estado]) {
    claseEstado = CLASES_ESTADO[pedido.id_estado];
  }
  let observaciones = '';
  // ¿tiene observaciones? SÍ: "Tocar timbre" · NO: ''
  if (pedido.observaciones) {
    observaciones = '<p class="observaciones-seguimiento">📝 ' + escHtml(pedido.observaciones) + '</p>';
  }

  // 2. La barrita: los 4 puntos. Los primeros "avance" están hechos (verde); el siguiente es el de AHORA.
  //    Ej: avance 3 → Entró ✓ · Cocina ✓ · Armado ✓ · Entregado (ahora)
  let claseAnulada = '';
  // ¿está anulado? SÍ: estado 5 → la barrita en rojo, sin ninguno prendido · NO: cualquier otro
  if (pedido.id_estado === 5) {
    claseAnulada = ' barrita-etapas--anulada';
  }
  let barritaHTML = '';
  NOMBRES_BARRITA.forEach((nombreEtapa, posicion) => {
    let claseEtapa = '';
    let marca = '';
    const esLaDeAhora = posicion === pedido.avance && pedido.id_estado !== 5;
    // ¿ya pasó esta etapa? SÍ: avance 3 y es "Cocina" (posición 1) · NO: es "Entregado" (posición 3)
    if (posicion < pedido.avance) {
      claseEtapa = ' etapa-barrita--hecha';
      marca = '✓';
    } else if (esLaDeAhora) {
      claseEtapa = ' etapa-barrita--ahora';
    }
    barritaHTML += `
      <li class="etapa-barrita${claseEtapa}">
        <span class="punto-barrita" aria-hidden="true">${marca}</span>
        <span>${nombreEtapa}</span>
      </li>`;
  });

  // 3. Los pasos, etapa por etapa (el servidor ya los manda agrupados): el título de la etapa y sus pasos abajo
  let etapasHTML = '';
  seguimientoElegido.etapas.forEach((etapa) => {
    let pasosHTML = '';
    etapa.pasos.forEach((paso) => {
      const titulo = escHtml(paso.titulo);
      const fecha = escHtml(paso.fecha);                          // "16:33", "10/12 09:15" o '' (la base no lo guarda)
      let clasePaso = ' paso--pendiente';
      let marca = '';
      // ¿ya pasó? SÍ: "Entró por la web" · NO: "Entregado" de un pedido que todavía no salió (va en gris, con ○)
      if (paso.hecho) {
        clasePaso = ' paso--hecho';
        marca = '✓';
      }
      let quien = '';
      // ¿se sabe quién? SÍ: "Marta" → " · Marta" en verde · NO: la base no lo guarda
      if (paso.quien) {
        quien = ' · <span class="quien-paso">' + escHtml(paso.quien) + '</span>';
      }
      pasosHTML += `
        <li class="paso${clasePaso}">
          <span class="marca-paso" aria-hidden="true">${marca}</span>
          <span class="titulo-paso">${titulo}${quien}</span>
          <span class="fecha-paso">${fecha}</span>
        </li>`;
    });
    etapasHTML += `
      <p class="titulo-etapa">${escHtml(etapa.titulo)}</p>
      <ol class="lista-pasos">${pasosHTML}</ol>`;
  });

  // 4. Se dibuja todo una sola vez
  contenedorSeguimiento.innerHTML = `
    <div class="cabecera-seguimiento">
      <h2 class="titulo-seguimiento">Pedido #${idPedido} <span class="cliente-ventana">· ${cliente}</span></h2>
      <span class="pastilla-estado ${claseEstado}">${estado}</span>
      <dl class="datos-seguimiento">
        <div class="dato-seguimiento"><dt>Entrega</dt><dd>${entrega}</dd></div>
        <div class="dato-seguimiento"><dt>Viandas y total</dt><dd>${viandasTotal}</dd></div>
        <div class="dato-seguimiento"><dt>Pago</dt><dd>${pago}</dd></div>
      </dl>
      ${observaciones}
    </div>
    <ol class="barrita-etapas${claseAnulada}">${barritaHTML}</ol>
    <div class="cuerpo-seguimiento">${etapasHTML}</div>
    <p class="nota-seguimiento">Sin hora = la base todavía no lo guarda.</p>`;
}


// ---------- 6. GUARDAR ----------
// Nada: esta pantalla solo mira.


// ---------- 7. LOS EVENTOS (acá se lee el recorrido: quién llama a quién, y en qué orden) ----------

// Al abrir la página: los pedidos en curso
document.addEventListener('DOMContentLoaded', async () => {
  arregloResultados = await traerPedidosBuscados('');                           // 1. se traen los en curso
  renderizarResultados(arregloResultados, contenedorResultados, paginacionSeguimiento, contadorSeguimiento);   // 2. se dibujan (página 1)
});

// Tocar "Buscar" (o Enter en el casillero)
formBuscarSeguimiento.addEventListener('submit', async (evento) => {
  evento.preventDefault();                                                      // que no recargue la página
  const texto = buscadorSeguimiento.value.trim();
  tituloResultados.textContent = 'Resultados';
  // ¿borró la búsqueda? SÍ: el casillero vacío → vuelven los en curso · NO: escribió algo
  if (texto === '') {
    tituloResultados.textContent = 'Pedidos en curso';
  }
  contenedorResultados.innerHTML = '<tr><td colspan="5" class="seguimiento-vacio">Buscando…</td></tr>';
  arregloResultados = await traerPedidosBuscados(texto);                        // 1. se trae lo buscado
  renderizarResultados(arregloResultados, contenedorResultados, paginacionSeguimiento, contadorSeguimiento);   // 2. se dibuja (vuelve a la página 1)
});

// Tocar "Ver seguimiento" en una fila. Un solo escuchador en la tabla: las filas se dibujan de nuevo cada vez
contenedorResultados.addEventListener('click', async (evento) => {
  const botonVer = evento.target.closest('[data-id-pedido]');
  // ¿el clic no cayó en un botón "Ver seguimiento"? SÍ: tocó el nombre · NO: tocó el botón
  if (!botonVer) {
    return;
  }
  const idPedido = Number(botonVer.dataset.idPedido);
  contenedorSeguimiento.innerHTML = '<p class="seguimiento-vacio">Cargando…</p>';
  fondoSeguimiento.hidden = false;                                              // 1. se abre la ventana
  seguimientoElegido = await traerSeguimiento(idPedido);                        // 2. se trae su seguimiento
  renderizarSeguimiento(seguimientoElegido, contenedorSeguimiento);             // 3. se dibuja adentro
});

// Cerrar la ventana: la ✕, tocar lo oscuro de afuera o la tecla Escape
botonCerrarSeguimiento.addEventListener('click', () => {
  fondoSeguimiento.hidden = true;
});
fondoSeguimiento.addEventListener('click', (evento) => {
  // ¿tocó lo oscuro (no la tarjeta blanca)? SÍ: el clic cayó en el fondo · NO: cayó adentro de la ventana
  if (evento.target === fondoSeguimiento) {
    fondoSeguimiento.hidden = true;
  }
});
document.addEventListener('keydown', (evento) => {
  // ¿tocó Escape? SÍ: "Escape" · NO: cualquier otra tecla
  if (evento.key === 'Escape') {
    fondoSeguimiento.hidden = true;
  }
});
