/* Scoring engine — one implementation shared by the admin hub and the player app.
 *
 * Formats (what the leaderboard ranks on)
 *   stroke      Stroke play (medal). Gross or net strokes, lowest wins.
 *   stableford  Points per hole vs (net) par, highest wins. Default table 0/1/2/3/4/5.
 *   modified    Modified Stableford (aggressive table, e.g. -3/-1/0/2/5/8), highest wins.
 *   parbogey    Par/Bogey: each hole +1 win / 0 half / -1 loss vs (net) par, highest wins.
 *
 * Handicap source (how many strokes a player receives)
 *   admin       Playing handicap set by the tournament office (fallback: index x 125/113).
 *   system36    "Super 36 / System 36" same-day handicap: par or better 2 pts, bogey 1, double+ 0;
 *               handicap = 36 - points (scaled to the number of holes). Known only from the card.
 *   peoria      Peoria: over-par total on hidden holes chosen by the admin, scaled to the round.
 *   none        Scratch, nobody receives strokes.
 * then:  allowance % (WHS recommends 95% for individual stroke play/Stableford), and a max cap.
 *
 * Hole score cap (optional): net double bogey (par + 2 + strokes received) or par + N.
 * Tie-break: countback over the final round's last 9/6/3/1 holes, or lower handicap, or shared.
 */

export const FORMAT_DEFAULT = {
  scoring: "stroke",            // stroke | stableford | modified | parbogey
  basis: "net",                 // gross | net
  handicap: "admin",            // admin | system36 | peoria | none
  allowance: 100,               // % of handicap applied
  hcp_max: 36,                  // cap on the handicap used
  max_score: "none",            // none | ndb | parplus
  max_n: 3,                     // for parplus
  points: { albatross: 5, eagle: 4, birdie: 3, par: 2, bogey: 1, double: 0 },
  points_modified: { albatross: 8, eagle: 5, birdie: 2, par: 0, bogey: -1, double: -3 },
  s36: { albatross: 2, eagle: 2, birdie: 2, par: 2, bogey: 1, double: 0 },   // Super 36 points (standard System 36)
  s36_base: 36,                 // handicap = base - points (for 18 holes; halved for 9)
  peoria_holes: [],             // hidden holes for Peoria
  tiebreak: "countback",        // countback | lowhcp | share
  qualifiers: 0,                // top N marked as qualifying
  lb_visibility: "live",        // live | final | hidden  (what players can see)
  quota: { albatross: 16, eagle: 8, birdie: 4, par: 2, bogey: 1, double: 0 },  // Quota points (gross)
  quota_base: 36,               // quota = base - handicap
  skins_carry: true,            // tied holes carry over
  erado_n: 3,                   // Erado: worst N holes dropped
  team_format: "none",          // none | bestball | chachacha | worstball | sum | average | onegrossonenet | twogrossonenet | twonetonegross | lone | liv | shamble | scramble | ambrose | foursomes | greensomes | chapman
  team_size: 2,                 // players per team
  team_count: 1,                // best N balls per hole (best ball) / best N rounds (LIV)
  hcp_round: "s36",             // handicap method for "calculated" players: s36 | stableford36 | peoria | callaway
  hcp_from_game: false,         // true: "calculated" players get their handicap from their own game card (no separate handicap round).
                                // Older tournaments (false) used a separate handicap-round card (hcp_scores).
};
export const HR_LABEL = { s36: "Super 36", stableford36: "Stableford 36", peoria: "Peoria / Double Peoria", callaway: "Callaway" };
export const HR_HELP = {
  s36: "Points per hole vs par (standard: par or better 2, bogey 1, double+ 0). Handicap = 36 − points.",
  stableford36: "Gross Stableford points (eagle 4, birdie 3, par 2, bogey 1). Handicap = 36 − points; strong rounds can earn a lower handicap than Super 36.",
  peoria: "Over-par strokes on hidden holes (each capped at double bogey), scaled to the round, × 80%. Pick 6 holes for Peoria or 12 for Double Peoria; players don't see which.",
  callaway: "Gross score sets how many worst holes are deducted (holes 17 and 18 never count, each hole capped at double par), plus the −2…+2 adjustment from the Callaway table.",
};
/** Is this player's handicap worked out from their game card? (player.hcp_mode "super36" = calculated) */
export const calcFromGame = (fmt, player) => !!(fmt && fmt.hcp_from_game && player && player.hcp_mode === "super36");
/** A calculated player's handicap from one round of their game card. card: Map("round-hole" -> strokes). Returns roundHandicap's result. */
export function gameHandicap(fmt, holes, card, round = 1) {
  return roundHandicap(fmt, holes, new Map(holes.filter(h => card && card.get(`${round}-${h.hole}`)).map(h => [h.hole, card.get(`${round}-${h.hole}`)])));
}
/** Handicap from a card. Used for a separate handicap round (older events) and, with hcp_from_game, for the game card itself. card: Map(hole -> strokes). Returns { hcp (null until complete), est, played, n } */
export function roundHandicap(fmt, holes, card) {
  const m = fmt.hcp_round || "s36", n = holes.length, rows = holes.map(h => ({ h, s: card.get(h.hole) })), pl = rows.filter(x => x.s), played = pl.length;
  let est = null;
  if (m === "s36" || m === "stableford36") {
    const t = m === "s36" ? fmt.s36 : { albatross: 5, eagle: 4, birdie: 3, par: 2, bogey: 1, double: 0 };
    const pts = pl.reduce((a, x) => a + s36Points(x.s, x.h.par, t), 0), full = Math.round((fmt.s36_base ?? 36) * n / 18);
    est = played ? Math.max(0, Math.round((full * played / n - pts) * n / played)) : null;
    if (played === n) est = Math.max(0, full - pts);
  } else if (m === "peoria") {
    const ph = rows.filter(x => (fmt.peoria_holes || []).includes(x.h.hole)), got = ph.filter(x => x.s);
    const over = got.reduce((a, x) => a + Math.min(Math.max(x.s - x.h.par, 0), 2), 0);
    est = ph.length && got.length ? Math.max(0, Math.round(over * (n / ph.length) * (ph.length / got.length) * 0.8)) : null;
    if (ph.length && got.length === ph.length && played === n) est = Math.max(0, Math.round(over * n / ph.length * 0.8));
  } else if (m === "callaway") {
    if (played) {
      const scale = 18 / n, par = holes.reduce((a, h) => a + h.par, 0);
      const capped = pl.map(x => ({ hole: x.h.hole, v: Math.min(x.s, 2 * x.h.par) }));
      const gross = Math.round(capped.reduce((a, x) => a + x.v, 0) * (n / played) * scale) - Math.round((par * scale) - 72);
      const band = Math.max(0, Math.ceil((gross - 75) / 5));                       // 73-75: ½, 76-80: 1, 81-85: 1½ ...
      const halves = gross <= 72 ? 0 : gross <= 75 ? 1 : 1 + band;
      const adj = gross <= 72 ? 0 : gross <= 75 ? (gross - 74) : ((gross - 76) % 5) - 2;
      const worst = capped.filter(x => x.hole < (n === 18 ? 17 : n + 1)).map(x => x.v).sort((a, b) => b - a);
      let ded = 0; for (let i = 0; i < Math.floor(halves / 2); i++) ded += worst[i] || 0;
      if (halves % 2) ded += Math.ceil((worst[Math.floor(halves / 2)] || 0) / 2);
      est = Math.max(0, Math.round((ded + adj) / scale));
    }
  }
  return { hcp: played === n ? est : null, est, played, n };
}
export const ONE_BALL = new Set(["scramble", "ambrose", "foursomes", "greensomes", "chapman"]);
/** WHS-recommended handicap allowances (Rules of Handicapping, Appendix C) and team handicap shares */
export function recommendedAllowance(f) {
  const t = f.team_format || "none", sz = f.team_size || 2;
  if (t === "none") return f.scoring === "quota" || f.scoring === "skins" ? 100 : 95;
  if (t === "bestball" || t === "shamble" || t === "chachacha") return f.scoring === "parbogey" ? 90 : 85;
  if (ONE_BALL.has(t)) return 100;   // shares below already encode the team allowance
  return 100;
}
export function teamShares(f) {
  const t = f.team_format, sz = f.team_size || 2;
  if (t === "foursomes") return [0.5, 0.5];
  if (t === "greensomes" || t === "chapman") return [0.6, 0.4];
  if (t === "ambrose") return Array(sz).fill(1 / (2 * sz));                       // NZ Ambrose: combined / (2 x players)
  if (t === "scramble") return sz >= 4 ? [0.25, 0.2, 0.15, 0.1] : sz === 3 ? [0.3, 0.2, 0.1] : [0.35, 0.15];
  return [];
}

