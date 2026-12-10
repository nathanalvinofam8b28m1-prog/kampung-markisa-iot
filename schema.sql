-- ============================================================
-- SKEMA BASIS DATA POSTGRESQL: SMART IRRIGATION KAMPUNG MARKISA
-- Database: smart_irrigation_markisa
-- ============================================================

-- 1. Tabel Konfigurasi & Status Tiap Plot Tanaman
CREATE TABLE IF NOT EXISTS plots (
    id SERIAL PRIMARY KEY,
    plot_name VARCHAR(50) NOT NULL,
    gpio_sensor INT NOT NULL,
    gpio_valve INT,
    min_moisture_threshold INT NOT NULL DEFAULT 35,
    max_moisture_threshold INT NOT NULL DEFAULT 70,
    current_moisture INT NOT NULL DEFAULT 0,
    raw_adc INT NOT NULL DEFAULT 0,
    is_valve_open BOOLEAN NOT NULL DEFAULT FALSE,
    manual_override_cmd BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tabel Status Perangkat Global (Mode AUTO/MANUAL, Pompa, Lockout)
CREATE TABLE IF NOT EXISTS device_state (
    device_id VARCHAR(50) PRIMARY KEY,
    operation_mode VARCHAR(10) NOT NULL DEFAULT 'AUTO',
    is_pump_on BOOLEAN NOT NULL DEFAULT FALSE,
    fault_lockout BOOLEAN NOT NULL DEFAULT FALSE,
    pump_manual_cmd BOOLEAN NOT NULL DEFAULT FALSE,
    last_seen TIMESTAMPTZ
);

-- 3. Tabel Log Telemetri Time-Series (Grafik Chart.js)
CREATE TABLE IF NOT EXISTS telemetry_logs (
    id BIGSERIAL PRIMARY KEY,
    device_id VARCHAR(50) NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    soil_plot_1 INT,
    soil_plot_2 INT,
    soil_plot_3 INT,
    soil_plot_4 INT,
    soil_plot_5 INT,
    is_pump_on BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_telemetry_recorded_at
ON telemetry_logs USING BTREE (recorded_at DESC);

-- 4. Tabel Riwayat Penyiraman & Kejadian Proteksi (Lockout / Timeout)
CREATE TABLE IF NOT EXISTS irrigation_events (
    id BIGSERIAL PRIMARY KEY,
    plot_id INT REFERENCES plots(id) ON DELETE CASCADE,
    trigger_mode VARCHAR(20) NOT NULL,
    start_moisture INT,
    end_moisture INT,
    status VARCHAR(30) NOT NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ
);

-- ============================================================
-- DATA AWAL (SEED DATA)
-- ============================================================

INSERT INTO device_state (device_id, operation_mode)
VALUES ('esp32-markisa-01', 'AUTO')
ON CONFLICT (device_id) DO NOTHING;

INSERT INTO plots (id, plot_name, gpio_sensor, gpio_valve, min_moisture_threshold, max_moisture_threshold)
VALUES
  (1, 'Plot 1 - Markisa Utara', 32, 16, 35, 70),
  (2, 'Plot 2 - Markisa Tengah', 33, 17, 35, 70),
  (3, 'Plot 3 - Markisa Selatan', 34, 18, 35, 70),
  (4, 'Plot 4 - Pembibitan', 35, NULL, 35, 70)
ON CONFLICT (id) DO NOTHING;