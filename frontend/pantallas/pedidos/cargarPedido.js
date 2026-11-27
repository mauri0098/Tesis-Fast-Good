let planes = [];

let platosDelCombo = [];

let combosDelPedido = [];

let planElegido = null;
let comboEnArmado = null;
let totalElegido = 0;
let idPlatoPersonalizando = null;
let filtroElegido = "todos";
let tipoEntrega = "Retiro en local";
let direccionParaSalir = "";

const pasoPlatos = document.getElementById("pasoPlatos");
const contenedorPlanes = document.getElementById("selectPlanPedido");
const contenedorCantidadProductos = document.getElementById("tamaniosComboPedido");
const buscadorPlatos = document.getElementById("buscarPlatoPedido");
const filtrosPlatos = document.getElementById("filtrosPlatosPedido");
const cantidadTodos = document.getElementById("cantidadTodosPedido");
const cantidadConStock = document.getElementById("cantidadConStockPedido");
const cantidadElegidos = document.getElementById("cantidadElegidosPedido");
const contenedorPlatos = document.getElementById("platosPedidoBody");
const columnaResumen = document.getElementById("resumenPedido");
const contenedorPedido = document.getElementById("resumenCombosPedido");
const botonAgregarCombo = document.getElementById("botonAgregarCombo");
const totalPedido = document.getElementById("totalPedido");
const faltaPedido = document.getElementById("faltaPedido");
const botonContinuar = document.getElementById("botonContinuarPedido");
const avisoPedidoCargado = document.getElementById("avisoPedidoCargado");

const pasoDatosCliente = document.getElementById("pasoDatosCliente");
const resumenDatosCliente = document.getElementById("resumenDatosCliente");
const nombreCliente = document.getElementById("nombreClientePedido");
const telefonoCliente = document.getElementById("telefonoClientePedido");
const mailCliente = document.getElementById("mailClientePedido");
const botonesEntrega = pasoDatosCliente.querySelector(".grupo-entrega");
const datosDelivery = document.getElementById("datosDeliveryPedido");
const direccionCliente = document.getElementById("direccionClientePedido");
const fechaEntrega = document.getElementById("fechaEntregaPedido");
const pagoPedido = document.getElementById("pagoPedidoNuevo");
const textoFecha = document.getElementById("textoFechaPedido");
const notaPedido = document.getElementById("notaPedidoNuevo");
const avisoDatos = document.getElementById("avisoDatosPedido");
const botonAceptar = document.getElementById("botonAceptarPedido");

const ventanaSalir = document.getElementById("ventanaSalirSinGuardar");
const botonSalir = document.getElementById("botonSalirSinGuardar");

async function traerPlanes() {
  try {
    const respuesta = await apiFetch("/api/panel/planes-con-combos");
    if (!respuesta.ok) {
      throw new Error("El servidor respondió " + respuesta.status);
    }
    const todosLosPlanes = await respuesta.json();
    return todosLosPlanes;
  } catch (error) {
    console.error("Error al traer los planes:", error);
    return [];
  }
}

function filtrarPlatos(platosDelCombo, textoBusqueda, filtro) {
  const texto = textoBusqueda.trim().toLowerCase();
  const platosFiltrados = platosDelCombo.filter((plato) => {
    const coincideNombre = plato.nombre.toLowerCase().includes(texto);
    const coincideCodigo = plato.codigo_plato.toLowerCase().startsWith(texto);
    const coincideTexto = coincideNombre || coincideCodigo;
    let cumpleFiltro = true;
    if (filtro === "con-stock") {
      cumpleFiltro = plato.tope - plato.cantidad > 0;
    }
    if (filtro === "elegidos") {
      cumpleFiltro = plato.cantidad + plato.personalizados.length > 0;
    }
    return coincideTexto && cumpleFiltro;
  });
  return platosFiltrados;
}

function armarStockDePlatos(combo, combosDelPedido) {
  const yaEnElPedido = {};
  combo.menu.forEach((plato) => {
    yaEnElPedido[plato.id] = 0;
  });

  let platosDelPedido = [];
  combosDelPedido.forEach((comboDelPedido) => {
    platosDelPedido = platosDelPedido.concat(comboDelPedido.platos);
  });

  platosDelPedido.forEach((plato) => {
    const esDeEsteMenu = yaEnElPedido[plato.producto_id] !== undefined;
    const esPersonalizado = plato.personalizado !== "";
    const noCuenta = !esDeEsteMenu || esPersonalizado;
    if (noCuenta) {
      return;
    }
    yaEnElPedido[plato.producto_id] = yaEnElPedido[plato.producto_id] + plato.cantidad;
  });

  const platos = [];
  combo.menu.forEach((plato) => {
    let tope = plato.stock_heladera - yaEnElPedido[plato.id];
    if (tope < 0) {
      tope = 0;
    }
    platos.push({
      id: plato.id,
      codigo_plato: plato.codigo_plato,
      nombre: plato.nombre,
      tope: tope,
      cantidad: 0,
      personalizados: [],
    });
  });
  return platos;
}