export function normaliseFormat(f, city) {
  const out = { ...FORMAT_DEFAULT, ...(f || {}) };
  out.points = { ...FORMAT_DEFAULT.points, ...((f || {}).points || {}) };
  out.points_modified = { ...FORMAT_DEFAULT.points_modified, ...((f || {}).points_modified || {}) };
  out.s36 = { ...FORMAT_DEFAULT.s36, ...((f || {}).s36 || {}) };
  if (!f || !f.handicap) out.handicap = city && city.handicap_method === "super36" ? "system36" : "admin";
  return out;
}

export const LABELS = {
  scoring: { stroke: "Stroke play", stableford: "Stableford", modified: "Modified Stableford", parbogey: "Par / Bogey", quota: "Quota", skins: "Skins", eclectic: "Eclectic (best of rounds)", erado: "Erado (drop worst holes)" },
  team: { none: "Individual", bestball: "Best ball / Four-ball (better ball)", chachacha: "Cha Cha Cha (1-2-3 best balls)", worstball: "Worst ball", sum: "Team sum (all scores count)", average: "Team average",
    onegrossonenet: "One gross + one net", twogrossonenet: "Two gross + one net", twonetonegross: "Two net + one gross", lone: "Lone Ranger (rotating money ball)", liv: "LIV (best rounds count)", shamble: "Shamble (best drive, then own ball)",
    scramble: "Scramble (Texas / captain's choice)", ambrose: "Ambrose (handicap scramble)", foursomes: "Alternate shot (foursomes)", greensomes: "Greensomes", chapman: "Chapman (Pinehurst)" },
  handicap: { admin: "Player handicaps (set number or calculated)", system36: "Super 36 from the game card (legacy)", peoria: "Peoria", none: "Scratch (no handicap)" },
  max_score: { none: "No cap", ndb: "Net double bogey", parplus: "Par + N" },
  tiebreak: { countback: "Countback (last 9, 6, 3, 1)", lowhcp: "Lower handicap wins", share: "Ties shared" },
};

