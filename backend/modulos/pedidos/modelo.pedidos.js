// ============================================================================
// modelo.pedidos.js — las consultas a la base del módulo PEDIDOS.
// QUÉ VA: SOLO supabase.from / supabase.rpc / supabase.storage. Devuelve { data, error }.
// QUÉ NO VA: req, res, códigos (400, 500…) ni mensajes para el usuario.
// COMPARTIDO: cambiarEstadoPedido (la pide cocina), cuando se mude.
// Funciones:
//   crearPedidoCombosBD → guarda un pedido de combos con la función de la base (todo o nada)
// (La lista de planes de Cargar pedido usa traerCombosBD de modelo.catalogo.js: es la misma consulta que la tienda.)
// ============================================================================

const supabase = require('../../config/supabaseClient');

// crearPedidoCombosBD → guarda el pedido con la función de la base (la misma que usa la tienda): todo o nada.
// La base controla los combos, calcula el total con SUS precios y descuenta la heladera.
// ENTRADA: datos { idUsuario, clienteNombre, clienteDireccion, clienteTelefono, clienteEmail, fechaEntrega,
//          metodoPago, tipoEntrega, observaciones, combos }
// SALIDA: { data: { ok: true, id_pedido: 82, total: 149000, combos: […] } o { ok: false, error: "No quedan…" }, error }
async function crearPedidoCombosBD(datos) {
  return await supabase.rpc('crear_pedido_combos', {
    p_id_usuario: datos.idUsuario,
    p_cliente_nombre: datos.clienteNombre,
    p_cliente_direccion: datos.clienteDireccion,
    p_cliente_telefono: datos.clienteTelefono,
    p_cliente_email: datos.clienteEmail,
    p_fecha_entrega: datos.fechaEntrega,
    p_metodo_pago: datos.metodoPago,
    p_tipo_entrega: datos.tipoEntrega,
    p_barrio_id: null,                                   // sin barrios
    p_observaciones: datos.observaciones,
    p_combos: datos.combos,
  });
}

module.exports = { crearPedidoCombosBD };
