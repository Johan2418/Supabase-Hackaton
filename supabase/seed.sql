-- Seed fleet for the demo. Run after migrations/0001_init.sql (re-runnable).
insert into public.constellations (id, name) values
  (1, 'La Red de los Pescadores de Datos'),
  (2, 'El Cardumen Verde'),
  (3, 'La Brújula del Aprendiz'),
  (4, 'Los Faros del Malecón')
on conflict (id) do nothing;
select setval(pg_get_serial_sequence('public.constellations', 'id'),
              greatest((select max(id) from public.constellations), 1));

insert into public.boats (id, user_id, sentence, color, ai_name, description_en, fleet_id, is_seed, interest_count, horn_count) values
  ('00000000-0000-4000-8000-000000000001', null, 'Una app que conecta pescadores artesanales con restaurantes de Manta', '#ff6b35', 'El Cevichero Errante', 'A marketplace connecting artisanal fishers with local restaurants.', 1, true, 4, 2),
  ('00000000-0000-4000-8000-000000000002', null, 'Trazabilidad del atún desde el barco hasta la lata con QR', '#2ec4b6', 'La Atunera Curiosa', 'QR-based traceability for tuna from boat to can.', 1, true, 3, 1),
  ('00000000-0000-4000-8000-000000000003', null, 'Predicción de mareas con IA para lanchas pequeñas', '#3a86ff', 'El Mareógrafo Soñador', 'AI tide prediction for small fishing boats.', 1, true, 2, 0),
  ('00000000-0000-4000-8000-000000000004', null, 'Mapa colaborativo de basura en las playas de Manabí', '#06d6a0', 'La Gaviota Limpiadora', 'A collaborative map of beach litter across Manabí.', 2, true, 5, 3),
  ('00000000-0000-4000-8000-000000000005', null, 'Reciclaje de redes de pesca convertidas en mochilas', '#8ac926', 'El Pulpo Reciclador', 'Recycling old fishing nets into backpacks.', 2, true, 6, 1),
  ('00000000-0000-4000-8000-000000000006', null, 'Sensores baratos para medir la calidad del agua del mar', '#118ab2', 'La Medusa Sensata', 'Low-cost sensors to monitor seawater quality.', 2, true, 1, 0),
  ('00000000-0000-4000-8000-000000000007', null, 'Tutor de programación por WhatsApp para colegios rurales', '#ffbe0b', 'El Faro Maestro', 'A WhatsApp coding tutor for rural schools.', 3, true, 7, 4),
  ('00000000-0000-4000-8000-000000000008', null, 'Juego para aprender inglés con personajes del puerto', '#fb5607', 'La Sirena Bilingüe', 'A game to learn English with harbor-themed characters.', 3, true, 3, 2),
  ('00000000-0000-4000-8000-000000000009', null, 'Plataforma de mentorías entre devs senior y estudiantes', '#8338ec', 'El Capitán Mentor', 'A mentorship platform pairing senior devs with students.', 3, true, 2, 1),
  ('00000000-0000-4000-8000-000000000010', null, 'Reservas de tours de avistamiento de ballenas en Puerto López', '#ff006e', 'La Ballena Jorobada Feliz', 'Booking whale-watching tours in Puerto López.', 4, true, 8, 5),
  ('00000000-0000-4000-8000-000000000011', null, 'Guía turística con realidad aumentada del malecón de Manta', '#e76f51', 'El Malecón Encantado', 'An augmented reality tour guide for the Manta boardwalk.', 4, true, 4, 2),
  ('00000000-0000-4000-8000-000000000012', null, 'Pagos con QR para vendedores ambulantes de la playa', '#f4a261', 'El Heladero Digital', 'QR payments for beach street vendors.', 4, true, 2, 3),
  ('00000000-0000-4000-8000-000000000013', null, 'Bot que traduce trámites municipales a lenguaje sencillo', '#9b5de5', 'El Cangrejo Burócrata', 'A bot that explains municipal paperwork in plain language.', null, true, 1, 0),
  ('00000000-0000-4000-8000-000000000014', null, 'Alerta temprana de tsunamis por SMS para la costa', '#ef476f', 'La Ola Vigilante', 'Early tsunami alerts via SMS for coastal towns.', null, true, 3, 1)
on conflict (id) do nothing;

-- Twin links (mutual pairs)
update public.boats b set twin_id = t.twin
from (values
  ('00000000-0000-4000-8000-000000000001'::uuid, '00000000-0000-4000-8000-000000000002'::uuid),
  ('00000000-0000-4000-8000-000000000002'::uuid, '00000000-0000-4000-8000-000000000001'::uuid),
  ('00000000-0000-4000-8000-000000000004'::uuid, '00000000-0000-4000-8000-000000000005'::uuid),
  ('00000000-0000-4000-8000-000000000005'::uuid, '00000000-0000-4000-8000-000000000004'::uuid),
  ('00000000-0000-4000-8000-000000000007'::uuid, '00000000-0000-4000-8000-000000000009'::uuid),
  ('00000000-0000-4000-8000-000000000009'::uuid, '00000000-0000-4000-8000-000000000007'::uuid),
  ('00000000-0000-4000-8000-000000000010'::uuid, '00000000-0000-4000-8000-000000000011'::uuid),
  ('00000000-0000-4000-8000-000000000011'::uuid, '00000000-0000-4000-8000-000000000010'::uuid),
  ('00000000-0000-4000-8000-000000000014'::uuid, '00000000-0000-4000-8000-000000000003'::uuid)
) as t(id, twin)
where b.id = t.id;
