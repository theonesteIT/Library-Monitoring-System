import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  ResponsiveContainer, LineChart, Line, AreaChart, Area,
  CartesianGrid, XAxis, YAxis, Tooltip,
} from 'recharts';
import {
  Activity, AlertTriangle, Bell, Droplets, LogOut,
  Settings, Thermometer, Volume2, Wind, X, ShieldCheck, Wifi,
  Clock3, UserCircle2, Sparkles, Lightbulb, Fan, Gauge,
  MapPin, CheckCircle2, AlertCircle, ChevronRight, Plus,
  Mail, BarChart3,
} from 'lucide-react';

const API_BASE =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) ||
  (typeof process !== 'undefined' && process.env?.REACT_APP_API_URL) ||
  'http://localhost:4000/api';

// ================= API CLIENT =================
const api = {
  token: null,
  setToken(t) { this.token = t; },
  async request(path, opts = {}) {
    const r = await fetch(`${API_BASE}${path}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(opts.headers || {}),
      },
    });
    let d = null;
    try { d = await r.json(); } catch {}
    if (!r.ok) throw new Error(d?.error || 'Request failed');
    return d;
  },
  login:          (e, p)    => api.request('/auth/login', { method: 'POST', body: JSON.stringify({ email: e, password: p }) }),
  logout:         ()        => api.request('/auth/logout', { method: 'POST' }),
  me:             ()        => api.request('/auth/me'),
  getLatest:      ()        => api.request('/sensor/latest'),
  getHistory:     (h)       => api.request(`/sensor/history?hours=${h}`),
  getSummary:     ()        => api.request('/sensor/summary'),
  setFan:         (s)       => api.request('/sensor/fan', { method: 'PATCH', body: JSON.stringify({ fan_status: s }) }),
  // zones — id here is zone_id string (e.g. "zone-a")
  getZonesOverview: ()      => api.request('/zones/overview'),
  getZoneHistory: (id, h)   => api.request(`/zones/${id}/history?hours=${h}`),
  createZone:     (d)       => api.request('/zones', { method: 'POST', body: JSON.stringify(d) }),
  updateZone:     (id, d)   => api.request(`/zones/${id}`, { method: 'PATCH', body: JSON.stringify(d) }),
  deleteZone:     (id)      => api.request(`/zones/${id}`, { method: 'DELETE' }),
};

// ================= UTILS =================
const toNum = (v, fb = 0) => { const n = Number(v); return Number.isFinite(n) ? n : fb; };
const fmtTime = (v) => v ? new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--';
const fmtFull = (v) => v ? new Date(v).toLocaleString() : 'No timestamp';

// Auto-generate a slug-style zone_id from a display name
function nameToZoneId(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || `zone-${Date.now()}`;
}

// ================= ZONE SCORING (client-side, mirrors server) =================
function scoreZone(d) {
  let score = 0;
  const issues = [];
  const t = toNum(d?.temperature, null);
  const h = toNum(d?.humidity, null);
  const a = toNum(d?.air_quality, null);
  const s = toNum(d?.sound_level, null);
  const l = toNum(d?.light_level, null);

  if (t !== null) { if (t >= 20 && t <= 24) score++; else issues.push(`Temp ${t.toFixed(1)}°C (need 20–24°C)`); }
  if (h !== null) { if (h >= 40 && h <= 60) score++; else issues.push(`Humidity ${h.toFixed(0)}% (need 40–60%)`); }
  if (a !== null) { if (a <= 1000) score++; else issues.push(`CO₂ ${a} ppm (max 1000)`); }
  if (s !== null) { if (s <= 1500) score++; else issues.push(`Sound ${s} too noisy`); }
  if (l !== null) { if (l >= 500 && l <= 3000) score++; else issues.push(`Light ${l} outside 500–3000`); }

  const status = score >= 4 ? 'green' : score === 3 ? 'yellow' : 'red';
  const statusLabel = score >= 4 ? 'Optimal' : score === 3 ? 'Moderate' : 'Poor Conditions';
  return { score, status, statusLabel, issues };
}

function zoneCols(s) {
  if (s === 'green') return { bg: 'rgba(34,197,94,0.13)', border: 'rgba(34,197,94,0.28)', text: '#86efac', dot: '#22c55e' };
  if (s === 'yellow') return { bg: 'rgba(234,179,8,0.13)', border: 'rgba(234,179,8,0.28)', text: '#fde68a', dot: '#eab308' };
  return { bg: 'rgba(239,68,68,0.13)', border: 'rgba(239,68,68,0.28)', text: '#fca5a5', dot: '#ef4444' };
}

const getBadge = {
  temp:  (v) => v < 20 ? { l: 'Cool', t: 'warning' } : v <= 24 ? { l: 'Optimal', t: 'success' } : v <= 28 ? { l: 'Warm', t: 'warning' } : { l: 'Hot', t: 'danger' },
  hum:   (v) => v < 40 ? { l: 'Dry', t: 'warning' } : v <= 60 ? { l: 'Balanced', t: 'success' } : { l: 'Humid', t: 'warning' },
  air:   (v) => v <= 1000 ? { l: 'Good', t: 'success' } : v <= 2500 ? { l: 'Moderate', t: 'warning' } : { l: 'Poor', t: 'danger' },
  sound: (v) => v <= 1500 ? { l: 'Quiet', t: 'success' } : { l: 'Noisy', t: 'danger' },
  light: (v) => v < 500 ? { l: 'Too Dark', t: 'danger' } : v <= 3000 ? { l: 'Good', t: 'success' } : { l: 'Too Bright', t: 'warning' },
};

const tc = (t) => t === 'success' ? 'ts' : t === 'warning' ? 'tw' : t === 'danger' ? 'td' : 'tn';

// ================= CSS =================
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500&display=swap');
:root {
  --bg:#050c18;--p:rgba(9,18,34,0.92);--g:rgba(255,255,255,0.032);
  --l:rgba(255,255,255,0.07);--l2:rgba(255,255,255,0.13);
  --tx:#ddeeff;--mu:#7a96be;--mu2:#5e7ba0;
  --bl:#4a8cf5;--bl2:#7ab0ff;--tl:#2dd4bf;--vi:#9966ee;
  --am:#f59e0b;--ro:#f43f5e;--gn:#22c55e;--yw:#eab308;--rd:#ef4444;
  --sh:0 20px 56px rgba(0,0,0,0.45);--rx:20px;--rl:14px;--rm:10px;
}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html,body,#root{
  min-height:100%;
  background:radial-gradient(ellipse 70% 50% at 15% -5%,rgba(74,140,245,0.11) 0%,transparent 55%),
             radial-gradient(ellipse 55% 45% at 85% 5%,rgba(153,102,238,0.09) 0%,transparent 50%),
             linear-gradient(180deg,#050c18 0%,#060d1b 60%,#070e1d 100%);
  color:var(--tx);font-family:'Outfit',sans-serif;font-size:15px;line-height:1.6;
}
button,input{font:inherit}
.topbar{position:sticky;top:0;z-index:80;backdrop-filter:blur(22px);background:rgba(5,12,24,0.82);border-bottom:1px solid var(--l)}
.tb-in{max-width:1500px;margin:0 auto;padding:13px 22px;display:flex;align-items:center;justify-content:space-between;gap:14px}
.brand{display:flex;align-items:center;gap:12px}
.b-icon{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;background:linear-gradient(135deg,rgba(74,140,245,0.22),rgba(153,102,238,0.22));border:1px solid rgba(255,255,255,0.09)}
.b-name{font-size:.98rem;font-weight:800;letter-spacing:-.01em}
.b-sub{font-size:.76rem;color:var(--mu);margin-top:1px}
.tb-r{display:flex;align-items:center;gap:9px}
.ibt{width:40px;height:40px;border-radius:11px;border:1px solid var(--l);background:var(--g);color:var(--tx);cursor:pointer;display:grid;place-items:center;transition:.18s}
.ibt:hover{border-color:var(--l2);background:rgba(255,255,255,0.055)}
.upill{display:flex;align-items:center;gap:9px;padding:6px 13px 6px 7px;border-radius:999px;border:1px solid var(--l);background:var(--g)}
.uav{width:31px;height:31px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,rgba(74,140,245,0.24),rgba(153,102,238,0.24))}
.uemail{font-size:.83rem;font-weight:700}
.urole{font-size:.7rem;color:var(--mu)}
.dbtn{display:inline-flex;align-items:center;gap:7px;padding:9px 14px;border-radius:11px;cursor:pointer;border:1px solid rgba(244,63,94,0.24);background:rgba(244,63,94,0.10);color:#fca5a5;font-weight:700;transition:.18s}
.dbtn:hover{background:rgba(244,63,94,0.17)}
.wrap{max-width:1500px;margin:0 auto;padding:18px 22px}
.tabs{display:flex;gap:7px;margin-bottom:18px;flex-wrap:wrap}
.tab{padding:9px 16px;border-radius:11px;border:1px solid var(--l);background:var(--g);color:var(--mu);font-weight:700;cursor:pointer;transition:.18s;display:inline-flex;align-items:center;gap:7px;font-size:.86rem}
.tab:hover{border-color:var(--l2);color:var(--tx)}
.tab.act{background:linear-gradient(135deg,rgba(74,140,245,0.17),rgba(153,102,238,0.14));border-color:rgba(74,140,245,0.28);color:var(--tx)}
.card{border:1px solid var(--l);background:var(--p);backdrop-filter:blur(18px);border-radius:var(--rx);box-shadow:var(--sh)}
.cp{padding:20px}
.chd{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:16px}
.ct{font-size:.97rem;font-weight:800;letter-spacing:-.01em}
.cs{font-size:.8rem;color:var(--mu);margin-top:3px}
.mstrip{display:grid;grid-template-columns:repeat(5,1fr);gap:13px;margin-bottom:18px}
.mc{position:relative;overflow:hidden;border:1px solid var(--l);background:var(--p);border-radius:var(--rl);padding:17px;box-shadow:var(--sh)}
.mc::before{content:'';position:absolute;inset:0 auto auto 0;width:100%;height:3px;background:var(--mca,var(--bl))}
.mi{width:40px;height:40px;border-radius:11px;display:grid;place-items:center;background:rgba(255,255,255,0.05);border:1px solid var(--l);margin-bottom:13px}
.ml{font-size:.76rem;color:var(--mu);font-weight:700;margin-bottom:5px}
.mv{font-size:1.85rem;font-weight:800;line-height:1;letter-spacing:-.03em}
.mu2{font-size:.82rem;color:var(--mu);font-weight:600;margin-left:4px}
.bdg{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:999px;font-size:.71rem;font-weight:800;border:1px solid transparent;white-space:nowrap}
.ts{background:rgba(34,197,94,.11);border-color:rgba(34,197,94,.22);color:#86efac}
.tw{background:rgba(234,179,8,.11);border-color:rgba(234,179,8,.22);color:#fde68a}
.td{background:rgba(239,68,68,.11);border-color:rgba(239,68,68,.22);color:#fca5a5}
.tn{background:rgba(255,255,255,.05);border-color:var(--l);color:var(--tx)}
.tb2{background:rgba(74,140,245,.13);border-color:rgba(74,140,245,.25);color:var(--bl2)}
.zmap{display:grid;grid-template-columns:repeat(3,1fr);gap:13px}
.ztile{border-radius:var(--rl);padding:18px;border:1px solid;cursor:pointer;transition:.2s;position:relative;overflow:hidden}
.ztile:hover{transform:translateY(-2px);filter:brightness(1.07)}
.ztile.sel{box-shadow:0 0 0 2px rgba(255,255,255,0.7)}
.ztn{font-weight:800;font-size:.95rem;margin-bottom:3px}
.zts{font-size:.77rem;font-weight:700;margin-bottom:8px}
.zbar{height:4px;border-radius:999px;background:rgba(255,255,255,.10);overflow:hidden;margin-top:10px}
.zfill{height:100%;border-radius:999px;transition:width .5s ease}
.zdots{display:flex;gap:5px;flex-wrap:wrap;margin-top:9px}
.zdot{width:7px;height:7px;border-radius:50%}
.zdtl{display:grid;grid-template-columns:1.55fr 1fr;gap:18px}
.zsr{display:flex;justify-content:space-between;align-items:center;padding:11px 0;border-bottom:1px solid var(--l)}
.zsr:last-child{border-bottom:none}
.zsl{display:flex;align-items:center;gap:9px;font-weight:600;font-size:.88rem}
.zsv{font-weight:800;font-family:'JetBrains Mono',monospace;font-size:.9rem}
.iss{display:flex;align-items:flex-start;gap:9px;padding:9px 13px;border-radius:9px;margin-bottom:7px;background:rgba(239,68,68,.07);border:1px solid rgba(239,68,68,.18);font-size:.81rem;font-weight:600;color:#fca5a5}
.two{display:grid;grid-template-columns:1.5fr 1fr;gap:18px}
.two2{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.stk{display:grid;gap:18px}
.mg{display:grid;grid-template-columns:repeat(2,1fr);gap:9px;margin-top:12px}
.mmc{border:1px solid var(--l);background:var(--g);border-radius:var(--rm);padding:12px}
.mml{font-size:.73rem;color:var(--mu);font-weight:700;margin-bottom:4px}
.mmv{font-size:1rem;font-weight:800}
.pbtn{display:inline-flex;align-items:center;gap:7px;padding:10px 16px;border-radius:11px;cursor:pointer;background:linear-gradient(135deg,rgba(74,140,245,.21),rgba(153,102,238,.17));border:1px solid rgba(74,140,245,.27);color:var(--tx);font-weight:800;transition:.2s}
.pbtn:hover{filter:brightness(1.12);transform:translateY(-1px)}
.gbtn{display:inline-flex;align-items:center;gap:7px;padding:10px 16px;border-radius:11px;cursor:pointer;border:1px solid var(--l);background:var(--g);color:var(--tx);font-weight:700;transition:.2s}
.gbtn:hover{border-color:var(--l2)}
.bfull{width:100%;justify-content:center}
.bsm{padding:6px 11px;font-size:.8rem;border-radius:9px}
.seg{display:flex;gap:6px}
.sbtn{padding:8px 12px;border-radius:9px;cursor:pointer;border:1px solid var(--l);background:var(--g);color:var(--mu);font-weight:700;font-size:.79rem;transition:.2s}
.sbtn.act{background:rgba(74,140,245,.15);border-color:rgba(74,140,245,.27);color:var(--tx)}
.fg{display:grid;grid-template-columns:1fr 1fr;gap:13px}
.fl{display:grid;gap:6px}
.fl.ful{grid-column:1/-1}
.fl label{font-size:.75rem;color:var(--mu);font-weight:800;text-transform:uppercase;letter-spacing:.05em}
.inp{width:100%;padding:11px 13px;border-radius:11px;border:1px solid var(--l);background:rgba(255,255,255,.032);color:var(--tx);outline:none;transition:.2s;font-family:inherit}
.inp:focus{border-color:rgba(74,140,245,.45);box-shadow:0 0 0 3px rgba(74,140,245,.09)}
.inp:disabled{opacity:.45;cursor:not-allowed}
.hero{border:1px solid var(--l);background:radial-gradient(ellipse at top right,rgba(74,140,245,.09),transparent 40%),radial-gradient(ellipse at bottom left,rgba(45,212,191,.06),transparent 35%),var(--p);border-radius:var(--rx);padding:24px;margin-bottom:18px;box-shadow:var(--sh)}
.hg{display:grid;grid-template-columns:1.6fr 1fr;gap:18px;align-items:stretch}
.ht{font-size:clamp(1.1rem,2vw,1.7rem);font-weight:900;letter-spacing:-.025em;line-height:1.2}
.hbs{display:flex;gap:7px;flex-wrap:wrap;margin-top:14px}
.hb{display:inline-flex;align-items:center;gap:7px;padding:7px 11px;border-radius:9px;border:1px solid var(--l);background:var(--g);font-size:.77rem;color:var(--tx)}
.stp{border:1px solid var(--l);background:var(--g);border-radius:17px;padding:16px;display:flex;flex-direction:column;gap:11px}
.al{display:grid;gap:9px}
.ai{display:flex;gap:11px;padding:12px;border-radius:12px;border:1px solid var(--l);background:var(--g)}
.am2{font-weight:700;line-height:1.4;font-size:.86rem}
.at{font-size:.73rem;color:var(--mu);margin-top:2px}
.es{border:1px dashed var(--l2);border-radius:13px;padding:22px;text-align:center;color:var(--mu);background:rgba(255,255,255,.02);font-size:.85rem}
.lw{min-height:100vh;display:grid;place-items:center;padding:22px}
.lc{width:100%;max-width:450px;border:1px solid var(--l);background:var(--p);border-radius:24px;padding:28px;box-shadow:var(--sh)}
.lf{display:grid;gap:14px;margin-top:18px}
.eb{border:1px solid rgba(239,68,68,.27);background:rgba(239,68,68,.09);color:#fca5a5;padding:11px 13px;border-radius:11px;font-weight:700;margin-bottom:12px}
.ls{min-height:100vh;display:grid;place-items:center}
.sp{width:42px;height:42px;border-radius:50%;border:3px solid rgba(255,255,255,.06);border-top-color:var(--bl);margin:0 auto 12px;animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.ov{position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.66);backdrop-filter:blur(7px);display:grid;place-items:center;padding:22px}
.mod{width:100%;max-width:490px;border:1px solid var(--l2);background:#090f1e;border-radius:var(--rx);padding:24px;box-shadow:var(--sh)}
.mh{display:flex;justify-content:space-between;align-items:center;margin-bottom:18px}
.mt{font-size:1rem;font-weight:800}
.ttp{background:rgba(5,12,24,.97);border:1px solid rgba(255,255,255,.08);border-radius:11px;padding:11px 13px;box-shadow:0 14px 36px rgba(0,0,0,.3)}
.note{padding:10px 13px;border-radius:10px;font-size:.78rem;font-weight:600;line-height:1.5}
.note-info{background:rgba(74,140,245,.08);border:1px solid rgba(74,140,245,.18);color:var(--bl2)}
@media(max-width:1200px){.mstrip{grid-template-columns:repeat(3,1fr)}.two,.hg{grid-template-columns:1fr}.zmap{grid-template-columns:repeat(2,1fr)}}
@media(max-width:860px){.two2,.fg{grid-template-columns:1fr}.mstrip{grid-template-columns:repeat(2,1fr)}.zdtl{grid-template-columns:1fr}.zmap{grid-template-columns:1fr 1fr}}
@media(max-width:560px){.wrap,.tb-in{padding-left:13px;padding-right:13px}.mstrip,.zmap{grid-template-columns:1fr}.uemail{display:none}}
`;

// ================= TOOLTIP =================
function TT({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="ttp">
      <div style={{ color: 'var(--mu)', fontSize: 11, marginBottom: 6, fontWeight: 800 }}>{label}</div>
      {payload.map((e, i) => (
        <div key={i} style={{ color: 'var(--tx)', fontSize: 12, marginBottom: 3, fontWeight: 700 }}>
          {e.name}: {typeof e.value === 'number' ? e.value.toFixed(1) : e.value}
        </div>
      ))}
    </div>
  );
}

// ================= METRIC CARD =================
function MC({ icon: Icon, label, value, unit, badge, accent }) {
  return (
    <div className="mc" style={{ '--mca': accent }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 5 }}>
        <div className="mi"><Icon size={18} /></div>
        <div className={`bdg ${tc(badge.t)}`}>{badge.l}</div>
      </div>
      <div className="ml">{label}</div>
      <div className="mv">{value}{unit && <span className="mu2">{unit}</span>}</div>
    </div>
  );
}

// ================= ZONE MAP =================
function ZoneMap({ zones, onSelect, selected }) {
  if (!zones?.length)
    return <div className="es">No zones found. Add zones in Settings.</div>;
  return (
    <div className="zmap">
      {zones.map((z) => {
        const c = zoneCols(z.status || 'red');
        const pct = ((z.score || 0) / 5) * 100;
        return (
          <div
            key={z.id}
            className={`ztile${selected?.id === z.id ? ' sel' : ''}`}
            style={{ background: c.bg, borderColor: c.border }}
            onClick={() => onSelect(selected?.id === z.id ? null : z)}
          >
            <div className="ztn" style={{ color: c.text }}>{z.name}</div>
            <div className="zts" style={{ color: c.text, opacity: 0.82 }}>{z.statusLabel || 'No Data'}</div>
            {z.latest
              ? <div style={{ fontSize: '.75rem', color: c.text, opacity: 0.72 }}>
                  {toNum(z.latest.temperature).toFixed(1)}°C · {toNum(z.latest.humidity).toFixed(0)}% · {toNum(z.latest.air_quality)} ppm
                </div>
              : <div style={{ fontSize: '.75rem', color: c.text, opacity: 0.58 }}>No sensor data yet</div>}
            <div style={{ fontSize: '.7rem', color: c.text, opacity: 0.7, marginTop: 7 }}>Score: {z.score || 0}/5</div>
            <div className="zbar"><div className="zfill" style={{ width: `${pct}%`, background: c.dot }} /></div>
            <div className="zdots">
              {['temperature', 'humidity', 'air_quality', 'sound_level', 'light_level'].map((k, i) => {
                const val = toNum(z.latest?.[k], null);
                let ok = false;
                if (val !== null) {
                  if (k === 'temperature') ok = val >= 20 && val <= 24;
                  if (k === 'humidity')    ok = val >= 40 && val <= 60;
                  if (k === 'air_quality') ok = val <= 1000;
                  if (k === 'sound_level') ok = val <= 1500;
                  if (k === 'light_level') ok = val >= 500 && val <= 3000;
                }
                return (
                  <div
                    key={i}
                    className="zdot"
                    style={{ background: val === null ? 'rgba(255,255,255,.18)' : ok ? 'var(--gn)' : 'var(--rd)' }}
                    title={k.replace(/_/g, ' ')}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ================= ZONE DETAIL =================
function ZoneDetail({ zone, onClose }) {
  const [hist, setHist] = useState([]);
  const [hf, setHf] = useState('24h');
  const hrs = { '1h': 1, '6h': 6, '24h': 24, '7d': 168 }[hf] || 24;
  const c = zoneCols(zone.status || 'red');
  const d = zone.latest || {};

  useEffect(() => {
    api.getZoneHistory(zone.id, hrs)
      .then((rows) =>
        setHist(rows.map((r) => ({
          time:        fmtTime(r.created_at),
          temperature: toNum(r.temperature),
          humidity:    toNum(r.humidity),
          air_quality: toNum(r.air_quality),
          sound_level: toNum(r.sound_level),
          light_level: toNum(r.light_level),
        })))
      )
      .catch(() => setHist([]));
  }, [zone.id, hrs]);

  const sensors = [
    { icon: Thermometer, label: 'Temperature',       val: `${toNum(d.temperature).toFixed(1)} °C`, badge: getBadge.temp(toNum(d.temperature)) },
    { icon: Droplets,    label: 'Humidity',           val: `${toNum(d.humidity).toFixed(0)} %`,    badge: getBadge.hum(toNum(d.humidity)) },
    { icon: Wind,        label: 'Air Quality (CO₂)',  val: `${toNum(d.air_quality)} ppm`,           badge: getBadge.air(toNum(d.air_quality)) },
    { icon: Volume2,     label: 'Sound Level',        val: `${toNum(d.sound_level)}`,               badge: getBadge.sound(toNum(d.sound_level)) },
    { icon: Lightbulb,   label: 'Light Level',        val: `${toNum(d.light_level)}`,               badge: getBadge.light(toNum(d.light_level)) },
  ];

  return (
    <div className="card cp" style={{ marginTop: 18 }}>
      <div className="chd">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 5 }}>
            <div className="bdg" style={{ background: c.bg, borderColor: c.border, color: c.text }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: c.dot, display: 'inline-block' }} />
              {zone.statusLabel} — {zone.score}/5
            </div>
          </div>
          <div className="ct">{zone.name}</div>
          {zone.description && <div className="cs">{zone.description}</div>}
        </div>
        <button className="ibt" onClick={onClose}><X size={16} /></button>
      </div>

      <div className="zdtl">
        <div>
          <div style={{ fontWeight: 800, marginBottom: 10, fontSize: '.82rem', color: 'var(--mu)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Sensor Readings</div>
          {sensors.map(({ icon: Icon, label, val, badge }) => (
            <div className="zsr" key={label}>
              <div className="zsl"><Icon size={15} color="var(--mu)" /><span>{label}</span></div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <div className="zsv">{val}</div>
                <div className={`bdg ${tc(badge.t)}`}>{badge.l}</div>
              </div>
            </div>
          ))}
          {zone.latest && (
            <div style={{ marginTop: 12, color: 'var(--mu)', fontSize: '.75rem' }}>
              Last updated: {fmtFull(zone.latest?.created_at)}
            </div>
          )}
        </div>
        <div>
          <div style={{ fontWeight: 800, marginBottom: 10, fontSize: '.82rem', color: 'var(--mu)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Issues</div>
          {(zone.issues || []).length === 0
            ? <div className="es"><CheckCircle2 size={20} style={{ margin: '0 auto 7px', display: 'block', color: 'var(--gn)' }} />All conditions within comfort range</div>
            : (zone.issues || []).map((iss, i) => (
              <div className="iss" key={i}><AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />{iss}</div>
            ))}
          {zone.alert_email && (
            <div style={{ marginTop: 14, padding: '9px 13px', borderRadius: 9, background: 'rgba(74,140,245,.08)', border: '1px solid rgba(74,140,245,.18)', fontSize: '.79rem', color: 'var(--bl2)', display: 'flex', gap: 7, alignItems: 'center' }}>
              <Mail size={13} /> Alerts → {zone.alert_email}
            </div>
          )}
        </div>
      </div>

      {hist.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ fontWeight: 800, fontSize: '.88rem' }}>Zone History</div>
            <div className="seg">
              {['1h', '6h', '24h', '7d'].map((f) => (
                <button key={f} className={`sbtn${hf === f ? ' act' : ''}`} onClick={() => setHf(f)}>{f}</button>
              ))}
            </div>
          </div>
          <ResponsiveContainer width="100%" height={190}>
            <AreaChart data={hist}>
              <CartesianGrid stroke="rgba(255,255,255,.05)" strokeDasharray="4 4" />
              <XAxis dataKey="time" tick={{ fill: '#7a96be', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: '#7a96be', fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip content={<TT />} />
              <Area type="monotone" dataKey="temperature" stroke="#4a8cf5" fill="rgba(74,140,245,.11)" strokeWidth={2} name="Temp"  dot={false} />
              <Area type="monotone" dataKey="air_quality" stroke="#9966ee" fill="rgba(153,102,238,.09)" strokeWidth={2} name="Air"   dot={false} />
              <Area type="monotone" dataKey="sound_level" stroke="#f43f5e" fill="rgba(244,63,94,.07)"   strokeWidth={2} name="Sound" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

// ================= ZONE MODAL (Create / Edit) =================
function ZoneModal({ zone, onClose, onSave }) {
  const [name,    setName]    = useState(zone?.name        || '');
  const [desc,    setDesc]    = useState(zone?.description || '');
  const [email,   setEmail]   = useState(zone?.alert_email || '');
  const [saving,  setSaving]  = useState(false);
  const [err,     setErr]     = useState('');

  async function go() {
    if (!name.trim()) { setErr('Zone Name is required.'); return; }
    setSaving(true);
    setErr('');
    try {
      // Always pass zone_id: for new zones generate it; for edits keep existing
      const zone_id = zone ? zone.id : nameToZoneId(name);
      await onSave({ zone_id, name: name.trim(), description: desc.trim(), alert_email: email.trim() });
      onClose();
    } catch (e) {
      setErr(e.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ov" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mod">
        <div className="mh">
          <div className="mt">{zone ? 'Edit Zone' : 'Add New Zone'}</div>
          <button className="ibt" onClick={onClose}><X size={16} /></button>
        </div>

        {err && <div className="eb" style={{ marginBottom: 14 }}>{err}</div>}

        <div className="fg">
          <div className="fl ful">
            <label>Zone Name *</label>
            <input
              className="inp"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Zone A - Study Area"
            />
            {!zone && name.trim() && (
              <div style={{ fontSize: '.72rem', color: 'var(--mu)', marginTop: 4 }}>
                ID will be: <code style={{ color: 'var(--bl2)' }}>{nameToZoneId(name)}</code>
              </div>
            )}
          </div>
          <div className="fl ful">
            <label>Description</label>
            <input
              className="inp"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Near windows, individual desks"
            />
          </div>
          <div className="fl ful">
            <label>Alert Email (optional)</label>
            <input
              className="inp"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="librarian@library.com"
            />
            <div style={{ fontSize: '.75rem', color: 'var(--mu)', marginTop: 5 }}>
              Email alerts sent when zone conditions are Poor or Moderate (10-min cooldown)
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
          <button className="pbtn" onClick={go} disabled={saving}>
            {saving ? 'Saving...' : zone ? 'Update Zone' : 'Create Zone'}
          </button>
          <button className="gbtn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// ================= LOGIN =================
function Login({ onLogin }) {
  const [email,   setEmail]   = useState('admin@library.com');
  const [pw,      setPw]      = useState('admin123');
  const [loading, setLoading] = useState(false);
  const [err,     setErr]     = useState('');

  async function go(e) {
    e.preventDefault();
    setLoading(true);
    setErr('');
    try {
      const { token, user } = await api.login(email, pw);
      api.setToken(token);
      localStorage.setItem('jwt', token);
      onLogin(user);
    } catch (e) {
      setErr(e.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="lw">
      <div className="lc">
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, marginBottom: 6 }}>
          <div className="b-icon"><Activity size={20} /></div>
          <div>
            <div style={{ fontWeight: 900, fontSize: '1.1rem' }}>Library Zone Monitor</div>
            <div style={{ color: 'var(--mu)', fontSize: '.79rem', marginTop: 2 }}>Multi-zone smart environment dashboard</div>
          </div>
        </div>
        {err && <div className="eb">{err}</div>}
        <form className="lf" onSubmit={go}>
          <div className="fl">
            <label>Email</label>
            <input className="inp" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="fl">
            <label>Password</label>
            <input className="inp" type="password" value={pw} onChange={(e) => setPw(e.target.value)} required />
          </div>
          <button className="pbtn bfull" type="submit" disabled={loading}>
            <ShieldCheck size={16} />{loading ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}

// ================= MAIN APP =================
export default function App() {
  const [user,        setUser]        = useState(null);
  const [appLoading,  setAppLoading]  = useState(true);
  const [tab,         setTab]         = useState('dashboard');
  const [tf,          setTf]          = useState('24h');
  const [fanMode,     setFanMode]     = useState('auto');

  const [sd, setSd] = useState({
    temperature: 0, humidity: 0, air_quality: 0,
    sound_level: 0, sound_condition: '', light_level: 0,
    light_condition: '', fan_status: 0,
    study_advice: 'Waiting for data', created_at: null,
  });

  const [summary,    setSummary]    = useState(null);
  const [hist,       setHist]       = useState([]);
  const [alerts,     setAlerts]     = useState([]);
  const [lastId,     setLastId]     = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSync,   setLastSync]   = useState(null);
  const [zones,      setZones]      = useState([]);
  const [selZone,    setSelZone]    = useState(null);
  const [zModal,     setZModal]     = useState(null); // null | 'new' | zone object

  const thresh = {
    temperature: { min: 20, max: 28 },
    humidity:    { min: 40, max: 60 },
    air_quality: { max: 1000 },
    sound_level: { max: 1500 },
    light_level: { min: 500, max: 3000 },
  };

  // Inject CSS once
  useEffect(() => {
    const el = document.createElement('style');
    el.textContent = CSS;
    document.head.appendChild(el);
    return () => document.head.removeChild(el);
  }, []);

  // Restore session
  useEffect(() => {
    const t = localStorage.getItem('jwt');
    if (!t) { setAppLoading(false); return; }
    api.setToken(t);
    api.me()
      .then(({ user }) => setUser(user))
      .catch(() => { localStorage.removeItem('jwt'); api.setToken(null); })
      .finally(() => setAppLoading(false));
  }, []);

  const fh = useMemo(() => ({ '1h': 1, '6h': 6, '24h': 24, '7d': 168 }[tf] || 24), [tf]);

  const fetchHist = useCallback(async () => {
    try {
      const r = await api.getHistory(fh);
      setHist(r.map((row) => ({
        time:        fmtTime(row.created_at),
        temperature: toNum(row.temperature),
        humidity:    toNum(row.humidity),
        air_quality: toNum(row.air_quality),
        sound_level: toNum(row.sound_level),
        light_level: toNum(row.light_level),
      })));
    } catch { setHist([]); }
  }, [fh]);

  const fetchSum = useCallback(async () => {
    try { const d = await api.getSummary(); setSummary(d?.stats || null); } catch {}
  }, []);

  const fetchZones = useCallback(async () => {
    try {
      const d = await api.getZonesOverview();
      setZones(d);
      // Keep selected zone in sync
      if (selZone) {
        const updated = d.find((z) => z.id === selZone.id);
        if (updated) setSelZone(updated);
      }
    } catch { setZones([]); }
  }, [selZone]);

  const fetchLatest = useCallback(async (opts = {}) => {
    try {
      if (!opts.silent) setRefreshing(true);
      const row = await api.getLatest();
      const nid = row?.id ?? null;
      const isNew = nid !== null && (lastId === null || Number(nid) !== Number(lastId));

      setSd({
        id: nid,
        temperature:     toNum(row.temperature),
        humidity:        toNum(row.humidity),
        air_quality:     toNum(row.air_quality),
        sound_level:     toNum(row.sound_level),
        sound_condition: row.sound_condition || '',
        light_level:     toNum(row.light_level),
        light_condition: row.light_condition || '',
        fan_status:      toNum(row.fan_status),
        study_advice:    row.study_advice || 'No advice',
        created_at:      row.created_at || null,
      });

      if (nid) setLastId(nid);
      setLastSync(new Date());

      if (isNew || opts.rel) {
        await Promise.all([fetchHist(), fetchSum(), fetchZones()]);
      }
    } catch {
      // silently ignore — sensor might not have data yet
    } finally {
      if (!opts.silent) setRefreshing(false);
    }
  }, [lastId, fetchHist, fetchSum, fetchZones]);

  // Initial load + time-filter change
  useEffect(() => {
    if (!user) return;
    setRefreshing(true);
    fetchLatest({ rel: true }).finally(() => setRefreshing(false));
  }, [user, fh]); // eslint-disable-line

  // Poll every 3 seconds
  useEffect(() => {
    if (!user) return;
    const iv = setInterval(() => fetchLatest({ silent: true }), 3000);
    return () => clearInterval(iv);
  }, [user, fetchLatest]);

  // Alerts
  useEffect(() => {
    if (!user) return;
    const next = [];
    const time = fmtTime(sd.created_at);
    if (sd.temperature > thresh.temperature.max)   next.push({ type: 'danger',  message: `High temperature: ${sd.temperature.toFixed(1)}°C`, time });
    if (sd.humidity    < thresh.humidity.min)       next.push({ type: 'warning', message: `Low humidity: ${sd.humidity.toFixed(0)}%`, time });
    if (sd.humidity    > thresh.humidity.max)       next.push({ type: 'warning', message: `High humidity: ${sd.humidity.toFixed(0)}%`, time });
    if (sd.air_quality > thresh.air_quality.max)   next.push({ type: 'danger',  message: `Poor air: ${sd.air_quality} ppm`, time });
    if (sd.sound_level > thresh.sound_level.max)   next.push({ type: 'warning', message: `Noisy: ${sd.sound_level}`, time });
    if (sd.light_level < thresh.light_level.min)   next.push({ type: 'warning', message: `Too dark: ${sd.light_level}`, time });
    setAlerts(next);
  }, [sd, user]); // eslint-disable-line

  async function logout() {
    try { await api.logout(); } catch {}
    localStorage.removeItem('jwt');
    api.setToken(null);
    setUser(null);
  }

  async function fanToggle() {
    try { await api.setFan(!Boolean(sd.fan_status)); await fetchLatest({ rel: true }); }
    catch (e) { alert(e.message); }
  }

  // saveZone handles both create and update
  async function saveZone(data) {
    if (zModal && zModal !== 'new') {
      // Edit existing — use the zone's current id (zone_id string)
      await api.updateZone(zModal.id, data);
    } else {
      // Create new
      await api.createZone(data);
    }
    await fetchZones();
  }

  async function delZone(id) {
    if (!confirm('Deactivate this zone?')) return;
    try {
      await api.deleteZone(id);
      await fetchZones();
      if (selZone?.id === id) setSelZone(null);
    } catch (e) { alert(e.message); }
  }

  const metrics = [
    { icon: Thermometer, label: 'Temperature', value: sd.temperature.toFixed(1), unit: '°C', badge: getBadge.temp(sd.temperature), accent: 'var(--bl)' },
    { icon: Droplets,    label: 'Humidity',    value: sd.humidity.toFixed(0),    unit: '%',  badge: getBadge.hum(sd.humidity),     accent: 'var(--tl)' },
    { icon: Wind,        label: 'Air Quality', value: sd.air_quality.toFixed(0), unit: 'ppm',badge: getBadge.air(sd.air_quality),  accent: 'var(--vi)' },
    { icon: Volume2,     label: 'Sound Level', value: sd.sound_level.toFixed(0), unit: '',   badge: getBadge.sound(sd.sound_level),accent: 'var(--ro)' },
    { icon: Lightbulb,   label: 'Light Level', value: sd.light_level.toFixed(0), unit: '',   badge: getBadge.light(sd.light_level),accent: 'var(--am)' },
  ];

  const TABS = [
    { id: 'dashboard', label: 'Dashboard', icon: Activity  },
    { id: 'zones',     label: 'Zone Map',  icon: MapPin    },
    { id: 'controls',  label: 'Controls',  icon: Fan       },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'settings',  label: 'Settings',  icon: Settings  },
  ];

  if (appLoading) return (
    <div className="ls">
      <div style={{ textAlign: 'center' }}>
        <div className="sp" />
        <div style={{ fontWeight: 800, marginBottom: 5 }}>Initializing dashboard</div>
        <div style={{ color: 'var(--mu)', fontSize: '.85rem' }}>Connecting to monitoring system...</div>
      </div>
    </div>
  );

  if (!user) return <Login onLogin={setUser} />;

  return (
    <div>
      {/* TOP BAR */}
      <header className="topbar">
        <div className="tb-in">
          <div className="brand">
            <div className="b-icon"><Activity size={20} /></div>
            <div>
              <div className="b-name">Library Zone Monitor</div>
              <div className="b-sub">Multi-zone environment dashboard</div>
            </div>
          </div>
          <div className="tb-r">
            <div className={`bdg ${tc(alerts.length ? 'warning' : 'success')}`}>
              <Bell size={12} /> {alerts.length} alert{alerts.length !== 1 ? 's' : ''}
            </div>
            <div className="upill">
              <div className="uav"><UserCircle2 size={18} /></div>
              <div>
                <div className="uemail">{user.email}</div>
                <div className="urole">{user.role}</div>
              </div>
            </div>
            <button className="dbtn" onClick={logout}><LogOut size={14} /> Sign out</button>
          </div>
        </div>
      </header>

      <div className="wrap">
        {/* TABS */}
        <div className="tabs">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`tab${tab === id ? ' act' : ''}`} onClick={() => setTab(id)}>
              <Icon size={14} />{label}
            </button>
          ))}
        </div>

        {/* HERO */}
        <section className="hero">
          <div className="hg">
            <div>
              <div className="ht">Smart Library Environment Monitor — {zones.length} Active Zones</div>
              <div className="hbs">
                <div className="hb"><Clock3 size={13} />{fmtFull(sd.created_at)}</div>
                <div className={`hb ${tc(sd.fan_status ? 'success' : 'neutral')}`}><Fan size={13} />Fan: {sd.fan_status ? 'ON' : 'OFF'}</div>
                <div className="hb"><Sparkles size={13} />{sd.study_advice}</div>
                <div className="hb"><Activity size={13} />{refreshing ? 'Refreshing...' : 'Live · 3s'}</div>
              </div>
            </div>
            <div className="stp">
              <div style={{ fontSize: '.74rem', color: 'var(--mu)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 }}>Zone Overview</div>
              <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                <div className="bdg ts"><span style={{ width: 6, height: 6, background: 'var(--gn)', borderRadius: '50%', display: 'inline-block' }} />{zones.filter((z) => z.status === 'green').length} Optimal</div>
                <div className="bdg tw"><span style={{ width: 6, height: 6, background: 'var(--yw)', borderRadius: '50%', display: 'inline-block' }} />{zones.filter((z) => z.status === 'yellow').length} Moderate</div>
                <div className="bdg td"><span style={{ width: 6, height: 6, background: 'var(--rd)', borderRadius: '50%', display: 'inline-block' }} />{zones.filter((z) => z.status === 'red').length} Poor</div>
              </div>
              <div className="mg">
                <div className="mmc"><div className="mml">Zones</div><div className="mmv">{zones.length}</div></div>
                <div className="mmc"><div className="mml">Connection</div><div className="mmv"><Wifi size={13} style={{ verticalAlign: 'middle' }} /> Live</div></div>
                <div className="mmc"><div className="mml">Last sync</div><div className="mmv">{lastSync ? fmtTime(lastSync) : '--'}</div></div>
                <div className="mmc"><div className="mml">Records</div><div className="mmv">{summary?.total_records ?? 0}</div></div>
              </div>
            </div>
          </div>
        </section>

        {/* ===== DASHBOARD ===== */}
        {tab === 'dashboard' && (
          <>
            <div className="mstrip">{metrics.map((m) => <MC key={m.label} {...m} />)}</div>
            <div className="two">
              <div className="stk">
                <div className="card cp">
                  <div className="chd">
                    <div><div className="ct">Historical Data</div><div className="cs">All-zone sensor trends</div></div>
                    <div className="seg">
                      {['1h', '6h', '24h', '7d'].map((f) => (
                        <button key={f} className={`sbtn${tf === f ? ' act' : ''}`} onClick={() => setTf(f)}>{f}</button>
                      ))}
                    </div>
                  </div>
                  <div style={{ marginBottom: 20 }}>
                    <div style={{ fontWeight: 800, marginBottom: 9, fontSize: '.85rem' }}>Temperature & Humidity</div>
                    <ResponsiveContainer width="100%" height={230}>
                      <LineChart data={hist}>
                        <CartesianGrid stroke="rgba(255,255,255,.05)" strokeDasharray="4 4" />
                        <XAxis dataKey="time" tick={{ fill: '#7a96be', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: '#7a96be', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip content={<TT />} />
                        <Line type="monotone" dataKey="temperature" stroke="#4a8cf5" strokeWidth={2.5} dot={false} name="Temperature" />
                        <Line type="monotone" dataKey="humidity"    stroke="#2dd4bf" strokeWidth={2.5} dot={false} name="Humidity" />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                  <div style={{ fontWeight: 800, marginBottom: 9, fontSize: '.85rem' }}>Air, Sound & Light</div>
                  <ResponsiveContainer width="100%" height={230}>
                    <AreaChart data={hist}>
                      <CartesianGrid stroke="rgba(255,255,255,.05)" strokeDasharray="4 4" />
                      <XAxis dataKey="time" tick={{ fill: '#7a96be', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: '#7a96be', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip content={<TT />} />
                      <Area type="monotone" dataKey="air_quality" stroke="#9966ee" fill="rgba(153,102,238,.13)" strokeWidth={2} name="Air quality" dot={false} />
                      <Area type="monotone" dataKey="sound_level" stroke="#f43f5e" fill="rgba(244,63,94,.09)"   strokeWidth={2} name="Sound"       dot={false} />
                      <Area type="monotone" dataKey="light_level" stroke="#f59e0b" fill="rgba(245,158,11,.09)" strokeWidth={2} name="Light"       dot={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="stk">
                <div className="card cp">
                  <div className="chd">
                    <div><div className="ct">Active Alerts</div><div className="cs">Threshold violations</div></div>
                    <div className={`bdg ${tc(alerts.length ? 'warning' : 'success')}`}>{alerts.length}</div>
                  </div>
                  {alerts.length
                    ? <div className="al">
                        {alerts.map((a, i) => (
                          <div className="ai" key={i}>
                            <div className={`bdg ${tc(a.type)}`}><AlertTriangle size={12} /></div>
                            <div><div className="am2">{a.message}</div><div className="at">{a.time}</div></div>
                          </div>
                        ))}
                      </div>
                    : <div className="es">All conditions within normal range</div>}
                </div>
                <div className="card cp">
                  <div className="chd"><div><div className="ct">System Summary</div><div className="cs">Aggregated stats</div></div></div>
                  <div className="mg">
                    <div className="mmc"><div className="mml">Avg Temp</div><div className="mmv">{toNum(summary?.avg_temperature).toFixed(1)}°C</div></div>
                    <div className="mmc"><div className="mml">Avg Humidity</div><div className="mmv">{toNum(summary?.avg_humidity).toFixed(0)}%</div></div>
                    <div className="mmc"><div className="mml">Avg Air</div><div className="mmv">{toNum(summary?.avg_air_quality).toFixed(0)}</div></div>
                    <div className="mmc"><div className="mml">Fan ON</div><div className="mmv">{summary?.fan_on_count ?? 0}</div></div>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* ===== ZONES ===== */}
        {tab === 'zones' && (
          <>
            <div className="card cp" style={{ marginBottom: 18 }}>
              <div className="chd">
                <div>
                  <div className="ct">Library Zone Map</div>
                  <div className="cs">Click a zone to view detailed readings and history. Green dot = within range, red dot = out of range.</div>
                </div>
                <div style={{ display: 'flex', gap: 7 }}>
                  <button className="gbtn bsm" onClick={fetchZones}><Activity size={13} /> Refresh</button>
                  <button className="pbtn bsm" onClick={() => setZModal('new')}><Plus size={13} /> Add Zone</button>
                </div>
              </div>
              <ZoneMap zones={zones} onSelect={setSelZone} selected={selZone} />
              <div style={{ display: 'flex', gap: 14, marginTop: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ fontSize: '.73rem', color: 'var(--mu)', fontWeight: 700 }}>Score dots (L→R): Temp · Humidity · Air · Sound · Light</div>
                <div style={{ display: 'flex', gap: 10, marginLeft: 'auto' }}>
                  {[['gn', 'Optimal (4–5/5)'], ['yw', 'Moderate (3/5)'], ['rd', 'Poor (0–2/5)']].map(([c, l]) => (
                    <div key={c} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '.73rem', color: 'var(--mu)' }}>
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: `var(--${c})`, display: 'inline-block' }} />{l}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            {selZone && <ZoneDetail zone={selZone} onClose={() => setSelZone(null)} />}
          </>
        )}

        {/* ===== CONTROLS ===== */}
        {tab === 'controls' && (
          <div className="two2">
            <div className="card cp">
              <div className="chd">
                <div><div className="ct">Fan Control</div><div className="cs">Smart ventilation</div></div>
                <div className={`bdg ${tc(sd.fan_status ? 'success' : 'neutral')}`}>{sd.fan_status ? 'Running' : 'Stopped'}</div>
              </div>
              <div className="seg" style={{ marginBottom: 14 }}>
                {['auto', 'manual'].map((m) => (
                  <button key={m} className={`sbtn${fanMode === m ? ' act' : ''}`} onClick={() => setFanMode(m)}>{m}</button>
                ))}
              </div>
              {fanMode === 'manual'
                ? <button className="pbtn bfull" onClick={fanToggle}><Fan size={16} />{sd.fan_status ? 'Turn Fan OFF' : 'Turn Fan ON'}</button>
                : <div style={{ color: 'var(--mu)', fontSize: '.83rem', lineHeight: 1.7 }}>Auto mode: fan activates when temperature or air quality exceeds ESP32 thresholds.</div>}
            </div>
            <div className="card cp">
              <div className="chd"><div><div className="ct">Live Conditions</div><div className="cs">Current readings</div></div></div>
              <div className="al">
                {[
                  { icon: Thermometer, label: 'Temperature', badge: getBadge.temp(sd.temperature), val: `${sd.temperature.toFixed(1)}°C` },
                  { icon: Droplets,    label: 'Humidity',    badge: getBadge.hum(sd.humidity),     val: `${sd.humidity.toFixed(0)}%` },
                  { icon: Wind,        label: 'Air Quality', badge: getBadge.air(sd.air_quality),  val: `${sd.air_quality} ppm` },
                  { icon: Volume2,     label: 'Sound',       badge: getBadge.sound(sd.sound_level),val: `${sd.sound_level}` },
                  { icon: Lightbulb,   label: 'Light',       badge: getBadge.light(sd.light_level),val: `${sd.light_level}` },
                ].map(({ icon: Icon, label, badge, val }) => (
                  <div className="ai" key={label}>
                    <div className={`bdg ${tc(badge.t)}`}><Icon size={12} /></div>
                    <div style={{ flex: 1 }}>
                      <div className="am2">{label}: {badge.l}</div>
                      <div className="at">{val}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ===== ANALYTICS ===== */}
        {tab === 'analytics' && (
          <div className="two2">
            <div className="card cp">
              <div className="chd"><div><div className="ct">Zone Performance</div><div className="cs">Score per zone</div></div></div>
              <div className="al">
                {zones.map((z) => {
                  const c = zoneCols(z.status || 'red');
                  return (
                    <div className="ai" key={z.id} style={{ cursor: 'pointer' }} onClick={() => { setTab('zones'); setSelZone(z); }}>
                      <div className="bdg" style={{ background: c.bg, borderColor: c.border, color: c.text }}>
                        <span style={{ width: 6, height: 6, background: c.dot, borderRadius: '50%', display: 'inline-block' }} />{z.score || 0}/5
                      </div>
                      <div style={{ flex: 1 }}>
                        <div className="am2">{z.name}</div>
                        <div className="at">{z.statusLabel}</div>
                      </div>
                      <ChevronRight size={14} style={{ color: 'var(--mu)' }} />
                    </div>
                  );
                })}
                {zones.length === 0 && <div className="es">No zone data available</div>}
              </div>
            </div>
            <div className="card cp">
              <div className="chd"><div><div className="ct">System Stats</div></div></div>
              <div className="mg">
                <div className="mmc"><div className="mml">Records</div><div className="mmv">{summary?.total_records ?? 0}</div></div>
                <div className="mmc"><div className="mml">Fan ON</div><div className="mmv">{summary?.fan_on_count ?? 0}</div></div>
                <div className="mmc"><div className="mml">Avg Air</div><div className="mmv">{toNum(summary?.avg_air_quality).toFixed(0)}</div></div>
                <div className="mmc"><div className="mml">Avg Sound</div><div className="mmv">{toNum(summary?.avg_sound_level).toFixed(0)}</div></div>
                <div className="mmc"><div className="mml">Avg Light</div><div className="mmv">{toNum(summary?.avg_light_level).toFixed(0)}</div></div>
                <div className="mmc"><div className="mml">Active Zones</div><div className="mmv">{zones.length}</div></div>
              </div>
            </div>
          </div>
        )}

        {/* ===== SETTINGS ===== */}
        {tab === 'settings' && (
          <div className="two2">
            <div className="card cp">
              <div className="chd">
                <div>
                  <div className="ct">Manage Zones</div>
                  <div className="cs">Add, edit or remove zones — set individual alert emails per zone</div>
                </div>
                <button className="pbtn bsm" onClick={() => setZModal('new')}><Plus size={13} />Add Zone</button>
              </div>
              <div className="al">
                {zones.map((z) => (
                  <div className="ai" key={z.id}>
                    <div style={{ flex: 1 }}>
                      <div className="am2">{z.name}</div>
                      <div className="at">
                        {z.alert_email
                          ? `📧 ${z.alert_email}`
                          : 'No alert email — using fallback from .env'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="gbtn bsm" onClick={() => setZModal(z)}><Settings size={12} /></button>
                      <button className="dbtn bsm" onClick={() => delZone(z.id)}><X size={12} /></button>
                    </div>
                  </div>
                ))}
                {zones.length === 0 && <div className="es">No zones configured</div>}
              </div>
              <div style={{ marginTop: 16 }} className="note note-info">
                <strong>Email alerts</strong> are sent via Nodemailer when a zone's score drops to Poor (≤2/5) or Moderate (3/5). Each zone has a 10-minute cooldown. Configure <code>ALERT_EMAIL_FROM</code>, <code>ALERT_EMAIL_PASS</code>, and optionally <code>ALERT_EMAIL_TO</code> in your <code>.env</code> file.
              </div>
            </div>
            <div className="stk">
              <div className="card cp">
                <div className="chd">
                  <div><div className="ct">Account</div><div className="cs">Session details</div></div>
                  <div className="bdg ts"><ShieldCheck size={12} />Active</div>
                </div>
                <div className="fg">
                  <div className="fl ful"><label>Email</label><input className="inp" value={user.email} disabled /></div>
                  <div className="fl"><label>Role</label><input className="inp" value={user.role} disabled /></div>
                  <div className="fl"><label>API</label><input className="inp" value={API_BASE} disabled /></div>
                </div>
                <button className="dbtn" style={{ marginTop: 14 }} onClick={logout}><LogOut size={14} />Sign out</button>
              </div>
              <div className="card cp">
                <div className="chd"><div><div className="ct">Zone Scoring Rules</div><div className="cs">How zones are evaluated</div></div></div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {[
                    ['Temp',        '20–24°C'],
                    ['Humidity',    '40–60%'],
                    ['Air Quality', '≤ 1000 ppm'],
                    ['Sound',       '≤ 1500'],
                    ['Light',       '500–3000'],
                  ].map(([s, r]) => (
                    <div key={s} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--l)', fontSize: '.84rem' }}>
                      <span style={{ color: 'var(--mu)', fontWeight: 700 }}>{s}</span>
                      <span style={{ fontWeight: 700, fontFamily: 'JetBrains Mono, monospace' }}>{r}</span>
                    </div>
                  ))}
                  <div style={{ marginTop: 8, fontSize: '.77rem', color: 'var(--mu)' }}>Score 4–5 = 🟢 Optimal · Score 3 = 🟡 Moderate · Score 0–2 = 🔴 Poor</div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ZONE MODAL */}
      {zModal !== null && (
        <ZoneModal
          zone={zModal === 'new' ? null : zModal}
          onClose={() => setZModal(null)}
          onSave={saveZone}
        />
      )}
    </div>
  );
}