// ============================================================================
// rutas.pedidos.js — las direcciones del módulo PEDIDOS (pantallas: Cargar pedido, ConsultarPedidos.html y la web).
// QUÉ VA: la dirección ENTERA, la seguridad (requireAuth, requireRol, límites) y qué función del controlador la atiende.
//         Una línea por ruta. Ej: router.get('/api/insumos', requireAuth, requireRol(6, 5, 1), controlador.listarInsumos);
// QUÉ NO VA: ni un if, ni supabase, ni req.body.
// Las fijas (ej: /pendientes) van ANTES que las de parámetro (ej: /:id).
// Ya están (Cargar pedido, nuevas):
//   GET  /api/panel/planes-con-combos
//   POST /api/panel/pedidos-combos
// Las 7 que faltan mudar (hoy en server.js):
//   POST /api/pedidos
//   POST /api/pedidos-combos
//   GET /api/pedidos
//   GET /api/pedidos/:id/verificar-stock
//   PUT /api/pedidos/:pedidoId/estado
//   POST /api/pedidos/:id/anular
//   GET /api/estados
// ============================================================================

const express = require('express');
const router = express.Router();
const { requireAuth, requireRol } = require('../../middlewares/auth');
const controlador = require('./controlador.pedidos');

router.get('/api/panel/planes-con-combos', requireAuth, requireRol(6, 5, 1), controlador.listarPlanesConCombos);   // los planes con sus combos y la heladera real (Cargar pedido)
router.post('/api/panel/pedidos-combos', requireAuth, requireRol(6, 5, 1), controlador.crearPedidoPanel);          // guarda un pedido de WhatsApp o del local

module.exports = router;
