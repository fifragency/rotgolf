// Rotgolf online: elke match is een kamer (Durable Object) met hooguit 4 spelers.
// Het toestel van wie aan de beurt is rekent het spel uit; de kamer stuurt dat door,
// bewaakt de volgorde en onthoudt de laatste stand.
import { DurableObject } from 'cloudflare:workers';

const LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ', CODE = /^[A-Z]{4}$/, MAX = 4, BANEN = 6;
const RUST = 8000;          // zo lang mag een verbinding wegvallen voordat een ander het overneemt
const STIL = 12000;         // geen teken van leven van wie aan de beurt is
const LANG = 75000;         // beurt duurt te lang
const BEWAAR = 24 * 3600e3; // lege kamer wordt na een dag gewist

const nieuweCode = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => LETTERS[n % LETTERS.length]).join('');
const schoon = n => String(n ?? '').replace(/[^\p{L}\p{N} '-]/gu, '').replace(/'/g, '’').replace(/\s+/g, ' ').trim().slice(0, 10);

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/api/kamer' && req.method === 'POST') {
      for (let i = 0; i < 6; i++) {
        const code = nieuweCode();
        if (await env.KAMER.get(env.KAMER.idFromName(code)).openen(code)) return Response.json({ code });
      }
      return Response.json({ fout: 'Er kon geen kamer gemaakt worden' }, { status: 503 });
    }
    const m = u.pathname.match(/^\/ws\/([A-Za-z]{4})$/);
    if (m) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Alleen voor het spel', { status: 426 });
      const o = req.headers.get('Origin');
      if (o && new URL(o).host !== u.host) return new Response('Niet toegestaan', { status: 403 });
      return env.KAMER.get(env.KAMER.idFromName(m[1].toUpperCase())).fetch(req);
    }
    return new Response('Niet gevonden', { status: 404 });
  },
};

