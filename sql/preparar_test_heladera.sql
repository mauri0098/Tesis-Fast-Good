-- =====================================================
-- PREPARAR EL TEST HELADERA (11/12) — deja 20 viandas de Bondiola en la heladera
--
-- Para qué: el test heladera (node tests/test_e2e.js heladera) necesita un combo de 3 o más viandas
--   con un plato que tenga viandas libres para dos pedidos. Hoy todos los platos tienen 0 en la heladera.
--   Con esto: combo 13 "10 Viandas Mantenimiento" → Bondiola (plato 6) con 20 libres (el test pide 18).
--
-- Qué hace: anota un AJUSTE de +20 en el cuaderno de la heladera y suma 20 al plato. Todo junto o nada.
-- Son datos de prueba: se van con la limpieza de la entrega (backup hecho el 11/12 en C:\Proyectos\backup-fastgood-2026-12-11).
-- Cómo usarlo: Supabase → SQL Editor → pegar todo → Run. Correrlo UNA sola vez (cada vez suma 20 más).
-- =====================================================

begin;                                                                          -- empieza: si algo falla, no queda nada a medias

insert into movimientos_viandas (id_producto, id_usuario, tipo, cantidad, motivo)   -- un renglón nuevo en el cuaderno de la heladera:
select 6,                                                                       --   el plato: 6 = Bondiola a la cacerola
       u.id,                                                                    --   quién: el primer usuario Administrador del sistema (rol 6)…
       'ajuste',                                                                --   tipo: ajuste (una de las 5 palabras que acepta la tabla)
       20,                                                                      --   entran 20 viandas
       'PRUEBA – para el test heladera (11/12)'                                 --   el motivo, para reconocerlo en Movimientos
from usuarios u                                                                 -- …se busca en usuarios…
where u.id_rol = 6                                                              -- …con rol 6…
order by u.nombre                                                               -- …ordenados por nombre…
limit 1;                                                                        -- …y se toma uno solo

update productos                                                                -- y en el plato…
set stock_heladera = stock_heladera + 20                                        -- …se suman las 20 a la heladera
where id = 6;                                                                   -- …solo a la Bondiola

commit;                                                                         -- termina: se guardan los dos cambios juntos

-- Para ver que quedó bien (tiene que decir 20):
select id, nombre, stock_heladera from productos where id = 6;                  -- el plato con su heladera
