require('dotenv').config();
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const path = require('path');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;
const DEVICE_ID = 'esp32-markisa-01';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const rootAssetsDir = path.join(__dirname, 'assets');
const publicAssetsDir = path.join(__dirname, 'public', 'assets');

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Mount folder /assets agar foto depan.jpeg, kebun.jpg, dan jalan.jpg bisa diakses dari public/index.html
if (fs.existsSync(rootAssetsDir)) {
  app.use('/assets', express.static(rootAssetsDir));
}
if (fs.existsSync(publicAssetsDir)) {
  app.use('/assets', express.static(publicAssetsDir));
}

app.post('/api/telemetry', async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      device_id = DEVICE_ID,
      mode = 'AUTO',
      pump_running = false,
      lockout = false,
      threshold_min,
      threshold_max,
      soil_sensors = [],
      valves = [],
    } = req.body;

    await client.query('BEGIN');

    await client.query(
      `INSERT INTO device_state (device_id, operation_mode, is_pump_on, fault_lockout, last_seen)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (device_id) DO UPDATE SET
         operation_mode = COALESCE(EXCLUDED.operation_mode, device_state.operation_mode),
         is_pump_on = EXCLUDED.is_pump_on,
         fault_lockout = EXCLUDED.fault_lockout,
         last_seen = NOW()`,
      [device_id, mode, Boolean(pump_running), Boolean(lockout)]
    );

    const moistureByPlot = [null, null, null];
    for (const s of soil_sensors) {
      const idx = Number(s.sensor_id);
      if (idx >= 1 && idx <= 3) {
        moistureByPlot[idx - 1] = Number(s.moisture_pct);
      }

      const valveMatch = valves.find((v) => Number(v.valve_id) === idx);
      const isOpen = valveMatch ? Boolean(valveMatch.is_open) : false;

      await client.query(
        `UPDATE plots
         SET current_moisture = $1,
             raw_adc = $2,
             is_valve_open = $3,
             min_moisture_threshold = COALESCE($4, min_moisture_threshold),
             max_moisture_threshold = COALESCE($5, max_moisture_threshold),
             updated_at = NOW()
         WHERE id = $6`,
        [
          Number(s.moisture_pct ?? 0),
          Number(s.raw ?? 0),
          isOpen,
          threshold_min ?? null,
          threshold_max ?? null,
          idx,
        ]
      );
    }

    await client.query(
      `INSERT INTO telemetry_logs
         (device_id, soil_plot_1, soil_plot_2, soil_plot_3, is_pump_on)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        device_id,
        moistureByPlot[0],
        moistureByPlot[1],
        moistureByPlot[2],
        Boolean(pump_running),
      ]
    );

    await client.query('COMMIT');
    res.json({ ok: true, message: 'Telemetri tersimpan' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error POST /api/telemetry:', err.message);
    res.status(500).json({ ok: false, error: 'Gagal menyimpan telemetri' });
  } finally {
    client.release();
  }
});

app.get('/api/commands', async (req, res) => {
  try {
    const deviceId = req.query.device_id || DEVICE_ID;
    const devRes = await pool.query(
      'SELECT * FROM device_state WHERE device_id = $1',
      [deviceId]
    );
    const plotsRes = await pool.query(
      'SELECT id, gpio_valve, min_moisture_threshold, max_moisture_threshold, manual_override_cmd FROM plots ORDER BY id ASC'
    );

    const dev = devRes.rows[0] || {
      operation_mode: 'AUTO',
      fault_lockout: false,
      pump_manual_cmd: false,
    };

    const valvePlots = plotsRes.rows.filter((p) => p.gpio_valve !== null);
    const valveCmds = valvePlots.map((p) => Boolean(p.manual_override_cmd));

    const firstPlot = plotsRes.rows[0] || {
      min_moisture_threshold: 35,
      max_moisture_threshold: 70,
    };

    res.json({
      mode: dev.operation_mode,
      threshold_min: firstPlot.min_moisture_threshold,
      threshold_max: firstPlot.max_moisture_threshold,
      pump_on: Boolean(dev.pump_manual_cmd),
      valves: valveCmds,
      reset_lockout: !Boolean(dev.fault_lockout),
    });
  } catch (err) {
    console.error('Error GET /api/commands:', err.message);
    res.status(500).json({ ok: false, error: 'Gagal mengambil perintah' });
  }
});

app.get('/api/dashboard', async (req, res) => {
  try {
    const devRes = await pool.query(
      'SELECT * FROM device_state WHERE device_id = $1',
      [DEVICE_ID]
    );
    const plotsRes = await pool.query('SELECT * FROM plots ORDER BY id ASC');
    const logsRes = await pool.query(
      `SELECT id, recorded_at, soil_plot_1, soil_plot_2, soil_plot_3, is_pump_on
       FROM telemetry_logs
       WHERE device_id = $1
       ORDER BY recorded_at DESC
       LIMIT 30`,
      [DEVICE_ID]
    );

    res.json({
      device: devRes.rows[0] || null,
      plots: plotsRes.rows,
      logs: logsRes.rows.reverse(),
    });
  } catch (err) {
    console.error('Error GET /api/dashboard:', err.message);
    res.status(500).json({ ok: false, error: 'Gagal memuat data dashboard' });
  }
});

app.post('/api/config', async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      operation_mode,
      min_moisture_threshold,
      max_moisture_threshold,
      pump_manual_cmd,
      reset_lockout,
      plot_overrides = [],
    } = req.body;

    await client.query('BEGIN');

    if (operation_mode) {
      await client.query(
        'UPDATE device_state SET operation_mode = $1 WHERE device_id = $2',
        [operation_mode, DEVICE_ID]
      );
    }

    if (typeof pump_manual_cmd === 'boolean') {
      await client.query(
        'UPDATE device_state SET pump_manual_cmd = $1 WHERE device_id = $2',
        [pump_manual_cmd, DEVICE_ID]
      );
    }

    if (reset_lockout === true) {
      await client.query(
        'UPDATE device_state SET fault_lockout = FALSE WHERE device_id = $1',
        [DEVICE_ID]
      );
    }

    if (min_moisture_threshold !== undefined || max_moisture_threshold !== undefined) {
      await client.query(
        `UPDATE plots
         SET min_moisture_threshold = COALESCE($1, min_moisture_threshold),
             max_moisture_threshold = COALESCE($2, max_moisture_threshold),
             updated_at = NOW()`,
        [min_moisture_threshold ?? null, max_moisture_threshold ?? null]
      );
    }

    const enabledOverrides = plot_overrides.filter((item) => Boolean(item.manual_override_cmd));
    if (enabledOverrides.length > 1) {
      await client.query('ROLLBACK');
      return res.status(409).json({ ok: false, error: 'Interlock: hanya 1 plot yang boleh aktif' });
    }

    if (enabledOverrides.length === 1) {
      const activeId = Number(enabledOverrides[0].id);
      await client.query(
        `UPDATE plots
         SET manual_override_cmd = (id = $1), updated_at = NOW()`,
        [activeId]
      );
    } else {
      for (const item of plot_overrides) {
        await client.query(
          `UPDATE plots
           SET manual_override_cmd = $1, updated_at = NOW()
           WHERE id = $2`,
          [Boolean(item.manual_override_cmd), Number(item.id)]
        );
      }
    }

    await client.query('COMMIT');
    res.json({ ok: true, message: 'Konfigurasi diperbarui' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error POST /api/config:', err.message);
    res.status(500).json({ ok: false, error: 'Gagal memperbarui konfigurasi' });
  } finally {
    client.release();
  }
});

app.listen(PORT, () => {
  console.log(`Server Smart Irrigation berjalan di http://localhost:${PORT}`);
});