function renderizarPlanes(planes, contenedorPlanes, idPlanElegido) {
  let contenidoHTML = "";
  planes.forEach((plan) => {
    const idPlan = escHtml(plan.id);
    const nombre = escHtml(plan.nombre);
    let elegido = "";
    if (plan.id === idPlanElegido) {
      elegido = " selected";
    }
    contenidoHTML += `<option value="${idPlan}"${elegido}>${nombre}</option>`;
  });
  contenedorPlanes.innerHTML = contenidoHTML;
}

function renderizarCantidadProductos(cantidadProductos, contenedorCantidadProductos, idComboElegido) {
  let contenidoHTML = "";
  cantidadProductos.forEach((combo) => {
    const idCombo = escHtml(combo.id);
    const cantidad = escHtml(combo.cantidad);
    const precio = escHtml(Number(combo.precio).toLocaleString("es-AR"));
    let claseActivo = "";
    if (combo.id === idComboElegido) {
      claseActivo = " activo";
    }
    contenidoHTML += `<button type="button" class="pestana-estado${claseActivo}" data-id-combo="${idCombo}">${cantidad} viandas · $ ${precio}</button>`;
  });
  contenedorCantidadProductos.innerHTML = contenidoHTML;
}

function renderizarPlatos(platosFiltrados, hayLugar, idPlatoPersonalizando, contenedorPlatos) {
  if (platosFiltrados.length === 0) {
    contenedorPlatos.innerHTML = '<tr><td colspan="5" class="sin-resultados-platos">No hay platos con eso.</td></tr>';
    return;
  }

  let contenidoHTML = "";
  platosFiltrados.forEach((plato) => {
    const idPlato = escHtml(plato.id);
    const codigo = escHtml(plato.codigo_plato);
    const nombre = escHtml(plato.nombre);
    const cantidad = escHtml(plato.cantidad);
    const quedan = plato.tope - plato.cantidad;

    let textoHeladera = "Quedan " + escHtml(quedan);
    let claseHeladera = "heladera-plato";
    let claseRenglon = "renglon-plato-pedido";
    if (quedan <= 0) {
      textoHeladera = "Sin stock · solo personalizado";
      claseHeladera = "heladera-plato sin-stock";
      claseRenglon = "renglon-plato-pedido renglon-sin-stock";
    }
    const quedanPocas = quedan > 0 && quedan < 5;
    if (quedanPocas) {
      claseHeladera = "heladera-plato quedan-pocas";
    }
    const estaElegido = plato.cantidad > 0 || plato.personalizados.length > 0;
    if (estaElegido) {
      claseRenglon = claseRenglon + " renglon-elegido";
    }

    const sePuedeSumar = hayLugar && quedan > 0;
    let sinSumar = "";
    if (!sePuedeSumar) {
      sinSumar = " disabled";
    }
    let sinPersonalizar = "";
    if (!hayLugar) {
      sinPersonalizar = " disabled";
    }
    let botonesCantidad = `<button type="button" class="boton-agregar-plato" data-accion="heladera" data-cuenta="1"${sinSumar}>Agregar</button>`;
    if (plato.cantidad > 0) {
      botonesCantidad = `<div class="contador-plato"><button type="button" data-accion="heladera" data-cuenta="-1" aria-label="Sacar uno">−</button><span class="numero-contador">${cantidad}</span><button type="button" data-accion="heladera" data-cuenta="1" aria-label="Sumar uno"${sinSumar}>+</button></div>`;
    }

    let textoPersonalizados = "";
    if (plato.personalizados.length > 0) {
      const personalizados = escHtml(plato.personalizados.join(" · "));
      textoPersonalizados = `<span class="texto-personalizado">⚠ ${personalizados} <button type="button" class="boton-sacar-personalizado" data-accion="personalizado" data-cuenta="-1" aria-label="Sacar el último personalizado" title="Sacar el último personalizado">✕</button></span>`;
    }

    contenidoHTML += `
      <tr class="${claseRenglon}" data-id-plato="${idPlato}">
        <td><span class="codigo-plato">${codigo}</span></td>
        <td><span class="nombre-plato-pedido">${nombre}</span>${textoPersonalizados}<span class="stock-celu ${claseHeladera}">${textoHeladera}</span></td>
        <td class="celda-heladera"><span class="${claseHeladera}">${textoHeladera}</span></td>
        <td><button type="button" class="boton-personalizar-plato" data-accion="lapiz" aria-label="Personalizar" title="Personalizar (ej: sin sal)"${sinPersonalizar}><svg aria-hidden="true"><use href="#icono-lapiz"></use></svg></button></td>
        <td class="celda-accion-plato">${botonesCantidad}</td>
      </tr>`;

    if (plato.id === idPlatoPersonalizando) {
      contenidoHTML += `
      <tr class="renglon-personalizar" data-id-plato="${idPlato}">
        <td colspan="5">
          <div class="caja-personalizar">
            <input type="text" class="campo campo-personalizar" placeholder="Ej: sin sal" maxlength="150" aria-label="Cómo lo quiere">
            <button type="button" class="boton-agregar-personalizado" data-accion="personalizado" data-cuenta="1">Agregar</button>
          </div>
        </td>
      </tr>`;
    }
  });
  contenedorPlatos.innerHTML = contenidoHTML;
}

