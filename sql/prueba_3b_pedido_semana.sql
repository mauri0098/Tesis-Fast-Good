-- =====================================================
-- PRUEBA 3B (09/12): "EL PEDIDO DE LA SEMANA" de un cliente: UN pedido con 3 COMBOS y un par de personalizados,
-- para ver cómo lo ve el cocinero en Cocina → Pedidos de clientes.
--
-- ANTES: corré sql/prueba_3a_producir_para_semana.sql y tocá "Hecho" en Producción (la heladera tiene que tener
--        17 D5 y 10 Bondiola). Si no, dice "No quedan suficientes viandas…" y no se guarda nada.
--
-- QUÉ HACE: crea el pedido "PRUEBA H – Tomás (semana)", 30 viandas en 3 combos:
--   · Combo 1 "Keto 10 viandas":          8 D5 de heladera + 2 D5 "sin sal"           ← personalizado
--   · Combo 2 "Keto 10 viandas":          9 D5 de heladera + 1 Humita "sin cebolla"   ← personalizado
--   · Combo 3 "10 Viandas Mantenimiento": 10 Bondiola de heladera
--   La cocina cocina SOLO 3 viandas (2 renglones): 2 D5 "sin sal" y 1 Humita "sin cebolla". Las otras 27 van al Armado.
-- INSUMOS de los personalizados: 2 × 180 g = 360 g de pollo (hay 128.760) · 1 Humita = 320 g de calabacín (hay 480).
-- LA FECHA (sola): la entrega es MAÑANA, así se produce HOY. Si mañana es domingo o lunes, el martes.
-- Paga en Efectivo y es Delivery: se puede pasar a "En Preparación" sin confirmar una transferencia.
--
-- DESPUÉS: Consultar Pedidos → pasalo a "En Preparación" → entrá como Marta → Cocina → Pedidos de clientes.
--          Cuando Marta marque los 2 platos "✓ Cocinado", pasa a Por armar con sus 30 viandas.
-- CÓMO LO GUARDA: con la misma función de la web (crear_pedido_combos): controla todo, calcula el total con los precios
--          de la base y descuenta la heladera, todo junto o nada. A nombre de "Consumidor Final", estado 1.
-- Solo AGREGA: no borra ni cambia nada más. Si lo anulás, las 27 viandas de heladera vuelven a la heladera.
-- Cómo usarlo: Supabase → SQL Editor → pegá todo el archivo → "Run".
-- SALIDA: la fecha de entrega y { "ok": true, "id_pedido": 280, ... }
-- =====================================================

with hoy as (                                                        -- hoy, en Argentina
  select (now() at time zone 'America/Argentina/Cordoba')::date as dia
),
entrega as (                                                         -- la entrega: mañana (si es domingo o lunes, el martes)
  select case extract(dow from h.dia + 1)                            -- qué día es mañana (0 = domingo … 6 = sábado)
           when 0 then h.dia + 2                                     -- mañana domingo → el martes
           when 1 then h.dia + 1                                     -- mañana lunes → el martes
           else h.dia + 1                                            -- si no, mañana
         end as dia
  from hoy h
)
select
  (select dia from entrega) as fecha_entrega,                        -- la fecha que se usó
  crear_pedido_combos(                                               -- se crea el pedido:
    'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,                    --   "Consumidor Final"
    'PRUEBA H – Tomás (semana)',                                     --   el nombre del cliente
    'Obispo Trejo 950',                                              --   dirección (Delivery)
    '3515550808',                                                    --   teléfono de mentira
    '',                                                              --   sin email
    (select dia from entrega),                                       --   entrega mañana
    'Efectivo',                                                      --   paga en efectivo
    'Delivery',                                                      --   se lo llevan
    null,                                                            --   sin barrio
    'Pedido de prueba H: el de la semana',                           --   observaciones
    '[
       {"id_combo": 14, "platos": [
         {"producto_id": 19, "cantidad": 8, "personalizado": null},
         {"producto_id": 19, "cantidad": 2, "personalizado": "sin sal"}
       ]},
       {"id_combo": 14, "platos": [
         {"producto_id": 19, "cantidad": 9, "personalizado": null},
         {"producto_id": 18, "cantidad": 1, "personalizado": "sin cebolla"}
       ]},
       {"id_combo": 13, "platos": [
         {"producto_id": 6, "cantidad": 10, "personalizado": null}
       ]}
     ]'::jsonb                                                       --   los 3 combos (30 viandas)
  ) as resultado;