const higherWins = f => ["stableford","modified","parbogey","quota","skins"].includes(f.scoring);

/** strokes received on a hole: handicap spread by stroke index across n holes */
export function received(hcp, si, n) {
  if (!hcp) return 0;
  const sign = hcp < 0 ? -1 : 1, a = Math.abs(hcp);
  const base = Math.floor(a / n), extra = a % n;
  // plus handicaps give strokes back starting from the easiest holes
  const gets = sign > 0 ? si <= extra : si > n - extra;
  return sign * (base + (gets ? 1 : 0));
}

function s36Points(strokes, par, t = FORMAT_DEFAULT.s36) {
  const d = strokes - par;
  return d <= -3 ? t.albatross : d === -2 ? t.eagle : d === -1 ? t.birdie : d === 0 ? t.par : d === 1 ? t.bogey : t.double;
}

function pointsFor(diffVsTarget, table) {
  // diffVsTarget = target - strokes  (target = par [+ strokes received when net])
  if (diffVsTarget >= 3) return table.albatross;
  if (diffVsTarget === 2) return table.eagle;
  if (diffVsTarget === 1) return table.birdie;
  if (diffVsTarget === 0) return table.par;
  if (diffVsTarget === -1) return table.bogey;
  return table.double;
}

export function resultName(strokes, par) {
  if (!strokes) return "";
  if (strokes === 1) return "Ace";
  const d = strokes - par;
  return d <= -3 ? "Albatross" : d === -2 ? "Eagle" : d === -1 ? "Birdie" : d === 0 ? "Par" : d === 1 ? "Bogey" : d === 2 ? "Double" : `+${d}`;
}

/**
 * Score one player.
 * holes: [{hole, par, stroke_index}] (only holes in play, sorted)
 * card:  Map("round-hole" -> strokes)
 * player: {playing_handicap, handicap_index}
 */
