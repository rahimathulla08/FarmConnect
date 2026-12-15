require('dotenv').config();
const express = require('express'), cors = require('cors'), helmet = require('helmet'), rateLimit = require('express-rate-limit'),
  bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken'), multer = require('multer'), fs = require('fs'), path = require('path'), crypto = require('crypto'), { Pool } = require('pg');
const { toPolygon, areaAcres } = require('./geo');
// const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
const JWT = process.env.JWT_SECRET; if (!JWT) { console.error('JWT_SECRET missing'); process.exit(1); }
const storage = require('./storage');
const app = express(); app.set('trust proxy', 1); app.use(helmet());
const origins = (process.env.CORS_ORIGINS || '').split(',').filter(Boolean);
const localDev = process.env.ALLOW_LOCALHOST_CORS === 'true';
app.use(cors({ origin: (o, cb) => cb(null, !o || origins.includes(o) || (localDev && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o))) }));
app.use(express.json({ limit: '1mb' }));
const ok = (res, data, code = 200) => res.status(code).json({ success: true, data });
const fail = (code, msg) => Object.assign(new Error(msg), { status: code });
const wrap = f => (q, s, n) => Promise.resolve(f(q, s, n)).catch(n);
const q = (t, p) => pool.query(t, p);
const pub = u => { const { password_hash, ...r } = u; return r; };
const sign = u => jwt.sign({ id: u.id, role: u.role }, JWT, { expiresIn: '12h' });

// ---- middleware
const auth = wrap(async (req, res, next) => {
  const h = req.headers.authorization || ''; let t;
  try { t = jwt.verify(h.replace('Bearer ', ''), JWT); } catch { throw fail(401, 'Invalid or missing token'); }
  const u = (await q('SELECT * FROM users WHERE id=$1', [t.id])).rows[0];
  if (!u || !u.is_active) throw fail(401, 'Account inactive or missing'); req.user = u; next();
});
const role = r => (req, res, next) => req.user.role === r ? next() : next(fail(403, 'Forbidden'));
const need = (o, keys) => { for (const k of keys) if (!o[k] || !String(o[k]).trim()) throw fail(400, `${k} is required`); };
const strong = p => { if (!p || p.length < 8) throw fail(400, 'Password must be at least 8 characters'); };

// ---- health + auth
app.get('/health', (req, res) => ok(res, { status: 'ok' }));
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: +process.env.AUTH_RATE_LIMIT || 50 });
app.post('/api/auth/setup-admin', authLimit, wrap(async (req, res) => {
  if ((await q("SELECT 1 FROM users WHERE role='admin'")).rowCount) throw fail(403, 'Setup already completed');
  const { setup_key, name, email, password } = req.body;
  if (!process.env.SETUP_KEY || setup_key !== process.env.SETUP_KEY) throw fail(403, 'Invalid setup key');
  need(req.body, ['name', 'email']); strong(password);
  const u = (await q("INSERT INTO users(name,username,email,password_hash,role) VALUES($1,$2,$2,$3,'admin') RETURNING *", [name, email.toLowerCase(), await bcrypt.hash(password, 10)])).rows[0];
  ok(res, { user: pub(u), token: sign(u) }, 201);
}));
app.post('/api/auth/login', authLimit, wrap(async (req, res) => {
  const id = String(req.body.email || '').toLowerCase();
  const u = (await q('SELECT * FROM users WHERE lower(email)=$1 OR lower(username)=$1', [id])).rows[0];
  if (!u || !(await bcrypt.compare(String(req.body.password || ''), u.password_hash))) throw fail(401, 'Invalid credentials');
  if (!u.is_active) throw fail(403, 'Account is deactivated');
  ok(res, { user: pub(u), token: sign(u) });
}));
app.get('/api/auth/profile', auth, (req, res) => ok(res, pub(req.user)));
app.post('/api/auth/change-password', auth, wrap(async (req, res) => {
  const { current_password, new_password } = req.body; strong(new_password);
  if (!(await bcrypt.compare(String(current_password || ''), req.user.password_hash))) throw fail(400, 'Current password is wrong');
  await q('UPDATE users SET password_hash=$1,must_change_password=false,updated_at=now() WHERE id=$2', [await bcrypt.hash(new_password, 10), req.user.id]);
  ok(res, { message: 'Password changed' });
}));

