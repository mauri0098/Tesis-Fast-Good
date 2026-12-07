-- =====================================================
-- DOS PEDIDOS DE PRUEBA PARA HACER DE ADMINISTRADOR (07/12)
--
-- QUÉ HACE: crea DOS pedidos como si hubieran entrado por la web (y el cliente avisó por WhatsApp), que se
--           ENTREGAN MAÑANA → se producen HOY → hoy aparecen en Consultar Pedidos, "📌 Pasar hoy" (como ⚠ Atrasados:
--           su producción ya es hoy, hay que pasarlos ya).
--   Con lo que hay HOY en la heladera (07/12): combo "Keto 10 viandas" (#14), D5 pollito teryaki con calabacin (10)
--   y D4 Humita (2). NO usa la Bondiola a la cacerola.
--   · PEDIDO A "PRUEBA A – Ana (WhatsApp)": NORMAL, todo de la heladera: 8 × D5 + 2 × D4 Humita.
--     Delivery, paga por Transferencia (hay que confirmar el pago antes de pasarlo a En Preparación).
--   · PEDIDO B "PRUEBA B – Bruno (WhatsApp)": 2 × D5 de la heladera (las que quedan) + 8 × D5 PERSONALIZADAS
--     (5 "sin sal" y 3 "sin ajo", que cocina la cocina). Retira en el local, paga en Efectivo.
--   Entre los dos usan las 12 viandas que hay (10 de D5 y 2 de Humita): la heladera queda en 0 de esos dos.
-- LA FECHA (sola): la entrega es MAÑANA, así se produce HOY. Si mañana es domingo o lunes (no se entrega), va al martes.
-- CÓMO LOS GUARDA: con la MISMA función de la base que usa la web (crear_pedido_combos): controla todo y guarda
--           todo junto o nada, calcula el total con los precios de la base y descuenta la heladera.
-- A NOMBRE DE: "Consumidor Final" (como los pedidos de la web sin login). Quedan en estado 1 "Registrado".
-- SALIDA: una fila con la fecha de entrega y el resultado de cada pedido: { "ok": true, "id_pedido": 270, ... }
--         Si uno dice "ok": false (ej: "No quedan suficientes viandas…"), ese no se guardó.
--
-- Solo AGREGA pedidos: no borra ni cambia nada más. Si los anulás, las viandas vuelven a la heladera.
-- Cómo usarlo: Supabase → SQL Editor → pegá todo el archivo → "Run".
-- =====================================================

with hoy as (                                                        -- 0. hoy, en Argentina
  select (now() at time zone 'America/Argentina/Cordoba')::date as dia
),
entrega as (                                                         --    la entrega: mañana (si es domingo o lunes, el martes)
  select case extract(dow from h.dia + 1)                            --    qué día es mañana (0 = domingo … 6 = sábado)
           when 0 then h.dia + 2                                     --    mañana domingo → el martes
           when 1 then h.dia + 1                                     --    mañana lunes → el martes
           else h.dia + 1                                            --    si no, mañana
         end as dia
  from hoy h
)
select
  (select dia from entrega) as fecha_entrega,                        -- la fecha que se usó

  crear_pedido_combos(                                               -- PEDIDO A: normal, todo de la heladera
    'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,                    --   "Consumidor Final"
    'PRUEBA A – Ana (WhatsApp)',                                     --   el nombre del cliente
    'Av. Colón 1250',                                                --   dirección (Delivery)
    '3515551234',                                                    --   teléfono de mentira
    '',                                                              --   sin email
    (select dia from entrega),                                       --   entrega mañana (se produce hoy)
    'Transferencia',                                                 --   paga por transferencia
    'Delivery',                                                      --   se lo llevan
    null,                                                            --   sin barrio
    'Pedido de prueba A: normal',                                    --   observaciones
    '[{"id_combo": 14, "platos": [
        {"producto_id": 19, "cantidad": 8, "personalizado": null},
        {"producto_id": 18, "cantidad": 2, "personalizado": null}
     ]}]'::jsonb                                                     --   Keto x10: 8 D5 + 2 Humita, de la heladera
  ) as pedido_a,

  crear_pedido_combos(                                               -- PEDIDO B: 2 de la heladera + 8 personalizadas
    'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,                    --   "Consumidor Final"
    'PRUEBA B – Bruno (WhatsApp)',                                   --   el nombre del cliente
    '',                                                              --   sin dirección (retira)
    '3515559876',                                                    --   teléfono de mentira
    '',                                                              --   sin email
    (select dia from entrega),                                       --   entrega mañana (se produce hoy)
    'Efectivo',                                                      --   paga en efectivo
    'Retiro en local',                                               --   retira en el local
    null,                                                            --   sin barrio
    'Pedido de prueba B: con personalizados',                        --   observaciones
    '[{"id_combo": 14, "platos": [
        {"producto_id": 19, "cantidad": 2, "personalizado": null},
        {"producto_id": 19, "cantidad": 5, "personalizado": "sin sal"},
        {"producto_id": 19, "cantidad": 3, "personalizado": "sin ajo"}
     ]}]'::jsonb                                                     --   Keto x10: 2 D5 de heladera + 5 "sin sal" + 3 "sin ajo"
  ) as pedido_b;
