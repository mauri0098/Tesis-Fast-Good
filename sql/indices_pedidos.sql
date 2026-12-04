-- =====================================================
-- ÍNDICES DE PEDIDOS (02/12) — para que Consultar Pedidos, Cocina y Envíos sigan rápidos con muchos pedidos
--
-- Un índice es como el índice de un libro: la base encuentra las filas sin leer la tabla entera.
-- En Postgres (Supabase), una relación entre tablas (clave foránea) NO crea un índice sola: por eso se agregan acá.
--
-- Reglas:
--   - Solo AGREGA índices: no cambia, no borra y no renombra ningún dato ni ninguna columna.
--   - "if not exists": si ya existe, no hace nada. Se puede correr las veces que quieras.
--
-- Cómo usarlo: Supabase → SQL Editor → pegá todo el archivo → "Run".
-- =====================================================

create index if not exists idx_pedido_detalles_pedido   -- un índice nuevo (si no existe)…
  on pedido_detalles (id_pedido);                       -- …para encontrar rápido los platos de cada pedido

create index if not exists idx_pedido_combos_pedido     -- un índice nuevo (si no existe)…
  on pedido_combos (id_pedido);                         -- …para encontrar rápido los combos de cada pedido

create index if not exists idx_pedidos_estado           -- un índice nuevo (si no existe)…
  on pedidos (id_estado);                               -- …para buscar por estado ("Pasar hoy", Cocina, Envíos)

-- Para comprobar que quedaron (solo lee): tienen que aparecer los 3 nombres de arriba
select indexname, tablename                             -- el nombre del índice y su tabla…
from pg_indexes                                         -- …de la lista de índices de la base…
where indexname in ('idx_pedido_detalles_pedido',       -- …solo los 3 de este archivo
                    'idx_pedido_combos_pedido',
                    'idx_pedidos_estado');