// ---- officers (admin only)
const adm = [auth, role('admin')];
const OFF = `SELECT u.*,(SELECT count(*) FROM farmers f WHERE f.field_officer_id=u.id)::int AS farmer_count FROM users u`;
app.post('/api/users/field-officers', adm, wrap(async (req, res) => {
  const b = req.body; need(b, ['name', 'email', 'assigned_district']); strong(b.temporary_password);
  try {
    const u = (await q(`INSERT INTO users(name,username,email,phone,password_hash,role,assigned_district,must_change_password)
   VALUES($1,$2,$3,$4,$5,'field_officer',$6,true) RETURNING *`, [b.name, (b.username || b.email).toLowerCase(), b.email.toLowerCase(), b.phone, await bcrypt.hash(b.temporary_password, 10), b.assigned_district])).rows[0];
    ok(res, pub(u), 201);
  } catch (e) { if (e.code === '23505') throw fail(409, 'Email or username already exists'); throw e; }
}));
app.get('/api/users/field-officers', adm, wrap(async (req, res) => {
  const s = `%${req.query.search || ''}%`, d = req.query.district || '%';
  const lim = Math.min(+req.query.limit || 50, 200), off = ((+req.query.page || 1) - 1) * lim;
  const r = await q(`${OFF} WHERE u.role='field_officer' AND (u.name ILIKE $1 OR u.email ILIKE $1) AND coalesce(u.assigned_district,'') ILIKE $2 ORDER BY u.id LIMIT $3 OFFSET $4`, [s, d, lim, off]);
  ok(res, r.rows.map(pub));
}));
app.get('/api/users/field-officers/:id', adm, wrap(async (req, res) => {
  const u = (await q(`${OFF} WHERE u.role='field_officer' AND u.id=$1`, [req.params.id])).rows[0]; if (!u) throw fail(404, 'Not found');
  const f = await q('SELECT * FROM farmers WHERE field_officer_id=$1 ORDER BY id DESC', [u.id]); ok(res, { ...pub(u), farmers: f.rows });
}));
app.put('/api/users/field-officers/:id', adm, wrap(async (req, res) => {
  const b = req.body; const r = await q(`UPDATE users SET name=COALESCE($1,name),phone=COALESCE($2,phone),assigned_district=COALESCE($3,assigned_district),
   password_hash=COALESCE($4,password_hash),must_change_password=CASE WHEN $4 IS NULL THEN must_change_password ELSE true END,updated_at=now()
   WHERE id=$5 AND role='field_officer' RETURNING *`, [b.name, b.phone, b.assigned_district, b.temporary_password ? await bcrypt.hash(b.temporary_password, 10) : null, req.params.id]);
  if (!r.rowCount) throw fail(404, 'Not found'); ok(res, pub(r.rows[0]));
}));
app.patch('/api/users/field-officers/:id/status', adm, wrap(async (req, res) => {
  const r = await q("UPDATE users SET is_active=$1,updated_at=now() WHERE id=$2 AND role='field_officer' RETURNING *", [!!req.body.is_active, req.params.id]);
  if (!r.rowCount) throw fail(404, 'Not found'); ok(res, pub(r.rows[0]));
}));
app.delete('/api/users/field-officers/:id', adm, wrap(async (req, res) => {
  const r = await q("DELETE FROM users WHERE id=$1 AND role='field_officer'", [req.params.id]); if (!r.rowCount) throw fail(404, 'Not found'); ok(res, { deleted: true });
}));

// ---- dashboards
app.get('/api/dashboard/admin', adm, wrap(async (req, res) => {
  const r = (await q(`SELECT (SELECT count(*) FROM users WHERE role='field_officer')::int total_officers,
   (SELECT count(*) FROM users WHERE role='field_officer' AND is_active)::int active_officers,
   (SELECT count(*) FROM farmers)::int total_farmers,(SELECT count(*) FROM plots)::int total_plots,
   (SELECT coalesce(sum(area_acres),0) FROM plots)::float total_area_acres`)).rows[0];
  r.officers = (await q(`${OFF} WHERE u.role='field_officer' ORDER BY u.name`)).rows.map(pub); ok(res, r);
}));
app.get('/api/dashboard/officer', auth, role('field_officer'), wrap(async (req, res) => {
  const id = req.user.id;
  const r = (await q(`SELECT (SELECT count(*) FROM farmers WHERE field_officer_id=$1)::int total_farmers,
   (SELECT count(*) FROM plots p JOIN farmers f ON f.id=p.farmer_id WHERE f.field_officer_id=$1)::int total_plots,
   (SELECT coalesce(sum(area_acres),0) FROM plots p JOIN farmers f ON f.id=p.farmer_id WHERE f.field_officer_id=$1)::float total_area_acres`, [id])).rows[0];
  r.recent_farmers = (await q('SELECT * FROM farmers WHERE field_officer_id=$1 ORDER BY id DESC LIMIT 5', [id])).rows; ok(res, r);
}));