function renderizarPedido(combosDelPedido, comboEnArmado, totalElegido, contenedorPedido) {
  let contenidoHTML = "";
  let total = 0;

  combosDelPedido.forEach((combo, indice) => {
    total = total + combo.precio;
    const textoPlatos = combo.platos.map((plato) => {
      let aclaracion = "";
      if (plato.personalizado !== "") {
        aclaracion = " (" + plato.personalizado + ")";
      }
      return plato.cantidad + " × " + plato.nombre + aclaracion;
    }).join(", ");
    const indiceCombo = escHtml(indice);
    const nombre = escHtml(combo.nombre);
    const precio = escHtml(Number(combo.precio).toLocaleString("es-AR"));
    const platos = escHtml(textoPlatos);
    contenidoHTML += `
      <div class="item-resumen">
        <span class="nombre-item">${nombre} · $ ${precio}<span class="texto-platos-combo">${platos}</span></span>
        <button type="button" class="boton-quitar-combo" data-indice-combo="${indiceCombo}" aria-label="Sacar este combo" title="Sacar este combo">✕</button>
      </div>`;
  });

  let claseAvance = "avance-combo combo-armandose";
  if (totalElegido === comboEnArmado.cantidad) {
    claseAvance = claseAvance + " combo-completo";
  }
  const nombreEnArmado = escHtml(comboEnArmado.nombre);
  const elegidos = escHtml(totalElegido);
  const cantidad = escHtml(comboEnArmado.cantidad);
  contenidoHTML += `
      <div class="${claseAvance}">
        <span class="cabecera-avance"><span>${nombreEnArmado}</span><span class="cuenta-avance">${elegidos} de ${cantidad}</span></span>
        <progress class="barra-avance" max="${cantidad}" value="${elegidos}"></progress>
      </div>`;
  contenedorPedido.innerHTML = contenidoHTML;

  totalPedido.textContent = "$ " + total.toLocaleString("es-AR");
  const faltan = comboEnArmado.cantidad - totalElegido;
  let textoFalta = "";
  if (faltan > 0) {
    textoFalta = "Te faltan " + faltan + " plato(s) para agregar el combo";
  }
  faltaPedido.textContent = textoFalta;
  botonAgregarCombo.disabled = faltan !== 0;
  botonContinuar.disabled = combosDelPedido.length === 0;
}

async function guardarPedido(datosPedido) {
  try {
    const respuesta = await apiFetch("/api/panel/pedidos-combos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(datosPedido),
    });
    const datos = await respuesta.json();
    if (!respuesta.ok) {
      return { ok: false, error: datos.error };
    }
    return { ok: true, idPedido: datos.id_pedido };
  } catch (error) {
    console.error("Error al guardar el pedido:", error);
    return { ok: false, error: "No se pudo conectar con el servidor" };
  }
}