export function scorePlayer(fmt, holes, rounds, card, player) {
  const n = holes.length, perRound = [];
  let tGross = 0, tPar = 0, tPlayed = 0, tMetric = 0, tHcp = 0, complete = true;
  const baseHcp = player.playing_handicap ?? (player.handicap_index != null ? Math.round(player.handicap_index * 125 / 113) : 0);

  for (let r = 1; r <= rounds; r++) {
    const rows = holes.map(h => ({ h, s: card.get(`${r}-${h.hole}`) }));
    const played = rows.filter(x => x.s);
    // ---- handicap for this round
    let hcp = 0, hcpKnown = true;
    if (fmt.handicap === "admin" && calcFromGame(fmt, player)) {
      // calculated in the game: this round's own card sets the handicap (estimate while in progress, final when all holes are in)
      const rh = roundHandicap(fmt, holes, new Map(played.map(x => [x.h.hole, x.s])));
      hcp = rh.hcp ?? rh.est ?? 0; hcpKnown = rh.hcp != null;
    }
    else if (fmt.handicap === "admin") hcp = n === 18 ? baseHcp : Math.round(baseHcp * n / 18);
    else if (fmt.handicap === "system36") {
      const pts = played.reduce((t, x) => t + s36Points(x.s, x.h.par, fmt.s36), 0);
      const full = Math.round((fmt.s36_base ?? 36) * n / 18);    // 36 on 18 holes, 18 on 9
      // running estimate while the round is in progress, exact once all holes are in
      hcp = played.length ? Math.round((full * played.length / n - pts) * n / played.length) : 0;
      if (played.length === n) hcp = full - pts;
      if (hcp < 0) hcp = 0;
      hcpKnown = played.length === n;
    } else if (fmt.handicap === "peoria") {
      const ph = holes.filter(h => fmt.peoria_holes.includes(h.hole));
      const got = ph.map(h => ({ h, s: card.get(`${r}-${h.hole}`) })).filter(x => x.s);
      const over = got.reduce((t, x) => t + Math.min(Math.max(x.s - x.h.par, 0), 2), 0); // each Peoria hole capped at double bogey
      hcp = ph.length ? Math.round(over * n / ph.length) : 0;
      hcpKnown = ph.length > 0 && got.length === ph.length;
    }
    if (fmt.handicap !== "none") hcp = Math.round(hcp * (fmt.allowance ?? 100) / 100);
    const cap = fmt.hcp_max != null ? Math.round(fmt.hcp_max * n / 18) : null;
    if (cap != null && hcp > cap) hcp = cap;
    const useNet = fmt.basis === "net" && fmt.handicap !== "none";

    // ---- per hole
    const holesOut = rows.map(({ h, s }) => {
      const rec = useNet ? received(hcp, Math.min(h.stroke_index, n), n) : 0;
      if (!s) return { hole: h.hole, par: h.par, si: h.stroke_index, rec, strokes: null };
      let capped = s;
      if (fmt.max_score === "ndb") capped = Math.min(s, h.par + 2 + Math.max(rec, 0));
      else if (fmt.max_score === "parplus") capped = Math.min(s, h.par + (fmt.max_n || 3));
      const target = h.par + rec;
      let metric;
      if (fmt.scoring === "stroke") metric = capped - rec;                       // net strokes on the hole
      else if (fmt.scoring === "stableford") metric = pointsFor(target - capped, fmt.points);
      else if (fmt.scoring === "modified") metric = pointsFor(target - capped, fmt.points_modified);
      else if (fmt.scoring === "quota") metric = pointsFor(h.par - capped, fmt.quota || FORMAT_DEFAULT.quota);  // gross points
      else if (fmt.scoring === "parbogey") metric = capped < target ? 1 : capped === target ? 0 : -1;
      else metric = capped - rec - h.par;                                           // skins / eclectic / erado: net to par
      return { hole: h.hole, par: h.par, si: h.stroke_index, rec, strokes: s, capped, metric, s36: s36Points(s, h.par, fmt.s36), result: resultName(s, h.par) };
    });
    const pl = holesOut.filter(x => x.strokes);
    const gross = pl.reduce((t, x) => t + x.strokes, 0);
    const adj = pl.reduce((t, x) => t + x.capped, 0);
    const parPlayed = pl.reduce((t, x) => t + x.par, 0);
    const recPlayed = pl.reduce((t, x) => t + x.rec, 0);
    let metric = fmt.scoring === "stroke" ? adj - recPlayed : pl.reduce((t, x) => t + x.metric, 0);
    if (fmt.scoring === "quota") metric -= Math.round((Math.round((fmt.quota_base ?? 36) * n / 18) - hcp) * pl.length / n);   // points minus (pro-rated) quota
    if (fmt.scoring === "erado") { const v = pl.map(x => x.metric).sort((a, b) => b - a); metric = v.slice(Math.min(fmt.erado_n || 0, Math.max(0, v.length - 1))).reduce((t, x) => t + x, 0); }
    perRound.push({ round: r, holes: holesOut, played: pl.length, gross, adj, toPar: adj - parPlayed, netToPar: adj - parPlayed - recPlayed, hcp, hcpKnown, metric });
    tGross += gross; tPar += parPlayed; tPlayed += pl.length; tHcp += hcp;
    tMetric += fmt.scoring === "stroke" ? adj - recPlayed - parPlayed : metric; // stroke ranks on net/gross to par so in-progress cards compare fairly
    if (pl.length < n) complete = false;
  }
  if (fmt.scoring === "eclectic") {     // best net-to-par on each hole across all rounds
    const best = holes.map(h => { const v = perRound.map(r => r.holes.find(x => x.hole === h.hole)).filter(x => x && x.strokes).map(x => x.metric); return v.length ? Math.min(...v) : null; });
    tMetric = best.filter(x => x != null).reduce((t, x) => t + x, 0); tPlayed = best.filter(x => x != null).length; complete = tPlayed === n;
    perRound.forEach(r => r.eclectic = true); 
    return finish();
  }
  return finish();
  function finish(){
  const last = perRound[perRound.length - 1];
  return {
    rounds: perRound, played: tPlayed, total: n * rounds, complete,
    gross: tGross, toPar: perRound.reduce((t, r) => t + r.toPar, 0),
    hcp: tHcp, hcpKnown: perRound.every(r => r.hcpKnown),
    net: complete && fmt.scoring === "stroke" ? perRound.reduce((t, r) => t + r.adj, 0) - (fmt.basis === "net" && fmt.handicap !== "none" ? tHcp : 0) : null,
    metric: tMetric,                                     // what the leaderboard ranks on
    countback: last ? [9, 6, 3, 1].map(k => {             // final round, last k holes
      const tail = last.holes.slice(-Math.min(k, last.holes.length)).filter(x => x.strokes);
      return tail.reduce((t, x) => t + (fmt.scoring === "stroke" ? x.capped - x.rec : x.metric), 0);
    }) : [],
    total: fmt.scoring === "eclectic" ? n : n * rounds,
  };
  }
}