// ---- farmers & flexible plots
const FARM = `SELECT f.*,u.name officer_name,(SELECT count(*) FROM plots p WHERE p.farmer_id=f.id)::int plot_count,
 (SELECT coalesce(sum(area_acres),0) FROM plots p WHERE p.farmer_id=f.id)::float total_area_acres FROM farmers f JOIN users u ON u.id=f.field_officer_id`;
async function getFarmer(req, id) {
  const params = [id]; let w = 'f.id=$1'; if (req.user.role !== 'admin') { w += ' AND f.field_officer_id=$2'; params.push(req.user.id); }
  const f = (await q(`${FARM} WHERE ${w}`, params)).rows[0]; if (!f) throw fail(404, 'Farmer not found'); return f;
}
const FIELDS = ['name', 'father_name', 'phone', 'address', 'village', 'district', 'state'];

function circleToPolygon(lat, lng, radiusMeters, steps = 32) {
  const ring = []; const earth = 6378137;
  for (let i = 0; i <= steps; i++) {
    const ang = (i / steps) * 2 * Math.PI;
    const dLat = (radiusMeters * Math.cos(ang)) / earth * (180 / Math.PI);
    const dLng = (radiusMeters * Math.sin(ang)) / (earth * Math.cos(lat * Math.PI / 180)) * (180 / Math.PI);
    ring.push([+(lng + dLng).toFixed(6), +(lat + dLat).toFixed(6)]);
  }
  return { type: 'Polygon', coordinates: [ring] };
}

function buildPlotGeometry(p) {
  const shape = (p.shape_type === 'circle') ? 'circle' : 'polygon';
  const coords = Array.isArray(p.coordinates) ? p.coordinates : [];
  if (shape === 'circle') {
    const r = Number(p.radius_meters);
    if (!(r > 0)) throw fail(400, 'radius_meters must be > 0 for circle plots');
    const c = coords[0] || (Array.isArray(p.boundary) ? p.boundary[0] : null);
    if (!c) throw fail(400, 'Center coordinate is required for circle plots');
    const lat = Number(c.lat ?? c[0]), lng = Number(c.lng ?? c[1]);
    if (Number.isNaN(lat) || Number.isNaN(lng)) throw fail(400, 'Invalid center coordinate');
    const poly = circleToPolygon(lat, lng, r);
    const calc = +(Math.PI * r * r / 4046.8564224).toFixed(3);
    const area = Number(p.area_acres) > 0 ? Number(p.area_acres) : calc;
    return { shape, radius: r, coords: [{ lat, lng }], poly, area };
  }
  const polyInput = p.boundary ?? p.boundary_geojson ?? coords.map(c => [Number(c.lat ?? c[0]), Number(c.lng ?? c[1])]);
  const poly = toPolygon(polyInput);
  const calc = +areaAcres(poly).toFixed(3);
  const area = Number(p.area_acres) > 0 ? Number(p.area_acres) : calc;
  if (!(area > 0)) throw fail(400, 'area_acres must be > 0');
  return { shape: 'polygon', radius: null, coords, poly, area };
}

async function insertPlot(c, fid, p) {
  need(p, ['survey_number']);
  const g = buildPlotGeometry(p);
  return (await c.query(
    'INSERT INTO plots(farmer_id,survey_number,area_acres,boundary_geojson,shape_type,radius_meters,coordinates) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [fid, p.survey_number, g.area, g.poly, g.shape, g.radius, JSON.stringify(g.coords)]
  )).rows[0];
}

const plotOut = p => ({
  ...p,
  area_acres: +p.area_acres,
  radius_meters: p.radius_meters != null ? +p.radius_meters : null,
  calculated_area_acres: p.shape_type === 'circle' && p.radius_meters
    ? +(Math.PI * Number(p.radius_meters) * Number(p.radius_meters) / 4046.8564224).toFixed(3)
    : +areaAcres(p.boundary_geojson).toFixed(3)
});

