CREATE TABLE IF NOT EXISTS users(
 id SERIAL PRIMARY KEY, name TEXT NOT NULL, username TEXT UNIQUE, email TEXT NOT NULL UNIQUE, phone TEXT,
 password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('admin','field_officer')),
 assigned_district TEXT, is_active BOOLEAN NOT NULL DEFAULT true, must_change_password BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS farmers(
 id SERIAL PRIMARY KEY, farmer_code TEXT UNIQUE, name TEXT NOT NULL, father_name TEXT, phone TEXT, address TEXT,
 village TEXT, district TEXT, state TEXT, signature_path TEXT,
 field_officer_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS plots(
 id SERIAL PRIMARY KEY, farmer_id INT NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
 survey_number TEXT NOT NULL, area_acres NUMERIC(10,3) NOT NULL CHECK(area_acres>0), boundary_geojson JSONB NOT NULL,
 created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_farmers_officer ON farmers(field_officer_id);
CREATE INDEX IF NOT EXISTS idx_farmers_district ON farmers(district);
CREATE INDEX IF NOT EXISTS idx_farmers_name ON farmers(lower(name));
CREATE INDEX IF NOT EXISTS idx_plots_farmer ON plots(farmer_id);
CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY);