/** Rank a whole field. players: [{id, full_name, home_club, playing_handicap, handicap_index, ...}] */
export function leaderboard(fmt, holes, rounds, players, cardsByPlayer) {
  if (fmt.team_format && fmt.team_format !== "none") return teamLeaderboard(fmt, holes, rounds, players, cardsByPlayer);
  const rows = players.map(p => ({ ...p, sc: scorePlayer(fmt, holes, rounds, cardsByPlayer.get(p.id) || new Map(), p) }));
  if (fmt.scoring === "skins") applySkins(fmt, rows);
  return rank(fmt, rows);
}
/** Skins: lowest unique (net) score on a hole wins it; ties carry over when on. Decided once everyone who has started has played the hole. */
function applySkins(fmt, rows) {
  const live = rows.filter(r => r.sc.played);
  rows.forEach(r => { r.sc.metric = 0; r.sc.skins = []; });
  let pot = 0;
  const R = live.length ? live[0].sc.rounds.length : 0;
  for (let ri = 0; ri < R; ri++) {
    const H = live[0].sc.rounds[ri].holes.length;
    for (let hi = 0; hi < H; hi++) {
      const sc = live.map(r => ({ r, x: r.sc.rounds[ri].holes[hi] }));
      if (!sc.length || sc.some(o => !o.x.strokes)) continue;
      pot += 1;
      const low = Math.min(...sc.map(o => o.x.metric)), win = sc.filter(o => o.x.metric === low);
      if (win.length === 1) { win[0].r.sc.metric += pot; win[0].r.sc.skins.push(`R${ri + 1} H${sc[0].x.hole}${pot > 1 ? ` (×${pot})` : ""}`); pot = 0; }
      else if (!fmt.skins_carry) pot = 0;
    }
  }
  rows.forEach(r => r.sc.countback = [0, 0, 0, 0]);
}
/** Team formats. Rows look like player rows (id "t:<team>") so every table can show them. */
export function teamLeaderboard(fmt, holes, rounds, players, cardsByPlayer) {
  const groups = new Map();
  players.forEach(p => { const t = (p.team || "").trim() || `Unassigned: ${p.full_name}`; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(p); });
  const t = fmt.team_format, n = holes.length, pts = higherWins(fmt) && fmt.scoring !== "skins";
  const rows = [...groups].map(([name, mem]) => {
    mem.sort((a, b) => a.id - b.id);
    const base = { id: "t:" + name, team: name, full_name: name, home_club: mem.map(m => m.full_name.split(" ")[0]).join(" · "), members: mem, is_me: mem.some(m => m.is_me), captain: mem[0].id };
    if (ONE_BALL.has(t)) {    // one team card (kept on the captain), team handicap from members' shares
      const sh = teamShares(fmt), hs = mem.map(m => m.playing_handicap ?? (m.handicap_index != null ? Math.round(m.handicap_index * 125 / 113) : 0)).sort((a, b) => a - b);
      const teamHcp = Math.round(hs.reduce((s2, h, i) => s2 + h * (t === "ambrose" ? sh[0] : (sh[i] || 0)), 0));
      return { ...base, sc: scorePlayer({ ...fmt, handicap: fmt.handicap === "none" ? "none" : "admin", allowance: 100 }, holes, rounds, cardsByPlayer.get(mem[0].id) || new Map(), { playing_handicap: teamHcp }) };
    }
    const ms = mem.map(m => scorePlayer(fmt.scoring === "skins" ? { ...fmt, scoring: "stroke" } : fmt, holes, rounds, cardsByPlayer.get(m.id) || new Map(), m));
    if (t === "liv") {     // best N member rounds
      const k = Math.max(1, fmt.team_count || 3), per = [];
      let metric = 0, played = 0, complete = true;
      for (let r = 0; r < rounds; r++) {
        const v = ms.map(sc => sc.rounds[r]).filter(x => x.played).map(x => fmt.scoring === "stroke" ? x.netToPar : x.metric).sort((a, b) => pts ? b - a : a - b).slice(0, k);
        metric += v.reduce((s2, x) => s2 + x, 0); played += ms.reduce((s2, sc) => s2 + sc.rounds[r].played, 0); if (v.length < Math.min(k, mem.length)) complete = false;
      }
      return { ...base, sc: { rounds: ms[0].rounds.map(r => ({ ...r, holes: r.holes.map(h => ({ ...h, strokes: null })) })), played, total: n * rounds * mem.length, complete: complete && ms.every(s2 => s2.complete), gross: ms.reduce((s2, x) => s2 + x.gross, 0), hcp: 0, hcpKnown: true, metric, countback: [0, 0, 0, 0], net: null } };
    }
    const perRound = []; let metric = 0, played = 0, gross = 0;
    for (let r = 0; r < rounds; r++) {
      const hOut = holes.map((h, hi) => {
        const xs = ms.map((sc, mi) => ({ mi, x: sc.rounds[r].holes[hi] })).filter(o => o.x.strokes);
        const val = o => pts ? o.x.metric : (o.x.capped - o.x.rec - o.x.par);       // per-hole value: points, or net to par
        const gv = o => o.x.capped - o.x.par;                                          // gross to par
        const better = (a, b) => pts ? b - a : a - b;
        const best = (arr, f, k) => arr.map(f).sort(better).slice(0, k);
        let need = 1, v = null;
        if (t === "bestball" || t === "shamble") { need = Math.min(fmt.team_count || 1, mem.length); if (xs.length >= need) v = best(xs, val, need).reduce((a, b) => a + b, 0); }
        else if (t === "chachacha") { need = Math.min((hi % 3) + 1, mem.length); if (xs.length >= need) v = best(xs, val, need).reduce((a, b) => a + b, 0); }
        else if (t === "worstball") { need = mem.length; if (xs.length >= need) v = best(xs, val, need).pop(); }
        else if (t === "sum") { need = mem.length; if (xs.length >= need) v = xs.map(val).reduce((a, b) => a + b, 0); }
        else if (t === "average") { need = mem.length; if (xs.length >= need) v = Math.round(xs.map(val).reduce((a, b) => a + b, 0) / xs.length * 10) / 10; }
        else if (t === "onegrossonenet") { need = Math.min(2, mem.length); if (xs.length >= need) v = best(xs, gv, 1)[0] + best(xs, val, 1)[0]; }
        else if (t === "twogrossonenet" || t === "twonetonegross") {
          need = Math.min(3, mem.length);
          if (xs.length >= need) { let bestV = null; const gN = t === "twogrossonenet" ? 2 : 1;
            const pick = (used, left, acc) => { if (!left.length) { if (bestV == null || better(acc, bestV) < 0) bestV = acc; return; }
              const [kind, ...rest] = left; xs.forEach(o => { if (!used.has(o.mi)) { used.add(o.mi); pick(used, rest, acc + (kind === "g" ? gv(o) : val(o))); used.delete(o.mi); } }); };
            const kinds = [...Array(gN).fill("g"), ...Array(3 - gN).fill("n")].slice(0, need); pick(new Set(), kinds, 0); v = bestV; } }
        else if (t === "lone") { const ranger = (hi + r * n) % mem.length; need = Math.min(2, mem.length);
          const lr = xs.find(o => o.mi === ranger); if (lr && xs.length >= need) v = val(lr) + (mem.length > 1 ? best(xs.filter(o => o.mi !== ranger), val, 1)[0] : 0); }
        return { hole: h.hole, par: h.par, si: h.stroke_index, rec: 0, strokes: v == null ? null : v, metric: v, capped: v };
      });
      const pl = hOut.filter(x => x.strokes != null);
      const m = pl.reduce((a, x) => a + x.metric, 0);
      perRound.push({ round: r + 1, holes: hOut, played: pl.length, gross: 0, metric: m, hcp: 0, hcpKnown: true, toPar: m, netToPar: m, team: true });
      metric += m; played += pl.length;
    }
    gross = ms.reduce((a, x) => a + x.gross, 0);
    const last = perRound[perRound.length - 1];
    return { ...base, sc: { rounds: perRound, played, total: n * rounds, complete: played === n * rounds, gross, toPar: metric, hcp: 0, hcpKnown: true, metric: Math.round(metric * 10) / 10, net: null,
      countback: [9, 6, 3, 1].map(k => last.holes.slice(-Math.min(k, n)).filter(x => x.strokes != null).reduce((a, x) => a + x.metric, 0)) } };
  });
  if (fmt.scoring === "skins") applySkins(fmt, rows);
  return rank(fmt, rows);
}
function rank(fmt, rows) {
  const hi = higherWins(fmt);
  const started = rows.filter(r => r.sc.played > 0), notStarted = rows.filter(r => r.sc.played === 0);
  const cmp = (a, b) => {
    let d = hi ? b.sc.metric - a.sc.metric : a.sc.metric - b.sc.metric;
    if (d) return d;
    if (fmt.tiebreak === "countback" && a.sc.complete && b.sc.complete) {
      for (let i = 0; i < 4; i++) { d = hi ? b.sc.countback[i] - a.sc.countback[i] : a.sc.countback[i] - b.sc.countback[i]; if (d) return d; }
    } else if (fmt.tiebreak === "lowhcp") { d = a.sc.hcp - b.sc.hcp; if (d) return d; }
    return 0;
  };
  started.sort((a, b) => cmp(a, b) || b.sc.played - a.sc.played || a.full_name.localeCompare(b.full_name));
  let prev = null;
  started.forEach((r, i) => { r.pos = prev && cmp(prev, r) === 0 ? prev.pos : i + 1; prev = r; });
  started.forEach(r => { r.tie = started.filter(x => x.pos === r.pos).length > 1; });
  notStarted.sort((a, b) => a.full_name.localeCompare(b.full_name)).forEach(r => { r.pos = null; });
  return [...started, ...notStarted];
}