app.post('/api/farmers', auth, role('field_officer'), wrap(async (req, res) => {
  const b = req.body; need(b, ['name', 'phone', 'village', 'district', 'state']);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const f = (await c.query(`INSERT INTO farmers(name,father_name,phone,address,village,district,state,field_officer_id,farmer_code)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,'FC-'||upper(substr(md5(random()::text),1,8))) RETURNING *`, [b.name, b.father_name, b.phone, b.address, b.village, b.district, b.state, req.user.id])).rows[0];
    const plots = []; for (const p of b.plots || []) plots.push(plotOut(await insertPlot(c, f.id, p)));
    await c.query('COMMIT'); ok(res, { ...f, plots }, 201);
  } catch (e) { await c.query('ROLLBACK'); if (e.message && !e.status && !e.code) e.status = 400; throw e; } finally { c.release(); }
}));

app.get('/api/farmers', auth, wrap(async (req, res) => {
  const p = [], w = []; const add = (sql, v) => { p.push(v); w.push(sql.split('$X').join('$' + p.length)); };
  if (req.user.role !== 'admin') add('f.field_officer_id=$X', req.user.id);
  else if (req.query.officer_id) add('f.field_officer_id=$X', +req.query.officer_id);
  if (req.query.search) add("(f.name ILIKE $X OR f.phone ILIKE $X OR f.farmer_code ILIKE $X)", `%${req.query.search}%`);
  if (req.query.district) add('f.district ILIKE $X', req.query.district);
  if (req.query.village) add('f.village ILIKE $X', req.query.village);
  const lim = Math.min(+req.query.limit || 50, 200); p.push(lim, ((+req.query.page || 1) - 1) * lim);
  const r = await q(`${FARM} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY f.id DESC LIMIT $${p.length - 1} OFFSET $${p.length}`, p); ok(res, r.rows);
}));

app.get('/api/farmers/:id', auth, wrap(async (req, res) => {
  const f = await getFarmer(req, req.params.id);
  const pl = (await q('SELECT * FROM plots WHERE farmer_id=$1 ORDER BY id', [f.id])).rows.map(plotOut); ok(res, { ...f, plots: pl });
}));

app.put('/api/farmers/:id', auth, wrap(async (req, res) => {
  const f = await getFarmer(req, req.params.id); const b = req.body;
  const r = await q(`UPDATE farmers SET ${FIELDS.map((k, i) => `${k}=COALESCE($${i + 1},${k})`).join(',')},updated_at=now() WHERE id=$${FIELDS.length + 1} RETURNING *`, [...FIELDS.map(k => b[k]), f.id]); ok(res, r.rows[0]);
}));

app.delete('/api/farmers/:id', auth, wrap(async (req, res) => {
  const f = await getFarmer(req, req.params.id); await q('DELETE FROM farmers WHERE id=$1', [f.id]);
  if (f.signature_path) await storage.remove(f.signature_path);
  if (f.photo_path) await storage.remove(f.photo_path);
  if (f.aadhaar_photo_path) await storage.remove(f.aadhaar_photo_path);
  ok(res, { deleted: true });
}));

// ---- plots
app.post('/api/farmers/:id/plots', auth, wrap(async (req, res) => {
  const f = await getFarmer(req, req.params.id); try { ok(res, plotOut(await insertPlot(pool, f.id, req.body)), 201); } catch (e) { if (!e.status && !e.code) e.status = 400; throw e; }
}));
app.get('/api/farmers/:id/plots', auth, wrap(async (req, res) => {
  const f = await getFarmer(req, req.params.id); ok(res, (await q('SELECT * FROM plots WHERE farmer_id=$1 ORDER BY id', [f.id])).rows.map(plotOut));
}));
async function getPlot(req) {
  const p = (await q('SELECT * FROM plots WHERE id=$1', [req.params.id])).rows[0];
  if (!p) throw fail(404, 'Plot not found'); await getFarmer(req, p.farmer_id); return p;
}
app.put('/api/plots/:id', auth, wrap(async (req, res) => {
  const p = await getPlot(req), b = req.body;
  let poly = null, shape = b.shape_type ?? null, radius = b.radius_meters ?? null, coords = b.coordinates ? JSON.stringify(b.coordinates) : null, area = b.area_acres ?? null;
  if (b.boundary || b.boundary_geojson || b.coordinates || b.shape_type === 'circle') {
    const g = buildPlotGeometry({ ...p, ...b });
    poly = g.poly; shape = g.shape; radius = g.radius; coords = JSON.stringify(g.coords); area = g.area;
  }
  const r = await q(
    'UPDATE plots SET survey_number=COALESCE($1,survey_number),area_acres=COALESCE($2,area_acres),boundary_geojson=COALESCE($3,boundary_geojson),shape_type=COALESCE($4,shape_type),radius_meters=COALESCE($5,radius_meters),coordinates=COALESCE($6,coordinates),updated_at=now() WHERE id=$7 RETURNING *',
    [b.survey_number, area, poly, shape, radius, coords, p.id]
  );
  ok(res, plotOut(r.rows[0]));
}));
app.delete('/api/plots/:id', auth, wrap(async (req, res) => { const p = await getPlot(req); await q('DELETE FROM plots WHERE id=$1', [p.id]); ok(res, { deleted: true }); }));