export class Kamer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.beeld = 0; // tijd van het laatste beeld van wie aan de beurt is
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => { this.k = (await ctx.storage.get('k')) || null; });
  }

  async openen(code) {
    if (!CODE.test(code) || this.k) return false;
    this.k = { code, fase: 'lobby', spelers: [], nr: 0, staat: null, extra: null, zet: 0, baas: 0, sinds: 0 };
    await this.bewaar();
    await this.ctx.storage.setAlarm(Date.now() + BEWAAR);
    return true;
  }
  bewaar() { return this.ctx.storage.put('k', this.k); }

  // ---------- verbindingen
  sockets(id, niet) {
    return this.ctx.getWebSockets().filter(w => w !== niet && w.readyState === 1 && (id === undefined || w.deserializeAttachment()?.id === id));
  }
  aan(i, niet) { const s = this.k.spelers[i]; return !!s && !s.weg && this.sockets(s.id, niet).length > 0; }
  wie(ws) { const id = ws.deserializeAttachment()?.id; return this.k ? this.k.spelers.findIndex(s => s.id === id) : -1; }
  stuur(ws, o) { try { ws.send(typeof o === 'string' ? o : JSON.stringify(o)); } catch { /* al weg */ } }
  allen(o, niet) { const t = typeof o === 'string' ? o : JSON.stringify(o); for (const w of this.sockets()) if (w !== niet && this.wie(w) >= 0) this.stuur(w, t); }
  toestand(niet, extra) {
    const k = this.k, spelers = k.spelers.map((s, i) => ({ naam: s.naam, aan: this.aan(i, niet) }));
    const host = Math.max(0, spelers.findIndex(s => s.aan));
    for (const w of this.sockets()) {
      const ik = this.wie(w);
      if (w !== niet && ik >= 0) this.stuur(w, { t: 'kamer', code: k.code, fase: k.fase, nr: k.nr, baas: k.baas, zet: k.zet, host, ik, id: k.spelers[ik].id, spelers, ...extra });
    }
    return host;
  }
  // wie rekent: degene die aan zet is, of anders de eerste die er wel is
  kies(niet) { const k = this.k; if (this.aan(k.zet, niet)) return k.zet; const i = k.spelers.findIndex((s, i) => this.aan(i, niet)); return i < 0 ? k.zet : i; }

  async fetch(req) {
    const u = new URL(req.url), [client, ws] = Object.values(new WebSocketPair());
    const weiger = async m => { ws.accept(); ws.send(JSON.stringify({ t: 'fout', m })); ws.close(4003, 'geweigerd'); return new Response(null, { status: 101, webSocket: client }); };
    const k = this.k;
    if (!k) return weiger('Deze kamer bestaat niet (meer)');
    let id = (u.searchParams.get('id') || '').replace(/[^\w-]/g, '').slice(0, 40), i = k.spelers.findIndex(s => s.id === id);
    const opnieuw = u.searchParams.get('weer') === '1';
    // zelfde browser, tweede tabblad in de wachtkamer: dat is een nieuwe speler
    if (i >= 0 && k.fase === 'lobby' && !opnieuw && this.aan(i)) { i = -1; id = ''; }
    if (i < 0) {
      if (k.fase !== 'lobby') return weiger('Deze match is al begonnen');
      if (k.spelers.length >= MAX) { const leeg = k.spelers.findIndex((s, j) => !this.aan(j)); if (leeg < 0) return weiger('Deze kamer is vol'); k.spelers.splice(leeg, 1); }
      id = crypto.randomUUID(); k.spelers.push({ id, naam: '' }); i = k.spelers.length - 1;
    }
    k.leeg = 0; const s = k.spelers[i]; s.weg = false; s.naam = schoon(u.searchParams.get('naam')) || s.naam || 'Speler ' + (i + 1);
    for (const w of this.sockets(id)) { try { w.close(4001, 'ergens anders geopend'); } catch { /* al weg */ } }
    for (const w of this.ctx.getWebSockets()) if (w.deserializeAttachment()?.id === id) w.serializeAttachment({ id: '' });
    this.ctx.acceptWebSocket(ws); ws.serializeAttachment({ id });
    if (k.fase === 'spel' && !this.aan(k.baas)) { k.baas = this.kies(); this.beeld = Date.now(); }
    await this.bewaar();
    this.toestand();
    if (k.fase === 'spel' && k.staat) { this.stuur(ws, { t: 'staat', nr: k.nr, d: k.staat, her: 1 }); if (k.extra) this.stuur(ws, k.extra); }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, m) {
    const k = this.k; if (!k || typeof m !== 'string' || m.length > 60000) return;
    const i = this.wie(ws); if (i < 0) return;
    // snelle weg: beelden van wie rekent gaan ongelezen door
    if (m[0] === 'f') { if (k.fase === 'spel' && i === k.baas) { this.beeld = Date.now(); this.allen(m, ws); } return; }
    let b; try { b = JSON.parse(m); } catch { return; }
    if (b.t === 'staat') {
      if (k.fase !== 'spel' || b.nr !== k.nr || !b.d || typeof b.d !== 'object') return;
      const eind = k.staat?.soort === 'einde';
      if (!(b.d.soort === 'hole' ? eind : i === k.baas && !eind)) return;
      return this.nieuweStaat(b.d, b.zet);
    }
    if (b.t === 'start') {
      const eind = k.fase === 'spel' && k.staat?.soort === 'einde' && b.nr === k.nr;
      if (k.fase === 'lobby') {
        if (i !== this.k.spelers.findIndex((s, j) => this.aan(j))) return;
        const er = k.spelers.filter((s, j) => this.aan(j)); if (er.length < 2) return;
        k.spelers = er; k.fase = 'spel';
      } else if (!eind) return;
      const n = Math.max(0, Math.min(BANEN - 1, b.n | 0)), a = k.spelers.length;
      k.staat = null; k.zet = n % a; k.baas = this.kies(); this.toestand();
      return this.nieuweStaat({ soort: 'hole', n, solo: !!b.solo, pts: Array(a).fill(0), inv: Array.from({ length: a }, () => []) }, n % a);
    }
    if (b.t === 'doe' && k.staat?.soort === 'einde' && !k.extra && b.nr === k.nr) {
      k.extra = { t: 'doe', nr: k.nr, wat: 'trek' }; await this.bewaar(); return this.allen(k.extra);
    }
    if (b.t === 'over' && k.fase === 'spel' && i !== k.baas && k.staat?.soort !== 'einde') {
      const nu = Date.now(); if (nu - Math.max(this.beeld, k.sinds) < STIL && nu - k.sinds < LANG) return;
      k.baas = i; this.beeld = nu; await this.bewaar(); this.toestand(null, { over: 1 }); return;
    }
    if (b.t === 'lobby' && k.fase === 'spel' && k.staat?.soort === 'einde') {
      k.fase = 'lobby'; k.staat = k.extra = null; k.nr++; k.spelers = k.spelers.filter((s, j) => this.aan(j));
      await this.bewaar(); return this.toestand();
    }
    if (b.t === 'weg') {
      if (k.fase === 'lobby') k.spelers.splice(i, 1); else k.spelers[i].weg = true;
      ws.serializeAttachment({ id: '' }); try { ws.close(1000, 'tot ziens'); } catch { /* al weg */ }
      if (k.fase === 'spel' && !this.aan(k.baas)) k.baas = this.kies();
      await this.bewaar(); this.toestand(); await this.rust();
    }
  }

  async nieuweStaat(d, zet) {
    const k = this.k; k.nr++; k.staat = d; k.extra = null; k.sinds = this.beeld = Date.now();
    k.zet = Math.max(0, Math.min(k.spelers.length - 1, zet | 0)); k.baas = this.kies();
    this.allen({ t: 'staat', nr: k.nr, d, zet: k.zet, baas: k.baas });
    await this.bewaar();
  }

  async webSocketClose(ws) { try { ws.close(); } catch { /* al dicht */ } await this.gesloten(ws); }
  async webSocketError(ws) { await this.gesloten(ws); }
  async gesloten(ws) { if (!this.k || this.wie(ws) < 0) return; this.toestand(ws); await this.ctx.storage.setAlarm(Date.now() + RUST); }
  async rust() { if (!this.sockets().length) await this.ctx.storage.setAlarm(Date.now() + BEWAAR); }

  async alarm() {
    const k = this.k; if (!k) return;
    if (!this.sockets().length) {
      if (k.leeg && Date.now() - k.leeg > BEWAAR - 60000) { this.k = null; await this.ctx.storage.deleteAll(); return; }
      if (!k.leeg) { k.leeg = Date.now(); await this.bewaar(); }
      return this.ctx.storage.setAlarm(k.leeg + BEWAAR);
    }
    k.leeg = 0;
    if (k.fase === 'spel' && !this.aan(k.baas)) { k.baas = this.kies(); this.beeld = Date.now(); }
    await this.bewaar(); this.toestand();
  }
}