/** How the main number is shown */
export function fmtMetric(fmt, sc) {
  if (!sc.played) return "–";
  if (fmt.scoring === "skins") return `${sc.metric} skin${sc.metric === 1 ? "" : "s"}`;
  if (fmt.scoring === "quota") { const v = sc.metric; return v === 0 ? "0" : v > 0 ? `+${v}` : `${v}`; }
  if (fmt.scoring === "eclectic" || fmt.scoring === "erado" || (fmt.team_format && fmt.team_format !== "none" && !ONE_BALL.has(fmt.team_format) && fmt.scoring === "stroke")) { const v = Math.round(sc.metric * 10) / 10; return v === 0 ? "Even" : v > 0 ? `+${v}` : `${v}`; }
  if (fmt.scoring === "stroke") { const v = sc.metric; return v === 0 ? "Even" : v > 0 ? `+${v}` : `${v}`; }
  if (fmt.scoring === "parbogey") { const v = sc.metric; return v === 0 ? "AS" : v > 0 ? `${v} up` : `${-v} down`; }
  return `${sc.metric} pts`;
}
export const metricLabel = fmt => fmt.scoring === "stroke" || fmt.scoring === "eclectic" || fmt.scoring === "erado" ? (fmt.basis === "net" && fmt.handicap !== "none" ? "Net to par" : "To par")
  : fmt.scoring === "parbogey" ? "vs par" : fmt.scoring === "skins" ? "Skins" : fmt.scoring === "quota" ? "vs quota" : "Points";

