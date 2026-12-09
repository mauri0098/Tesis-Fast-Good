-- =====================================================
-- PRUEBA 3A (09/12): UN PEDIDO A COCINA para llenar la heladera antes del "pedido de la semana" (prueba_3b).
--
-- POR QUÉ: hoy en la heladera hay 0 D5 y 2 Bondiola. El pedido de la semana saca de la heladera 17 D5 y 10 Bondiola.
-- QUÉ HACE: crea 1 pedido a cocina para HOY (lo pide Mauricio): 17 × D5 pollito teryaki + 8 × SG1 Bondiola.
-- INSUMOS: 17 × 180 g = 3.060 g de pollo (hay 128.760) · 8 × 200 g = 1.600 g de carne (hay 6.600). Alcanza.
--
-- DESPUÉS: Cocina → Producción → tocá "Hecho" en los dos platos. La heladera queda con 17 D5 y 10 Bondiola.
--          Recién ahí corré sql/prueba_3b_pedido_semana.sql.
-- CÓMO LO GUARDA: con la misma función de "Pedir a cocina" (crear_orden_produccion): todo junto o nada.
-- Solo AGREGA: no borra ni cambia nada más.
-- Cómo usarlo: Supabase → SQL Editor → pegá todo el archivo → "Run".
-- SALIDA: { "ok": true, "id_orden": 62 }
-- =====================================================

select crear_orden_produccion(                                       -- "Pedir a cocina":
  'b60caf78-e5b4-4954-8073-17c15c618a09'::uuid,                      --   lo pide Mauricio (administrador)
  (now() at time zone 'America/Argentina/Buenos_Aires')::date,       --   para hoy
  '[{"id_producto": 19, "cantidad": 17},
    {"id_producto": 6,  "cantidad": 8}]'::jsonb                      --   17 D5 pollito teryaki + 8 Bondiola
) as resultado;