function elegirCombo(plan, combo) {
  planElegido = plan;
  comboEnArmado = combo;
  platosDelCombo = armarStockDePlatos(combo, combosDelPedido);
  totalElegido = 0;
  idPlatoPersonalizando = null;

  renderizarPlanes(planes, contenedorPlanes, plan.id);
  renderizarCantidadProductos(plan.combos, contenedorCantidadProductos, combo.id);
  actualizarPantalla();
}

function contarPlato(idPlato, cuenta, textoPersonalizado) {
  const plato = platosDelCombo.find((platoDelCombo) => platoDelCombo.id === idPlato);
  if (!plato) {
    return;
  }

  const esPersonalizado = textoPersonalizado !== null;
  let nuevaCantidad = plato.cantidad + cuenta;
  let tope = plato.tope;
  if (esPersonalizado) {
    nuevaCantidad = plato.personalizados.length + cuenta;
    tope = comboEnArmado.cantidad;
  }
  const nuevoTotal = totalElegido + cuenta;
  const quedariaNegativo = nuevaCantidad < 0;
  const pasaElTope = nuevaCantidad > tope;
  const pasaElCombo = nuevoTotal > comboEnArmado.cantidad;
  const faltaElTexto = esPersonalizado && cuenta === 1 && textoPersonalizado === "";
  const noSePuede = quedariaNegativo || pasaElTope || pasaElCombo || faltaElTexto;
  if (noSePuede) {
    return;
  }

  totalElegido = nuevoTotal;
  if (!esPersonalizado) {
    plato.cantidad = nuevaCantidad;
  } else if (cuenta === 1) {
    plato.personalizados.push(textoPersonalizado);
  } else {
    plato.personalizados.pop();
  }
  avisoPedidoCargado.hidden = true;
  actualizarPantalla();
}

function actualizarPantalla() {
  if (!comboEnArmado) {
    contenedorPlatos.innerHTML = '<tr><td colspan="5" class="sin-resultados-platos">No hay combos a la venta (o no se pudieron traer).</td></tr>';
    return;
  }
  const hayLugar = totalElegido < comboEnArmado.cantidad;
  const platosFiltrados = filtrarPlatos(platosDelCombo, buscadorPlatos.value, filtroElegido);
  renderizarPlatos(platosFiltrados, hayLugar, idPlatoPersonalizando, contenedorPlatos);
  cantidadTodos.textContent = filtrarPlatos(platosDelCombo, buscadorPlatos.value, "todos").length;
  cantidadConStock.textContent = filtrarPlatos(platosDelCombo, buscadorPlatos.value, "con-stock").length;
  cantidadElegidos.textContent = filtrarPlatos(platosDelCombo, buscadorPlatos.value, "elegidos").length;
  renderizarPedido(combosDelPedido, comboEnArmado, totalElegido, contenedorPedido);
}

document.addEventListener("DOMContentLoaded", async () => {
  planes = await traerPlanes();
  if (planes.length > 0) {
    elegirCombo(planes[0], planes[0].combos[0]);
    return;
  }
  actualizarPantalla();
});

contenedorPlanes.addEventListener("change", () => {
  const planNuevo = planes.find((plan) => String(plan.id) === contenedorPlanes.value);
  elegirCombo(planNuevo, planNuevo.combos[0]);
});

contenedorCantidadProductos.addEventListener("click", (evento) => {
  const botonTamanio = evento.target.closest("[data-id-combo]");
  if (!botonTamanio) {
    return;
  }
  const comboNuevo = planElegido.combos.find((combo) => combo.id === Number(botonTamanio.dataset.idCombo));
  elegirCombo(planElegido, comboNuevo);
});

buscadorPlatos.addEventListener("input", () => {
  actualizarPantalla();
});

filtrosPlatos.addEventListener("click", (evento) => {
  const pestana = evento.target.closest("[data-filtro]");
  if (!pestana) {
    return;
  }
  filtroElegido = pestana.dataset.filtro;
  filtrosPlatos.querySelectorAll("[data-filtro]").forEach((unaPestana) => {
    unaPestana.classList.remove("activo");
  });
  pestana.classList.add("activo");
  actualizarPantalla();
});

