-- =====================================================
-- PEDIDO DE PRUEBA "SIN STOCK" (07/12): para ver que al cocinar sin insumos suficientes el pedido pasa IGUAL,
-- el insumo queda en NEGATIVO y la cocina avisa.
--
-- QUÉ HACE: crea UN pedido "PRUEBA C – Carla (WhatsApp)" con 9 combos "Keto 10 viandas" (#14) = 90 viandas de
--           D5 pollito teryaki con calabacin (#19), TODAS personalizadas "sin sal" (las cocina la cocina: no usan la
--           heladera, así que no hace falta tener viandas).
-- POR QUÉ 90: la receta del D5 usa 180 g de pollo por vianda. Hoy (07/12) hay 14.760 g de pollo → alcanza para 82.
--           90 × 180 g = 16.200 g → al cocinarlas faltan 1.440 g → el pollo queda en −1.440 g y sale el aviso.
--           (Si cargaste una compra de pollo después, puede que alcance: entonces no queda en negativo.)
-- LA FECHA (sola): la entrega es MAÑANA, así se produce HOY y Marta lo ve hoy. Si mañana es domingo o lunes, el martes.
-- CÓMO LO GUARDA: con la MISMA función de la base que usa la web (crear_pedido_combos). Queda en estado 1 "Registrado",
--           a nombre de "Consumidor Final". Paga por Transferencia, retira en el local.
--
-- ANTES: tiene que estar corrida sql/insumos_pedido_negativo.sql (si no, el último "✓ Cocinado" se frena con
--        "Stock insuficiente de pollo" y el plato no se marca).
-- Solo AGREGA un pedido: no borra ni cambia nada más. Si lo anulás, no vuelve nada a la heladera (no salió de ahí).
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
),
combos_json as (                                                     -- 1. los 9 combos, cada uno con 10 D5 "sin sal"
  select jsonb_agg(
           jsonb_build_object(
             'id_combo', 14,                                         --    Keto 10 viandas
             'platos', jsonb_build_array(jsonb_build_object(
               'producto_id', 19,                                    --    D5 pollito teryaki con calabacin
               'cantidad', 10,                                       --    las 10 viandas del combo
               'personalizado', 'sin sal'))                          --    personalizadas: las cocina la cocina
           )
         ) as lista
  from generate_series(1, 9) as n(numero_combo)                      --    9 combos = 90 viandas
)
select (select dia from entrega) as fecha_entrega,                   -- la fecha que se usó
       crear_pedido_combos(                                          -- se crea el pedido:
         'b344f2e8-cd3c-42af-953c-7d97cada6c63'::uuid,               --   "Consumidor Final"
         'PRUEBA C – Carla (WhatsApp)',                              --   el nombre del cliente
         '',                                                         --   sin dirección (retira)
         '3515550000',                                               --   teléfono de mentira
         '',                                                         --   sin email
         (select dia from entrega),                                  --   entrega mañana (se produce hoy)
         'Transferencia',                                            --   paga por transferencia
         'Retiro en local',                                          --   retira en el local
         null,                                                       --   sin barrio
         'Pedido de prueba C: sin stock de pollo',                   --   observaciones
         (select lista from combos_json)                             --   los 9 combos
       ) as resultado;