/** Plain-English explanation for players */
export function explain(fmt, holesN, rounds) {
  const parts = [];
  const net = fmt.basis === "net" && fmt.handicap !== "none";
  if (fmt.scoring === "stroke") parts.push(`<b>${net ? "Net" : "Gross"} stroke play</b>: every stroke counts${net ? ", minus your handicap" : ""}. Lowest total wins.`);
  if (fmt.scoring === "stableford" || fmt.scoring === "modified") {
    const t = fmt.scoring === "modified" ? fmt.points_modified : fmt.points;
    parts.push(`<b>${LABELS.scoring[fmt.scoring]}</b>${net ? " (net)" : ""}: points on each hole: albatross ${t.albatross}, eagle ${t.eagle}, birdie ${t.birdie}, par ${t.par}, bogey ${t.bogey}, double or worse ${t.double}. Most points wins.`);
  }
  if (fmt.scoring === "quota") { const q = fmt.quota || FORMAT_DEFAULT.quota; parts.push(`<b>Quota</b>: your target is ${Math.round((fmt.quota_base ?? 36) * holesN / 18)} minus your handicap. Points per hole (gross): bogey ${q.bogey}, par ${q.par}, birdie ${q.birdie}, eagle ${q.eagle}. Beat your quota by the most to win.`); }
  if (fmt.scoring === "skins") parts.push(`<b>Skins</b>: win a hole outright with the lowest ${net ? "net " : ""}score to take a skin${fmt.skins_carry ? "; tied holes carry over to the next hole" : ""}. Most skins wins.`);
  if (fmt.scoring === "eclectic") parts.push(`<b>Eclectic</b>: across all ${rounds} rounds only your best ${net ? "net " : ""}score on each hole counts. Lowest total to par wins.`);
  if (fmt.scoring === "erado") parts.push(`<b>Erado</b>: ${net ? "net " : ""}stroke play, but your worst ${fmt.erado_n} holes are wiped off. Lowest total to par wins.`);
  const T = fmt.team_format || "none";
  if (T !== "none") {
    const what = { bestball: `the best ${fmt.team_count > 1 ? fmt.team_count + " scores" : "score"} on each hole counts`, chachacha: "the best 1, then 2, then 3 scores count, rotating each hole", worstball: "the worst score on each hole counts",
      sum: "every player's score counts", average: "the team's average score counts", onegrossonenet: "the lowest gross plus the lowest net score count", twogrossonenet: "the two lowest gross and one lowest net (different players) count",
      twonetonegross: "the two lowest net and one lowest gross (different players) count", lone: "the rotating Lone Ranger's score plus the best other score count", liv: `the best ${fmt.team_count || 3} rounds of the team count`,
      shamble: "everyone plays from the best drive, then the best score counts", scramble: "everyone hits, the team picks the best shot each time; one team score per hole", ambrose: "a scramble with a team handicap (combined handicaps ÷ twice the team size)",
      foursomes: "partners take alternate shots with one ball; one team score", greensomes: "both drive, pick the best, then alternate shots; one team score", chapman: "both drive, swap for second shots, pick the best ball, then alternate; one team score" }[T];
    parts.push(`<b>Team format: ${LABELS.team[T]}</b> (teams of ${fmt.team_size}): ${what}.${ONE_BALL.has(T) ? " Any team member can enter the team card." : ""}`);
  }
  if (fmt.scoring === "parbogey") parts.push(`<b>Par / Bogey</b>: beat ${net ? "net " : ""}par on a hole to win it (+1), match it to halve (0), lose it (−1). Best total wins.`);
  if (fmt.handicap === "system36") { const t = fmt.s36, base = Math.round((fmt.s36_base ?? 36) * holesN / 18);
    parts.push(`<b>Super 36</b>: your handicap is worked out from today's card. Points per hole: albatross ${t.albatross}, eagle ${t.eagle}, birdie ${t.birdie}, par ${t.par}, bogey ${t.bogey}, double or worse ${t.double}. Handicap = ${base} − your points (never below 0).`); }
  if (fmt.handicap === "admin" && net) parts.push(fmt.hcp_from_game
    ? `Your <b>handicap</b> is either an approved number set by the tournament admin, or <b>calculated from your own scorecard in this game</b> (${HR_LABEL[fmt.hcp_round || "s36"]}); there's no separate handicap round${fmt.allowance !== 100 ? ` (${fmt.allowance}% allowance applied)` : ""}. Strokes are given on the holes with the lowest index first.`
    : `Your <b>handicap</b> comes from the tournament admin: either an approved number, or the result of your <b>Super 36 handicap round</b>${fmt.allowance !== 100 ? ` (${fmt.allowance}% allowance applied)` : ""}. Strokes are given on the holes with the lowest index first.`);
  if (fmt.handicap === "admin" && fmt.hcp_from_game) parts.push(`<b>Calculated handicaps</b> (${HR_LABEL[fmt.hcp_round || "s36"]}): ${HR_HELP[fmt.hcp_round || "s36"]} It shows as an estimate (~) while the round is in progress and is final once all holes are in.`);
  else if (fmt.handicap === "admin") { const t = fmt.s36, base = Math.round((fmt.s36_base ?? 36) * holesN / 18);
    parts.push(`<b>Super 36 handicap round</b> points: albatross ${t.albatross}, eagle ${t.eagle}, birdie ${t.birdie}, par ${t.par}, bogey ${t.bogey}, double or worse ${t.double}. Handicap = ${base} − points.`); }
  if (fmt.handicap === "peoria") parts.push(`<b>Peoria</b>: your handicap comes from your score on ${fmt.peoria_holes.length || "secret"} hidden holes, revealed when play finishes.`);
  if (fmt.max_score === "ndb") parts.push(`Hole scores are capped at <b>net double bogey</b>.`);
  if (fmt.max_score === "parplus") parts.push(`Hole scores are capped at <b>par + ${fmt.max_n}</b>.`);
  parts.push(`${rounds} round${rounds > 1 ? "s" : ""} of ${holesN} holes. Ties: ${LABELS.tiebreak[fmt.tiebreak].toLowerCase()}.${fmt.qualifiers ? ` Top ${fmt.qualifiers} make the cut.` : ""}`);
  return parts;
}