contenedorPlatos.addEventListener("click", (evento) => {
  const boton = evento.target.closest("[data-accion]");
  const renglon = evento.target.closest("[data-id-plato]");
  const tocoUnBoton = Boolean(boton) && Boolean(renglon);
  if (!tocoUnBoton) {
    return;
  }
  const idPlato = Number(renglon.dataset.idPlato);
  const accion = boton.dataset.accion;

  if (accion === "lapiz") {
    let platoParaAbrir = idPlato;
    if (idPlatoPersonalizando === idPlato) {
      platoParaAbrir = null;
    }
    idPlatoPersonalizando = platoParaAbrir;
    actualizarPantalla();
    const casillero = contenedorPlatos.querySelector(".campo-personalizar");
    if (casillero) {
      casillero.focus();
    }
    return;
  }

  let textoPersonalizado = null;
  if (accion === "personalizado") {
    textoPersonalizado = "";
  }
  const casilleroRosa = renglon.querySelector(".campo-personalizar");
  if (casilleroRosa) {
    textoPersonalizado = casilleroRosa.value.trim();
  }
  idPlatoPersonalizando = null;
  contarPlato(idPlato, Number(boton.dataset.cuenta), textoPersonalizado);
});

contenedorPlatos.addEventListener("keydown", (evento) => {
  const esEnterEnPersonalizar = evento.key === "Enter" && evento.target.classList.contains("campo-personalizar");
  if (esEnterEnPersonalizar) {
    evento.target.closest("tr").querySelector("[data-cuenta='1']").click();
  }
});

botonAgregarCombo.addEventListener("click", () => {
  if (totalElegido !== comboEnArmado.cantidad) {
    return;
  }

  const platos = [];
  let tienePersonalizado = false;
  platosDelCombo.forEach((plato) => {
    if (plato.cantidad > 0) {
      platos.push({ producto_id: plato.id, nombre: plato.nombre, cantidad: plato.cantidad, personalizado: "" });
    }
    plato.personalizados.forEach((texto) => {
      platos.push({ producto_id: plato.id, nombre: plato.nombre, cantidad: 1, personalizado: texto });
      tienePersonalizado = true;
    });
  });

  combosDelPedido.push({
    id_combo: comboEnArmado.id,
    nombre: comboEnArmado.nombre,
    precio: comboEnArmado.precio,
    tienePersonalizado: tienePersonalizado,
    platos: platos,
  });
  elegirCombo(planElegido, comboEnArmado);
});

contenedorPedido.addEventListener("click", (evento) => {
  const botonQuitar = evento.target.closest("[data-indice-combo]");
  if (!botonQuitar) {
    return;
  }
  combosDelPedido.splice(Number(botonQuitar.dataset.indiceCombo), 1);
  actualizarPantalla();
});

columnaResumen.querySelector(".total-resumen").addEventListener("click", () => {
  if (columnaResumen.classList.contains("resumen-abierto")) {
    columnaResumen.classList.remove("resumen-abierto");
  } else {
    columnaResumen.classList.add("resumen-abierto");
  }
});

botonContinuar.addEventListener("click", () => {
  const nombresCombos = combosDelPedido.map((combo) => combo.nombre);
  let total = 0;
  let hayPersonalizado = false;
  combosDelPedido.forEach((combo) => {
    total = total + combo.precio;
    if (combo.tienePersonalizado) {
      hayPersonalizado = true;
    }
  });
  resumenDatosCliente.textContent = nombresCombos.join(" · ") + "  —  $ " + total.toLocaleString("es-AR");

  const primeraFecha = primeraFechaEntrega(hayPersonalizado);
  const primeraFechaISO = fechaLocalISO(primeraFecha.fecha);
  fechaEntrega.min = primeraFechaISO;
  const fechaVaciaOVieja = fechaEntrega.value === "" || fechaEntrega.value < primeraFechaISO;
  if (fechaVaciaOVieja) {
    fechaEntrega.value = primeraFechaISO;
  }
  let porQueEsaFecha = "";
  textoFecha.classList.remove("por-personalizados");
  if (hayPersonalizado) {
    porQueEsaFecha = "Por los personalizados, se entrega desde el " + fechaDDMMAAAA(primeraFecha.fecha) + ".";
    textoFecha.classList.add("por-personalizados");
  } else if (primeraFecha.pasoElCorte) {
    porQueEsaFecha = "Ya pasaron las 21: se entrega desde el " + fechaDDMMAAAA(primeraFecha.fecha) + ".";
  }
  textoFecha.textContent = porQueEsaFecha;

  pasoPlatos.hidden = true;
  pasoDatosCliente.hidden = false;
  window.scrollTo(0, 0);
  revisarDatosCliente();
  nombreCliente.focus();
});

pasoDatosCliente.querySelector("[data-accion='volver-a-platos']").addEventListener("click", () => {
  pasoDatosCliente.hidden = true;
  pasoPlatos.hidden = false;
});

