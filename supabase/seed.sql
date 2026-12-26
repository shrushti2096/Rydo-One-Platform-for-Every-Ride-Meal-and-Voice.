-- seed.sql
-- Sample seed data for Smart Hostel (buses, stops, and dishes).
-- Run after applying migrations/001_tables.sql (adjust table/column names if needed).

-- Sample buses / routes
insert into public.bus_routes (code, name, capacity, active) values
  ('BUS-1', 'Hostel Gate - Main Campus Loop', 45, true),
  ('BUS-2', 'North Block - Engineering Block Express', 40, true),
  ('BUS-3', 'South Hostel - Library & Labs Shuttle', 35, true)
on conflict (code) do nothing;

-- Sample bus stops
insert into public.bus_stops (route_code, stop_order, name, latitude, longitude) values
  ('BUS-1', 1, 'Main Hostel Gate', 12.97160, 77.59460),
  ('BUS-1', 2, 'Sports Complex', 12.97280, 77.59610),
  ('BUS-1', 3, 'Academic Block A', 12.97420, 77.59800),
  ('BUS-1', 4, 'Central Library', 12.97510, 77.59940),
  ('BUS-2', 1, 'North Block Hostel', 12.97810, 77.59240),
  ('BUS-2', 2, 'Hostel Canteen Junction', 12.97650, 77.59490),
  ('BUS-2', 3, 'Engineering Block', 12.97480, 77.59730),
  ('BUS-3', 1, 'South Hostel Plaza', 12.96890, 77.59520),
  ('BUS-3', 2, 'Medical Center', 12.97040, 77.59680),
  ('BUS-3', 3, 'Science Labs', 12.97210, 77.59890)
on conflict (route_code, stop_order) do nothing;

-- Sample mess dishes
insert into public.dishes (name, meal_type, is_veg, active) values
  ('Masala Dosa with Sambar', 'breakfast', true, true),
  ('Aloo Paratha with Curd', 'breakfast', true, true),
  ('Poha and Boiled Eggs', 'breakfast', false, true),
  ('Idli Vada Combo', 'breakfast', true, true),
  ('Paneer Butter Masala & Roti', 'lunch', true, true),
  ('Rajma Chawal', 'lunch', true, true),
  ('Chicken Curry & Jeera Rice', 'lunch', false, true),
  ('Dal Tadka & Mixed Veg', 'lunch', true, true),
  ('Samosa and Masala Chai', 'snacks', true, true),
  ('Veg Puff and Filter Coffee', 'snacks', true, true),
  ('Veg Biryani with Raita', 'dinner', true, true),
  ('Chole Bhature', 'dinner', true, true),
  ('Egg Fried Rice & Manchurian', 'dinner', false, true),
  ('Chapati & Kadai Paneer', 'dinner', true, true)
on conflict (name) do nothing;