/** Prize categories: [{ id, name, gender: "any"|"M"|"F", hmin, hmax }] (handicap bounds optional, inclusive).
 *  basis "playing" uses the handicap used for the game (set number / handicap round), "index" the handicap index. */
export function inCategory(cat, p, basis = "playing") {
  if (!cat) return true;
  if (cat.gender && cat.gender !== "any" && p.gender !== cat.gender) return false;
  const set = v => v != null && v !== "";
  if (set(cat.amin) || set(cat.amax)) {
    if (!set(p.age)) return false;
    if (set(cat.amin) && +p.age < +cat.amin) return false;
    if (set(cat.amax) && +p.age > +cat.amax) return false;
  }
  const hasRange = cat.hmin != null && cat.hmin !== "" || cat.hmax != null && cat.hmax !== "";
  if (!hasRange) return true;
  const h = basis === "index" ? p.handicap_index : p.playing_handicap;
  if (h == null || h === "") return false;
  if (cat.hmin != null && cat.hmin !== "" && +h < +cat.hmin) return false;
  if (cat.hmax != null && cat.hmax !== "" && +h > +cat.hmax) return false;
  return true;
}
/* ---- Prize rules (format.prize_rules) ----
 * 1. Everyone plays the Overall, ranked on best gross.
 * 2. Women and age categories are "own group" categories: a player who belongs to one (by gender / age) plays only
 *    the Overall and that category, never the handicap (or other open) categories.
 * 3. One prize per player: the Overall winner is decided first, then each category in its listed order;
 *    a player who has already won is shown in later categories but the next player leads that category. */
const setv = v => v != null && v !== "";
export const ownGroup = cat => !!cat && (cat.gender === "F" || setv(cat.amin) || setv(cat.amax));
const inGroup = (cat, p) => inCategory({ ...cat, hmin: null, hmax: null }, p);   // by gender / age only
/** Does player p compete in category cat (null = Overall), taking the prize rules into account? */
export function playsIn(format, cat, p, basis) {
  if (!cat) return true;
  if (!inCategory(cat, p, basis)) return false;
  if (!format || !format.prize_rules || ownGroup(cat)) return true;
  return !(format.categories || []).some(k => ownGroup(k) && inGroup(k, p));
}
/** Ranking used for the Overall board: best gross under the prize rules, otherwise the tournament's own format. */
export function overallFormat(fmt) {
  return fmt && fmt.prize_rules && (!fmt.team_format || fmt.team_format === "none") ? rankFormat(fmt, { rank: "gross" }) : fmt;
}
/** boards: [{ key, name, rows }] in prize order (Overall first). Returns Map player id -> { key, name } of the prize that player takes. */
export function prizeWinners(boards) {
  const won = new Map();
  for (const b of boards) { const r = (b.rows || []).find(x => x.sc && x.sc.played > 0 && !won.has(x.id)); if (r) won.set(r.id, { key: b.key, name: b.name }); }
  return won;
}
/** Positions for one board with players who won a different prize set aside (they keep their row, marked wonElsewhere). */
export function applyPrizes(rows, won, key) {
  // The Overall is decided first, so its positions never change: category leaders there just get a tag.
  if (key === "all") return rows.map(r => { const w = won.get(r.id); return { ...r, leader: !!w && w.key === "all", alsoLeads: w && w.key !== "all" ? w.name : null }; });
  let n = 0, prevOrig = null, prevRow = null;
  const out = rows.map(r => {
    const other = won.has(r.id) && won.get(r.id).key !== key ? won.get(r.id).name : null;
    if (other) return { ...r, pos: null, tie: false, wonElsewhere: other };
    if (!r.sc || !r.sc.played) return { ...r };
    n++;
    const x = { ...r, tie: false, leader: false };
    if (prevRow && r.pos === prevOrig) { x.pos = prevRow.pos; x.tie = true; prevRow.tie = true; } else x.pos = n;
    prevOrig = r.pos; prevRow = x; return x;
  });
  out.forEach(r => { if (r.pos === 1 && !r.wonElsewhere) r.leader = true; });
  return out;
}

/** A category can rank by best gross or best net strokes instead of the tournament's own format. */
export function rankFormat(fmt, cat) {
  if (!cat || !cat.rank) return fmt;
  return { ...fmt, scoring: "stroke", basis: cat.rank === "gross" ? "gross" : "net", team_format: "none" };
}
export function categoryLabel(cat) {
  if (!cat) return "Overall";
  const g = cat.gender === "M" ? "Men" : cat.gender === "F" ? "Women" : "";
  const r = (cat.hmin != null && cat.hmin !== "") || (cat.hmax != null && cat.hmax !== "") ? `HCP ${cat.hmin ?? 0}–${cat.hmax ?? "54"}` : "";
  const a = (cat.amin != null && cat.amin !== "") || (cat.amax != null && cat.amax !== "") ? (cat.amax == null || cat.amax === "" ? `Age ${cat.amin}+` : `Age ${cat.amin ?? 0}–${cat.amax}`) : "";
  const rk = cat.rank === "gross" ? "Best gross" : cat.rank === "net" ? "Best net" : "";
  return [rk, g, r, a].filter(Boolean).join(" · ") || "Everyone";
}
