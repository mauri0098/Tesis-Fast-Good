-- =====================================================
-- PRUEBA 1 DE 2 (07/12): CUATRO PEDIDOS A COCINA ("Pedir a cocina"), para ver la pantalla de PRODUCCIÓN de Cocina.
--
-- QUÉ HACE: crea 4 pedidos a cocina, como si los hubiera hecho Mauricio desde "Pedir a cocina":
--   · #1 para HOY:    20 × D5 pollito teryaki con calabacin     (usa 20 × 180 g = 3.600 g de pollo)
--   · #2 para HOY:    10 × SG1 Bondiola a la cacerola           (usa 10 × 200 g = 2.000 g de carne)
--   · #3 para HOY:     2 × D4 Humita                            (usa  2 × 320 g =   640 g de calabacín)
--   · #4 para MAÑANA: 10 × D5 pollito teryaki con calabacin     (usa 1.800 g de pollo; queda pendiente para mañana)
-- ALCANZA: hoy hay 15.000 g de pollo, 9.000 g de carne y 1.120 g de calabacín. No queda nada en negativo.
--
-- DESPUÉS DE CORRERLO: entrá como Marta (cocinera) → Cocina → Producción. Tocá "Hecho" en los 3 de HOY:
--   así la heladera queda con 20 D5, 10 Bondiola y 2 Humita. Recién ahí corré sql/prueba_2_pedidos_personalizados.sql
--   (los pedidos de clientes sacan esas viandas de la heladera; si la heladera está vacía, no se guardan).
--
-- CÓMO LO GUARDA: con la MISMA función de la base que usa "Pedir a cocina" (crear_orden_produccion): todo junto o nada.
-- Solo AGREGA pedidos a cocina: no borra ni cambia nada más.
-- Cómo usarlo: Supabase → SQL Editor → pegá todo el archivo → "Run".
-- SALIDA: una fila con el resultado de cada uno: { "ok": true, "id_orden": 15 }
-- =====================================================

with hoy as (                                                        -- hoy, en Argentina
  select (now() at time zone 'America/Argentina/Buenos_Aires')::date as dia
)
select
  crear_orden_produccion(                                            -- #1: 20 D5 para hoy
    'b60caf78-e5b4-4954-8073-17c15c618a09'::uuid,                    --   lo pide Mauricio (administrador)
    (select dia from hoy),                                           --   para hoy
    '[{"id_producto": 19, "cantidad": 20}]'::jsonb                   --   20 × D5 pollito teryaki
  ) as orden_1_d5_hoy,

  crear_orden_produccion(                                            -- #2: 10 Bondiola para hoy
    'b60caf78-e5b4-4954-8073-17c15c618a09'::uuid,                    --   lo pide Mauricio
    (select dia from hoy),                                           --   para hoy
    '[{"id_producto": 6, "cantidad": 10}]'::jsonb                    --   10 × SG1 Bondiola a la cacerola
  ) as orden_2_bondiola_hoy,

  crear_orden_produccion(                                            -- #3: 2 Humita para hoy
    'b60caf78-e5b4-4954-8073-17c15c618a09'::uuid,                    --   lo pide Mauricio
    (select dia from hoy),                                           --   para hoy
    '[{"id_producto": 18, "cantidad": 2}]'::jsonb                    --   2 × D4 Humita
  ) as orden_3_humita_hoy,

  crear_orden_produccion(                                            -- #4: 10 D5 para mañana (queda pendiente)
    'b60caf78-e5b4-4954-8073-17c15c618a09'::uuid,                    --   lo pide Mauricio
    (select dia + 1 from hoy),                                       --   para mañana
    '[{"id_producto": 19, "cantidad": 10}]'::jsonb                   --   10 × D5 pollito teryaki
  ) as orden_4_d5_manana;