// ---- media uploads (signature, farmer photo, aadhaar photo)
const uploadSig = multer({ storage: multer.memoryStorage(), limits: { fileSize: 500 * 1024 } });
const uploadImg = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isPng = buf => buf && buf.length >= 8 && buf.subarray(0, 8).equals(PNG);
const isJpg = buf => buf && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;

app.post('/api/farmers/:id/signature', auth, uploadSig.single('signature'), wrap(async (req, res) => {
  const f = await getFarmer(req, req.params.id);
  if (!req.file || !isPng(req.file.buffer)) throw fail(400, 'A PNG file in field "signature" is required');
  const name = `sig_${f.id}_${crypto.randomBytes(6).toString('hex')}.png`;
  await storage.save(name, req.file.buffer);
  if (f.signature_path) await storage.remove(f.signature_path);
  await q('UPDATE farmers SET signature_path=$1,updated_at=now() WHERE id=$2', [name, f.id]); ok(res, { signature_path: name });
}));
app.get('/api/farmers/:id/signature', auth, wrap(async (req, res) => {
  const f = await getFarmer(req, req.params.id); if (!f.signature_path) throw fail(404, 'No signature');
  const buf = await storage.read(f.signature_path); if (!buf) throw fail(404, 'Signature file missing'); res.type('png').send(buf);
}));

function photoRoutes(route, field, col, prefix) {
  app.post(`/api/farmers/:id/${route}`, auth, uploadImg.single(field), wrap(async (req, res) => {
    const f = await getFarmer(req, req.params.id);
    if (!req.file || (!isPng(req.file.buffer) && !isJpg(req.file.buffer))) throw fail(400, `A PNG or JPEG file in field "${field}" is required`);
    const ext = isPng(req.file.buffer) ? 'png' : 'jpg';
    const name = `${prefix}_${f.id}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
    await storage.save(name, req.file.buffer);
    if (f[col]) await storage.remove(f[col]);
    await q(`UPDATE farmers SET ${col}=$1,updated_at=now() WHERE id=$2`, [name, f.id]);
    ok(res, { [col]: name });
  }));
  app.get(`/api/farmers/:id/${route}`, auth, wrap(async (req, res) => {
    const f = await getFarmer(req, req.params.id); if (!f[col]) throw fail(404, `No ${field}`);
    const buf = await storage.read(f[col]); if (!buf) throw fail(404, 'File missing');
    res.type(f[col].endsWith('.png') ? 'png' : 'jpeg').send(buf);
  }));
}
photoRoutes('photo', 'photo', 'photo_path', 'photo');
photoRoutes('aadhaar-photo', 'aadhaar_photo', 'aadhaar_photo_path', 'aadhaar');

// ---- errors
app.use((req, res) => res.status(404).json({ success: false, error: 'Route not found' }));
app.use((e, req, res, next) => {
  if (e instanceof multer.MulterError) e.status = 400;
  if (e.code === '22P02') e.status = 400;
  const s = e.status || 500; if (s === 500) console.error(e);
  res.status(s).json({ success: false, error: s === 500 ? 'Internal server error' : e.message });
});
module.exports = app;
if (require.main === module) app.listen(process.env.PORT || 3000, () => console.log('FarmConnect API on', process.env.PORT || 3000));