function revisarDatosCliente() {
  const esDelivery = tipoEntrega === "Delivery";
  const mail = mailCliente.value.trim();
  const controles = [
    { falla: nombreCliente.value.trim() === "", mensaje: "Falta el nombre" },
    { falla: telefonoCliente.value.trim() === "", mensaje: "Falta el teléfono" },
    { falla: mail !== "" && !mail.includes("@"), mensaje: "El mail no es válido" },
    { falla: esDelivery && direccionCliente.value.trim() === "", mensaje: "Falta la dirección" },
    { falla: fechaEntrega.value === "" || fechaEntrega.value < fechaEntrega.min, mensaje: "Elegí una fecha desde la primera posible" },
  ];
  const primerProblema = controles.find((control) => control.falla);

  avisoDatos.classList.remove("error-pie");
  let mensaje = "";
  if (primerProblema) {
    mensaje = primerProblema.mensaje;
  }
  avisoDatos.textContent = mensaje;
  botonAceptar.disabled = Boolean(primerProblema);
}
pasoDatosCliente.addEventListener("input", revisarDatosCliente);

botonesEntrega.addEventListener("click", (evento) => {
  const botonEntrega = evento.target.closest("[data-entrega]");
  if (!botonEntrega) {
    return;
  }
  tipoEntrega = botonEntrega.dataset.entrega;
  botonesEntrega.querySelectorAll("[data-entrega]").forEach((unBoton) => {
    unBoton.classList.remove("activo");
  });
  botonEntrega.classList.add("activo");
  datosDelivery.hidden = tipoEntrega !== "Delivery";
  revisarDatosCliente();
});

botonAceptar.addEventListener("click", async () => {
  const combos = combosDelPedido.map((combo) => {
    const platos = combo.platos.map((plato) => {
      return { producto_id: plato.producto_id, cantidad: plato.cantidad, personalizado: plato.personalizado };
    });
    return { id_combo: combo.id_combo, platos: platos };
  });
  let direccion = "";
  if (tipoEntrega === "Delivery") {
    direccion = direccionCliente.value.trim();
  }
  const datosPedido = {
    combos: combos,
    cliente_nombre: nombreCliente.value.trim(),
    cliente_telefono: telefonoCliente.value.trim(),
    cliente_email: mailCliente.value.trim(),
    tipo_entrega: tipoEntrega,
    cliente_direccion: direccion,
    fecha_entrega: fechaEntrega.value,
    metodo_pago: pagoPedido.value,
    observaciones: notaPedido.value.trim(),
  };

  botonAceptar.disabled = true;
  botonAceptar.textContent = "Guardando…";
  const resultado = await guardarPedido(datosPedido);
  botonAceptar.textContent = "Aceptar pedido";
  if (!resultado.ok) {
    avisoDatos.textContent = resultado.error;
    avisoDatos.classList.add("error-pie");
    botonAceptar.disabled = false;
    return;
  }

  avisoPedidoCargado.textContent = "✓ Pedido #" + String(resultado.idPedido).padStart(3, "0") + " cargado. Ya está en Consultar Pedidos.";
  avisoPedidoCargado.hidden = false;
  pasoDatosCliente.querySelectorAll("input, textarea").forEach((casillero) => {
    casillero.value = "";
  });
  pagoPedido.selectedIndex = 0;
  botonesEntrega.querySelector("[data-entrega='Retiro en local']").click();
  pasoDatosCliente.hidden = true;
  pasoPlatos.hidden = false;
  window.scrollTo(0, 0);

  planes = await traerPlanes();
  combosDelPedido = [];
  comboEnArmado = null;
  if (planes.length > 0) {
    elegirCombo(planes[0], planes[0].combos[0]);
    return;
  }
  actualizarPantalla();
});

document.addEventListener("click", (evento) => {
  const linkDelMenu = evento.target.closest(".menu-panel a[href]");
  if (!linkDelMenu) {
    return;
  }
  const hayAlgoCargado = combosDelPedido.length > 0 || totalElegido > 0;
  if (!hayAlgoCargado) {
    return;
  }
  evento.preventDefault();
  direccionParaSalir = linkDelMenu.href;
  ventanaSalir.hidden = false;
});

ventanaSalir.querySelector("[data-accion='seguir-cargando']").addEventListener("click", () => {
  ventanaSalir.hidden = true;
});

botonSalir.addEventListener("click", () => {
  combosDelPedido = [];
  totalElegido = 0;
  window.location.href = direccionParaSalir;
});
