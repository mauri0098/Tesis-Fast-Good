-- =====================================================
-- PRUEBA 2 DE 2 (07/12): CUATRO PEDIDOS DE CLIENTES TODOS PERSONALIZADOS, para ver la pantalla de
-- PEDIDOS DE CLIENTES de Cocina como la va a ver el cocinero un día normal.
--
-- CON LO QUE HAY HOY (07/12): la heladera está en 0, así que TODOS los platos son personalizados: no salen de la
--           heladera, los cocina la cocina. No hace falta haber tocado "Hecho" en Producción.
--
-- QUÉ HACE: crea 4 pedidos (cada uno 1 combo de 10), con 2 personalizaciones distintas por pedido:
--   · PRUEBA D – Lucía:  Keto x10 → 6 D5 "sin sal" + 4 D5 "sin ajo"
--   · PRUEBA E – Martín: Mantenimiento x10 → 10 Bondiola "sin cebolla"
--   · PRUEBA F – Sofía:  Keto x10 → 9 D5 "sin ajo" + 1 Humita "sin sal"
--   · PRUEBA G – Diego:  Keto x10 → 7 D5 "poco picante" + 3 D5 "sin sal"
--   A la cocina le quedan 40 viandas en 4 pedidos (7 renglones).
--   Insumos: 29 D5 × 180 g = 5.220 g de pollo (hay 133.800) · 10 Bondiola × 200 g = 2.000 g de carne (hay 9.000;
--   con los 10 de Producción son 4.000) · 1 Humita = 320 g de calabacín (hay 1.120; con las 2 de Producción son 960).
--   Alcanza todo, también si antes tocás "Hecho" en Producción.
-- LA FECHA (sola): la entrega es MAÑANA, así se produce HOY. Si mañana es domingo o lunes, el martes.
-- PAGAN EN EFECTIVO: así se pueden pasar a "En Preparación" sin confirmar una transferencia.
--
-- DESPUÉS DE CORRERLO: Consultar Pedidos → pasá cada uno a "En Preparación" → entrá como Marta → Cocina →
--   Pedidos de clientes: tienen que aparecer los 4 pedidos con sus 7 renglones.
--
-- CÓMO LOS GUARDA: con la MISMA función de la base que usa la web (crear_pedido_combos): controla todo, calcula el
--           total con los precios de la base y descuenta la heladera. A nombre de "Consumidor Final", estado 1.
-- Solo AGREGA pedidos: no borra ni cambia nada más. Si los anulás, no vuelve nada a la heladera (no salió de ahí).
-- Cómo usarlo: Supabase → SQL Editor → pegá todo el archivo → "Run".
-- SALIDA: una fila con la fecha y el resultado de cada pedido: { "ok": true, "id_pedido": 275, ... }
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

  crear_pedido_combos(                                               -- PEDIDO D: Lucía
    'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,                    --   "Consumidor Final"
    'PRUEBA D – Lucía',                                              --   el nombre del cliente
    'Bv. San Juan 540',                                              --   dirección (Delivery)
    '3515550101',                                                    --   teléfono de mentira
    '',                                                              --   sin email
    (select dia from entrega),                                       --   entrega mañana
    'Efectivo',                                                      --   paga en efectivo
    'Delivery',                                                      --   se lo llevan
    null,                                                            --   sin barrio
    'Pedido de prueba D',                                            --   observaciones
    '[{"id_combo": 14, "platos": [
        {"producto_id": 19, "cantidad": 6, "personalizado": "sin sal"},
        {"producto_id": 19, "cantidad": 4, "personalizado": "sin ajo"}
     ]}]'::jsonb                                                     --   Keto x10: 6 D5 "sin sal" + 4 "sin ajo"
  ) as pedido_d,

  crear_pedido_combos(                                               -- PEDIDO E: Martín
    'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,                    --   "Consumidor Final"
    'PRUEBA E – Martín',                                             --   el nombre del cliente
    '',                                                              --   sin dirección (retira)
    '3515550202',                                                    --   teléfono de mentira
    '',                                                              --   sin email
    (select dia from entrega),                                       --   entrega mañana
    'Efectivo',                                                      --   paga en efectivo
    'Retiro en local',                                               --   retira en el local
    null,                                                            --   sin barrio
    'Pedido de prueba E',                                            --   observaciones
    '[{"id_combo": 13, "platos": [
        {"producto_id": 6, "cantidad": 10, "personalizado": "sin cebolla"}
     ]}]'::jsonb                                                     --   Mantenimiento x10: 10 Bondiola "sin cebolla"
  ) as pedido_e,

  crear_pedido_combos(                                               -- PEDIDO F: Sofía
    'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,                    --   "Consumidor Final"
    'PRUEBA F – Sofía',                                              --   el nombre del cliente
    'Av. Vélez Sarsfield 1800',                                      --   dirección (Delivery)
    '3515550303',                                                    --   teléfono de mentira
    '',                                                              --   sin email
    (select dia from entrega),                                       --   entrega mañana
    'Efectivo',                                                      --   paga en efectivo
    'Delivery',                                                      --   se lo llevan
    null,                                                            --   sin barrio
    'Pedido de prueba F',                                            --   observaciones
    '[{"id_combo": 14, "platos": [
        {"producto_id": 19, "cantidad": 9, "personalizado": "sin ajo"},
        {"producto_id": 18, "cantidad": 1, "personalizado": "sin sal"}
     ]}]'::jsonb                                                     --   Keto x10: 9 D5 "sin ajo" + 1 Humita "sin sal"
  ) as pedido_f,

  crear_pedido_combos(                                               -- PEDIDO G: Diego
    'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,                    --   "Consumidor Final"
    'PRUEBA G – Diego',                                              --   el nombre del cliente
    '',                                                              --   sin dirección (retira)
    '3515550404',                                                    --   teléfono de mentira
    '',                                                              --   sin email
    (select dia from entrega),                                       --   entrega mañana
    'Efectivo',                                                      --   paga en efectivo
    'Retiro en local',                                               --   retira en el local
    null,                                                            --   sin barrio
    'Pedido de prueba G',                                            --   observaciones
    '[{"id_combo": 14, "platos": [
        {"producto_id": 19, "cantidad": 7, "personalizado": "poco picante"},
        {"producto_id": 19, "cantidad": 3, "personalizado": "sin sal"}
     ]}]'::jsonb                                                     --   Keto x10: 7 D5 "poco picante" + 3 "sin sal"
  ) as pedido_g;
