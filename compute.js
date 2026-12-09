/* compute.js — pure data model + aggregation. No DOM access.
   Reads window.TBC_DATA (from data.js), exposes window.TBC. */
'use strict';
(function () {
  const D = window.TBC_DATA;

  /* ---------- players ---------- */
  const players = new Map();
  const playersByRoute = new Map();
  for (const [id, username, display, avatar, route, robloxUsername] of D.players) {
    const player = {
      id,
      username,
      display: display || username,
      avatar,
      route: route || String(id),
      robloxUsername: robloxUsername || username,
    };
    players.set(id, player);
    playersByRoute.set(player.route, player);
  }

  /* ---------- groups ---------- */
  const groups = D.groups.map(([id, title, span, documents], idx) => ({
    id, title, span, documents: documents || [], idx, tournaments: [],
  }));

  /* ---------- tournaments ---------- */
  function computeTournamentStats(t) {
    const bracketMatches = t.matches.filter((m) => !m.isGroup);
    const progressionMatches = bracketMatches.length ? bracketMatches : t.matches;
    let maxRound = 0, minRound = 0;
    for (const m of progressionMatches) {
      if (m.round > maxRound) maxRound = m.round;
      if (m.round < minRound) minRound = m.round;
    }
    t.maxRound = maxRound;
    t.minRound = minRound;

    for (const m of t.matches) {
      if (m.noContest) {
        t.parts[m.p1].nc += 1;
        t.parts[m.p2].nc += 1;
        continue;
      }
      if (m.st !== 0 || m.w < 0) continue;
      t.parts[m.w].w += 1;
      if (m.l >= 0) t.parts[m.l].l += 1;
      // game tallies (score components); ignore forfeits (-1) and
      // junk marker scores some hosts entered (999–998 etc.)
      if (typeof m.s1 === 'number' && typeof m.s2 === 'number' &&
          m.s1 >= 0 && m.s2 >= 0 && m.s1 <= 50 && m.s2 <= 50) {
        if (m.p1 >= 0) { t.parts[m.p1].gw += m.s1; t.parts[m.p1].gl += m.s2; }
        if (m.p2 >= 0) { t.parts[m.p2].gw += m.s2; t.parts[m.p2].gl += m.s1; }
      }
    }
    for (const wi of t.winners) t.parts[wi].isWinner = true;

    // A final means participation in the actual final round of an elimination
    // bracket. Round-robin runner-up finishes are deliberately not finals.
    // Reset matches in double elimination share a round, so the Set keeps the
    // appearance to one per bracket.
    t.finalists = new Set();
    t.noContestFinalists = new Set();
    t.finalMatchWinner = null;
    t.finalMatchLoser = null;
    t.unplayedFinal = t.override?.type === 'unplayed_final';
    t.noOfficialFinal = t.winnerSource === 'manual_no_final' ||
      t.override?.type === 'no_final' ||
      t.override?.type === 'manual_no_final';
    if (t.type !== 'RR' && !t.noOfficialFinal) {
      const completedFinals = [];
      for (const m of bracketMatches) {
        if (m.round !== maxRound) continue;
        if (m.p1 >= 0) t.finalists.add(m.p1);
        if (m.p2 >= 0) t.finalists.add(m.p2);
        if (m.noContest) {
          t.noContestFinalists.add(m.p1);
          t.noContestFinalists.add(m.p2);
        }
        if (m.st === 0 && m.w >= 0 && m.l >= 0) completedFinals.push(m);
      }
      completedFinals.sort((a, b) => a.ident - b.ident);
      const decidingFinal = completedFinals[completedFinals.length - 1];
      if (decidingFinal) {
        t.finalMatchWinner = decidingFinal.w;
        t.finalMatchLoser = decidingFinal.l;
      }
      // A manually corrected result can identify a finalist that the unfinished
      // Challonge final left as a placeholder.
      if (!t.noContestFinalists.size) {
        for (const wi of t.winners) t.finalists.add(wi);
      }

      // An unplayed final still has an official winner and finalist. Use the
      // override's terminal marker explicitly instead of relying on it always
      // remaining in the bracket's numerically highest round.
      if (t.unplayedFinal) {
        const terminal = bracketMatches.find((m) => m.ident === t.override.terminal);
        if (terminal) {
          if (terminal.p1 >= 0) t.finalists.add(terminal.p1);
          if (terminal.p2 >= 0) t.finalists.add(terminal.p2);
          if (terminal.w >= 0) t.finalMatchWinner = terminal.w;
          if (terminal.l >= 0) t.finalMatchLoser = terminal.l;
        }
      }
    }

    const isDE = t.type === 'DE';
    for (const p of t.parts) {
      if (p.isWinner) { p.progress = 1e9; continue; }
      // A no-winner override can disqualify the team that won the played final
      // without awarding the opponent the tournament. Preserve the actual
      // match order while withholding the Winner designation.
      if (!t.winners.length && p.pi === t.finalMatchWinner) {
        p.progress = 1e8;
        continue;
      }
      if (t.type === 'RR') {
        p.progress = p.w + (p.gw - p.gl) / 1e4;
        continue;
      }
      const lossRounds = [];
      for (const m of progressionMatches) {
        if (m.st === 0 && m.l === p.pi) lossRounds.push(m.round);
        if (!isDE && m.noContest && (m.p1 === p.pi || m.p2 === p.pi)) lossRounds.push(m.round);
      }
      const lb = lossRounds.filter((r) => r < 0);
      const wb = lossRounds.filter((r) => r > 0);
      if (isDE) {
        if (lb.length) p.progress = Math.max(...lb.map((r) => -r));
        else if (wb.includes(maxRound)) p.progress = 1e6; // grand-final loser
        else if (wb.length) p.progress = Math.max(0.5, 2 * (Math.max(...wb) - 1) - 0.5);
        else p.progress = p.w > 0 ? 0.75 : 0;
      } else {
        if (wb.length) p.progress = Math.max(...wb);
        else p.progress = p.w > 0 ? maxRound - 0.5 : 0;
      }
    }
    for (const p of t.parts) {
      let better = 0, same = 0;
      for (const q of t.parts) {
        if (q.progress > p.progress) better += 1;
        else if (q.progress === p.progress) same += 1;
      }
      p.placement = better + 1;
      p.tied = same > 1;
    }
  }

  const tournaments = D.tournaments.map((raw, ti) => {
    const parts = raw.parts.map(([seed, name, members, rawMembers], pi) => ({
      pi, seed, name, members, rawMembers: rawMembers || [],
      // Resolved and unresolved identities come directly from the database.
      // Ignored placeholders remain display-only.
      uids: members.filter((uid) => players.has(uid)),
      w: 0, l: 0, nc: 0, gw: 0, gl: 0,
      progress: 0, placement: null, tied: false, isWinner: false,
    }));
    const matches = raw.matches.map(([ident, round, p1, p2, w, s1, s2, pr1, pr2, st, key, isGroup, groupName]) => ({
      ident, round, p1, p2, w,
      l: w >= 0 ? (w === p1 ? p2 : p1) : -1,
      s1, s2, pr1, pr2, st, noContest: st === 3,
      key: key ?? ident,
      isGroup: Boolean(isGroup),
      groupName: groupName || null,
      videos: raw.videos?.[key ?? ident] || null,
    }));
    const t = {
      ti, slug: raw.slug, legacySlug: raw.cs || null, url: raw.url, title: raw.title, date: raw.date,
      groupIdx: raw.g, go: raw.go || 0, bracketKind: raw.bk, version: raw.v,
      session: raw.s, teamSize: raw.ts, type: raw.type, winnerSource: raw.ws,
      parts, matches, winners: raw.winners.filter((i) => i >= 0),
      override: raw.override,
      hasGroups: matches.some((m) => m.isGroup),
      year: +raw.date.slice(0, 4),
      maxRound: 0, minRound: 0,
    };
    computeTournamentStats(t);
    groups[raw.g].tournaments.push(t);
    return t;
  });

  const bySlug = new Map();
  for (const tournament of tournaments) {
    bySlug.set(tournament.slug, tournament);
    if (tournament.legacySlug) bySlug.set(tournament.legacySlug, tournament);
  }

  for (const g of groups) {
    g.tournaments.sort((a, b) => a.go - b.go);
    g.date = g.tournaments.reduce((d, t) => (d && d < t.date ? d : t.date), '');
    g.year = +g.date.slice(0, 4);
  }
  const groupsByDate = groups.slice().sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.idx - b.idx);

  /* ---------- player aggregates (over a tournament subset) ---------- */

  function buildAggregates(list) {
    const agg = new Map();
    function getAgg(uid) {
      let a = agg.get(uid);
      if (!a) {
        a = {
          uid, entries: [], wins: [], finals: 0, finalWins: 0, finalLosses: 0,
          mw: 0, ml: 0, nc: 0, finalNC: 0,
          groupsSet: new Set(), wonGroupsSet: new Set(),
          mates: new Map(), opp: new Map(),
          bestWinStreak: 0, currentWinStreak: 0,
          bestEntryStreak: 0, currentEntryStreak: 0,
          bestContinuousWinStreak: 0, currentContinuousWinStreak: 0,
          bestPlacement: Infinity, topFour: 0,
          first: null, last: null,
        };
        agg.set(uid, a);
      }
      return a;
    }

    // `list` is in date order (tournaments array is date-sorted), so
    // entries/results are appended in chronological order.
    for (const t of list) {
      for (const p of t.parts) {
        const uidSet = new Set(p.uids);
        for (const uid of uidSet) {
          const a = getAgg(uid);
          a.entries.push({ ti: t.ti, pi: p.pi });
          a.groupsSet.add(t.groupIdx);
          if (p.isWinner) {
            a.wins.push(t.ti);
            a.wonGroupsSet.add(t.groupIdx);
          }
          if (t.finalists.has(p.pi)) {
            a.finals += 1;
            if (t.noContestFinalists.has(p.pi)) a.finalNC += 1;
            else if (p.isWinner || (!t.winners.length && p.pi === t.finalMatchWinner)) a.finalWins += 1;
            else a.finalLosses += 1;
          }
          if (p.placement < a.bestPlacement) a.bestPlacement = p.placement;
          if (p.placement <= 4) a.topFour += 1;
          if (a.first === null || t.date < a.first) a.first = t.date;
          if (a.last === null || t.date > a.last) a.last = t.date;
          for (const v of uidSet) {
            if (v === uid) continue;
            let m = a.mates.get(v);
            if (!m) { m = { n: 0, wins: 0, w: 0, l: 0, nc: 0 }; a.mates.set(v, m); }
            m.n += 1;
            if (p.isWinner) m.wins += 1;
            m.w += p.w; m.l += p.l;
            m.nc += p.nc;
          }
        }
      }
      for (const m of t.matches) {
        if (!m.noContest && (m.st !== 0 || m.w < 0 || m.l < 0)) continue;
        for (const [pi, opposingPi] of [[m.p1, m.p2], [m.p2, m.p1]]) {
          const result = m.noContest ? 'nc' : pi === m.w ? 'w' : 'l';
          for (const uid of new Set(t.parts[pi].uids)) {
            const a = getAgg(uid);
            if (m.noContest) a.nc += 1;
            else if (pi === m.w) a.mw += 1;
            else a.ml += 1;
            for (const rival of new Set(t.parts[opposingPi].uids)) {
              if (!a.opp.has(rival)) a.opp.set(rival, { w: 0, l: 0, nc: 0 });
              a.opp.get(rival)[result] += 1;
            }
          }
        }
      }
    }

    const eligibleGroupSet = new Set(list.map((t) => t.groupIdx));
    const eligibleGroups = groupsByDate.filter((g) => eligibleGroupSet.has(g.idx)).map((g) => g.idx);
    for (const a of agg.values()) {
      // consecutive bracket entries won (entries are in date order)
      let trun = 0, tbest = 0;
      for (const e of a.entries) {
        trun = tournaments[e.ti].parts[e.pi].isWinner ? trun + 1 : 0;
        if (trun > tbest) tbest = trun;
      }
      a.bestWinStreak = tbest;
      let currentWins = 0;
      const latestGroup = eligibleGroups[eligibleGroups.length - 1];
      if (latestGroup != null && a.groupsSet.has(latestGroup)) {
        for (let i = a.entries.length - 1; i >= 0; i--) {
          const e = a.entries[i];
          if (!tournaments[e.ti].parts[e.pi].isWinner) break;
          currentWins += 1;
        }
      }
      a.currentWinStreak = currentWins;

      function groupStreaks(set) {
        let run = 0, best = 0;
        for (const groupIdx of eligibleGroups) {
          run = set.has(groupIdx) ? run + 1 : 0;
          if (run > best) best = run;
        }
        return { best, current: run };
      }
      const entryStreaks = groupStreaks(a.groupsSet);
      a.bestEntryStreak = entryStreaks.best;
      a.currentEntryStreak = entryStreaks.current;
      const continuousWins = groupStreaks(a.wonGroupsSet);
      a.bestContinuousWinStreak = continuousWins.best;
      a.currentContinuousWinStreak = continuousWins.current;
      a.matches = a.mw + a.ml;
      a.winRate = a.matches ? a.mw / a.matches : 0;
      a.events = a.groupsSet.size;
    }
    return agg;
  }

  const aggCache = new Map();
  const cutoffCacheKeys = [];
  function aggregatesFor(version, teamSize, throughGroupIdx, year = null) {
    const cutoff = Number.isInteger(throughGroupIdx) ? throughGroupIdx : null;
    const key = [version || 'all', teamSize || 'all', cutoff ?? 'latest', year ?? 'all'].join('|');
    let res = aggCache.get(key);
    if (!res) {
      let eligibleThroughCutoff = null;
      if (cutoff != null) {
        const cutoffPosition = groupsByDate.findIndex((g) => g.idx === cutoff);
        eligibleThroughCutoff = new Set(groupsByDate.slice(0, cutoffPosition + 1).map((g) => g.idx));
      }
      const list = tournaments.filter((t) =>
        (version === 'all' || t.version === version) &&
        (teamSize === 'all' || t.teamSize === teamSize) &&
        (year == null || t.year === year) &&
        (!eligibleThroughCutoff || eligibleThroughCutoff.has(t.groupIdx)));
      res = buildAggregates(list);
      aggCache.set(key, res);
      // The snapshot slider can visit many groups in one drag. Retain only a
      // few historical aggregate maps so that exploring the timeline does not
      // steadily consume memory; the small set of normal latest-scope caches
      // remains untouched.
      if (cutoff != null) {
        cutoffCacheKeys.push(key);
        if (cutoffCacheKeys.length > 4) aggCache.delete(cutoffCacheKeys.shift());
      }
    }
    return res;
  }

  const agg = aggregatesFor('all', 'all');

  const ELO_CENTER = 1500;
  const FULL_WEIGHT_MATCHES = 10;

  function ratingMatchWeight(match) {
    if (match.st !== 0 || match.w < 0 || match.l < 0) return 0;
    return match.s1 === -1 || match.s2 === -1 ? 0.5 : 1;
  }

  function playedMatchCounts(from, through, solo, version = 'all') {
    const counts = new Map();
    for (const t of tournaments) {
      if (t.date < from || t.date > through || (solo && t.teamSize !== '1v1') ||
        (version !== 'all' && t.version !== version)) continue;
      for (const m of t.matches) {
        if (m.st !== 0 || m.w < 0 || m.l < 0 || m.s1 === -1 || m.s2 === -1) continue;
        const participants = new Set([...t.parts[m.w].uids, ...t.parts[m.l].uids]);
        for (const uid of participants) counts.set(uid, (counts.get(uid) ?? 0) + 1);
      }
    }
    return counts;
  }

  // Use the latest sample size throughout the displayed history. The
  // underlying ratings still use the results available at each snapshot.
  function applyRatingConfidence(rows, matchSupport) {
    const ratingConfidence = new Map();
    for (const row of rows) {
      const confidence = (matchSupport.get(row[0]) ?? 0) / FULL_WEIGHT_MATCHES;
      if (confidence >= 1) continue;
      ratingConfidence.set(row[0], confidence);
      for (let offset = 2; offset < row.length; offset++) {
        row[offset] = Math.round(ELO_CENTER + (row[offset] - ELO_CENTER) * confidence);
      }
    }
    return ratingConfidence;
  }

  function applyOverallRatingConfidence(rows) {
    const matchSupport = new Map();
    for (const t of tournaments) {
      for (const match of t.matches) {
        const weight = ratingMatchWeight(match);
        if (!weight) continue;
        const participants = new Set([...t.parts[match.w].members, ...t.parts[match.l].members]);
        for (const uid of participants) matchSupport.set(uid, (matchSupport.get(uid) ?? 0) + weight);
      }
    }
    return applyRatingConfidence(rows, matchSupport);
  }

  const soloHistoryCache = new Map();
  function soloRatingHistory(version = 'all') {
    if (soloHistoryCache.has(version)) return soloHistoryCache.get(version);
    const snapshots = [], rows = [], strengths = [], games = [];
    const matchSupport = new Map();
    const indices = new Map();
    const eloScale = 400 / Math.log(10);
    function indexOf(uid) {
      if (!indices.has(uid)) {
        indices.set(uid, rows.length);
        rows.push([uid, snapshots.length - 1]);
        strengths.push(0);
      }
      return indices.get(uid);
    }
    for (const group of groupsByDate) {
      const brackets = group.tournaments.filter(t => t.teamSize === '1v1' &&
        (version === 'all' || t.version === version));
      if (!brackets.length) continue;
      const date = brackets.reduce((latest, t) => t.date > latest ? t.date : latest, '');
      snapshots.push([group.id, date]);
      for (const t of brackets) {
        for (const m of t.matches) {
          const weight = ratingMatchWeight(m);
          if (!weight) continue;
          const winner = t.parts[m.w].uids, loser = t.parts[m.l].uids;
          if (winner.length !== 1 || loser.length !== 1 || winner[0] === loser[0]) continue;
          const w = indexOf(winner[0]), l = indexOf(loser[0]);
          games.push({w, l, day: Date.parse(t.date), weight});
          matchSupport.set(winner[0], (matchSupport.get(winner[0]) ?? 0) + weight);
          matchSupport.set(loser[0], (matchSupport.get(loser[0]) ?? 0) + weight);
        }
      }
      // Single-format Bradley–Terry fit with the two-year forgetting scale and
      // Gaussian prior used by the local reconstruction. No overall ratings enter it.
      const weights = games.map(m => m.weight * 2 ** (-(Date.parse(date) - m.day) / (730 * 86400000)));
      const gradient = new Float64Array(rows.length), curvature = new Float64Array(rows.length);
      for (let iteration = 0; iteration < 200; iteration++) {
        for (let i = 0; i < rows.length; i++) gradient[i] = -0.18 * strengths[i];
        curvature.fill(0.18);
        for (let j = 0; j < games.length; j++) {
          const {w, l} = games[j];
          const lossChance = 1 / (1 + Math.exp(strengths[w] - strengths[l]));
          const error = weights[j] * lossChance;
          const h = 2 * error * (1 - lossChance);
          gradient[w] += error; gradient[l] -= error;
          curvature[w] += h; curvature[l] += h;
        }
        let maxStep = 0;
        for (let i = 0; i < rows.length; i++) {
          const step = gradient[i] / curvature[i];
          strengths[i] += step;
          maxStep = Math.max(maxStep, Math.abs(step));
        }
        if (maxStep < 1e-7) break;
      }
      for (let i = 0; i < rows.length; i++) rows[i].push(Math.round(ELO_CENTER + strengths[i] * eloScale));
    }
    const ratingConfidence = applyRatingConfidence(rows, matchSupport);
    const history = {snapshots, players: rows, ratingConfidence, solo: true, version, encoding: 'absolute'};
    soloHistoryCache.set(version, history);
    return history;
  }

  function eliminationPlan(t) {
    const matches = t.matches.filter(m => !m.isGroup);
    const byId = new Map(matches.map(m => [m.ident, m]));
    const prior = (m, side) => byId.get(side ? m.pr2 : m.pr1);
    const double = t.type === 'DE';
    const final = double ? matches.find(m => {
      if (m.round <= 0) return false;
      const left = prior(m, 0)?.round, right = prior(m, 1)?.round;
      return left > 0 && right < 0 || left < 0 && right > 0;
    }) : matches.reduce((last, m) => !last || m.round > last.round ||
      (m.round === last.round && m.ident > last.ident) ? m : last, null);
    if (!final) return null;
    const nodes = [], ids = new Map(), entrants = new Set(), visiting = new Set();
    let invalid = false;
    function build(m) {
      if (ids.has(m.ident)) return ids.get(m.ident);
      if (visiting.has(m.ident)) {
        invalid = true;
        return -1;
      }
      visiting.add(m.ident);
      const inputs = [m.p1, m.p2].map((entry, side) => {
        const previous = prior(m, side);
        if (!previous) {
          if (entry >= 0) entrants.add(entry);
          return {entry};
        }
        return {node:build(previous), loser:double && (entry >= 0 ? entry === previous.l :
          m.round < 0 && previous.round > 0)};
      });
      const index = nodes.length;
      nodes.push(inputs);
      ids.set(m.ident, index);
      visiting.delete(m.ident);
      return index;
    }
    const finalIndex = build(final);
    if (invalid || entrants.size !== t.parts.length) return null;
    return {nodes, finalIndex, winnersSide:prior(final, 0)?.round > 0 ? 0 : 1};
  }

  // With a reference rating, estimate each slot's odds after replacing its entrant.
  function singleEliminationOdds(plan, elos, referenceElo) {
    const win = (a, b) => 1 / (1 + 10 ** ((b - a) / 400));
    const distributions = [];
    const distribution = ref => ref.node == null ? (ref.entry < 0 ? [] : [[ref.entry, 1]]) : distributions[ref.node];
    for (const [left, right] of plan.nodes) {
      const a = distribution(left), b = distribution(right);
      if (!a.length || !b.length) {
        distributions.push(a.length ? a : b);
        continue;
      }
      const combined = new Map([...a, ...b].map(([entry]) => [entry, 0]));
      for (const [i, p] of a) {
        for (const [j, q] of b) {
          const chance = win(elos[i], elos[j]);
          combined.set(i, combined.get(i) + p * q * chance);
          combined.set(j, combined.get(j) + p * q * (1 - chance));
        }
      }
      distributions.push([...combined]);
    }
    const odds = Array(elos.length).fill(0);
    if (referenceElo == null) {
      for (const [entry, chance] of distributions[plan.finalIndex]) odds[entry] = chance;
      return odds;
    }
    const beat = dist => dist.length ? dist.reduce((sum, [entry, chance]) => sum + chance * win(referenceElo, elos[entry]), 0) : 1;
    function visit(ref, chance) {
      if (ref.node == null) {
        if (ref.entry >= 0) odds[ref.entry] = chance;
        return;
      }
      const [left, right] = plan.nodes[ref.node];
      visit(left, chance * beat(distribution(right)));
      visit(right, chance * beat(distribution(left)));
    }
    visit({node:plan.finalIndex}, 1);
    return odds;
  }

  function bracketTitleOdds(t, elos, referenceElo) {
    if (elos.length < 2) return elos.length ? [1] : [];
    const plan = t.type !== 'RR' && !t.hasGroups ? eliminationPlan(t) : null;
    if (plan && t.type === 'SE') return singleEliminationOdds(plan, elos, referenceElo);

    const win = (a, b) => 1 / (1 + 10 ** ((b - a) / 400));
    if (t.type === 'DE' && elos.length === 2) {
      return elos.map((elo, i) => {
        const p = win(referenceElo ?? elo, elos[1 - i]);
        return p * p * (3 - 2 * p);
      });
    }
    const count = elos.length;
    const useReference = referenceElo != null;
    const referenceWins = useReference ? elos.map(elo => win(referenceElo, elo)) : [];
    const matchup = elos.map(a => elos.map(b => win(a, b)));
    const trials = useReference ? 2048 : 8192;
    const odds = Array(count).fill(0);
    const tables = new Map();
    const all = elos.map((_, index) => index);
    if (!plan) {
      for (const m of t.matches) {
        if (m.p1 < 0 || m.p2 < 0 || (t.hasGroups && !m.isGroup)) continue;
        const key = t.hasGroups ? m.groupName : 'all';
        if (!tables.has(key)) tables.set(key, {entries:new Set(), schedule:[]});
        const table = tables.get(key);
        table.entries.add(m.p1).add(m.p2);
        table.schedule.push([m.p1, m.p2]);
      }
      if (t.type === 'RR' && tables.has('all')) tables.get('all').entries = new Set(all);
      if (t.hasGroups && (tables.size !== 2 || [...tables.values()].reduce((sum, group) =>
        sum + group.entries.size, 0) !== count)) return [];
      if (t.type !== 'RR' && !t.hasGroups) return [];
      if (!tables.size) return [];
      for (const table of tables.values()) {
        const entries = [...table.entries];
        const pairs = new Set(table.schedule.map(([a, b]) => Math.min(a, b) + ':' + Math.max(a, b)));
        for (const a of entries) for (const b of entries) {
          if (a < b && !pairs.has(a + ':' + b)) table.schedule.push([a, b]);
        }
      }
    }

    const positions = useReference ? all : [-1];
    for (const position of positions) {
      let seed = Math.imul(t.ti + 1, 0x9e3779b1) >>> 0;
      const random = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return (seed >>> 0) / 4294967296;
      };
      const chance = useReference
        ? (a, b) => a === position ? referenceWins[b] : b === position ? 1 - referenceWins[a] : matchup[a][b]
        : (a, b) => matchup[a][b];
      const winners = new Int16Array(plan?.nodes.length ?? 0);
      const losers = new Int16Array(winners.length);
      const wins = new Int16Array(count);
      const entrant = ref => ref.node == null ? ref.entry : (ref.loser ? losers : winners)[ref.node];
      function roundRobinWinner(table) {
        wins.fill(0);
        for (const [a, b] of table.schedule) wins[random() < chance(a, b) ? a : b]++;
        let leader = -1, best = -1, tied = 0;
        for (const entry of table.entries) {
          if (wins[entry] > best) {
            leader = entry;
            best = wins[entry];
            tied = 1;
          } else if (wins[entry] === best && random() < 1 / ++tied) leader = entry;
        }
        return leader;
      }
      for (let i = 0; i < trials; i++) {
        let champion;
        if (plan) {
          for (const [index, [left, right]] of plan.nodes.entries()) {
            const a = entrant(left), b = entrant(right);
            const leftWins = b < 0 || (a >= 0 && random() < chance(a, b));
            winners[index] = leftWins ? a : b;
            losers[index] = leftWins ? b : a;
          }
          champion = winners[plan.finalIndex];
          const undefeated = entrant(plan.nodes[plan.finalIndex][plan.winnersSide]);
          if (champion !== undefeated && random() < chance(undefeated, champion)) champion = undefeated;
        } else {
          const finalists = [...tables.values()].map(roundRobinWinner);
          champion = finalists[0];
          if (finalists.length > 1 && random() >= chance(champion, finalists[1])) champion = finalists[1];
        }
        if (!useReference || champion === position) odds[champion]++;
      }
    }
    return odds.map(titles => titles / trials);
  }

  const totalMatches = tournaments.reduce((n, t) => n + t.matches.length, 0);
  const totalEntries = tournaments.reduce((n, t) => n + t.parts.length, 0);

  /* ---------- label helpers ---------- */
  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function placementLabel(t, p) {
    if (p.placement == null) return '';
    if (p.isWinner) return 'Winner';
    if (p.placement === 1) return (p.tied ? 'T-' : '') + ordinal(p.placement);
    if (t.type === 'RR' && p.placement === 2 && !p.tied) return 'Runner-up';
    if (t.finalists.has(p.pi)) return 'Finalist';
    if (t.hasGroups) return 'Group stage';
    if (t.type === 'SE' && p.placement > 2 && p.progress === t.maxRound - 1) return 'Semifinalist';
    return (p.tied ? 'T-' : '') + ordinal(p.placement);
  }

  function roundName(t, round) {
    if (t.type === 'RR') return 'Round ' + round;
    if (round < 0) {
      const r = -round;
      return (r === -t.minRound ? 'Losers Final' : 'Losers Round ' + r);
    }
    if (t.type === 'DE') {
      if (round === t.maxRound) return 'Grand Finals';
      if (round === t.maxRound - 1) return 'Winners Final';
      return 'Winners Round ' + round;
    }
    const fromEnd = t.maxRound - round;
    if (fromEnd === 0) return 'Final';
    if (fromEnd === 1) return 'Semifinals';
    if (fromEnd === 2) return 'Quarterfinals';
    return 'Round ' + round;
  }

  const TYPE_NAMES = { SE: 'Single elimination', DE: 'Double elimination', RR: 'Round robin' };

  /* Lay out a bracket from its prerequisite tree rather than packing each
     round independently. A missing prerequisite is a real reserved branch:
     that is where a player entering after a bye would have come from. */
  function bracketTreeLayout(matches) {
    const byId = new Map(matches.map((m) => [m.ident, m]));
    const referenced = new Set();
    for (const m of matches) {
      if (m.pr1 != null && byId.has(m.pr1)) referenced.add(m.pr1);
      if (m.pr2 != null && byId.has(m.pr2)) referenced.add(m.pr2);
    }
    const roots = matches.filter((m) => !referenced.has(m.ident))
      .sort((a, b) => b.round - a.round || a.ident - b.ident);
    const positions = new Map();
    const visiting = new Set();
    let slot = 0;

    function place(m) {
      if (positions.has(m.ident)) return positions.get(m.ident);
      if (visiting.has(m.ident)) return slot++;
      visiting.add(m.ident);
      const children = [m.pr1, m.pr2].map((id) => id != null ? byId.get(id) : null);
      let y;
      if (!children[0] && !children[1]) {
        y = slot++;
      } else {
        const ys = children.map((child) => child ? place(child) : slot++);
        y = (ys[0] + ys[1]) / 2;
      }
      visiting.delete(m.ident);
      positions.set(m.ident, y);
      return y;
    }

    for (const root of roots) {
      place(root);
      slot += 0.5;
    }
    for (const m of matches.slice().sort((a, b) => b.round - a.round || a.ident - b.ident)) {
      if (!positions.has(m.ident)) place(m);
    }
    // Challonge represents some double-elimination reset matches in the same
    // round and points both prerequisites at the preceding final. Keep those
    // cards from occupying the exact same slot.
    for (const round of new Set(matches.map((m) => m.round))) {
      const column = matches.filter((m) => m.round === round)
        .sort((a, b) => positions.get(a.ident) - positions.get(b.ident) || a.ident - b.ident);
      let next = -Infinity;
      for (const m of column) {
        const y = Math.max(positions.get(m.ident), next);
        positions.set(m.ident, y);
        next = y + 1;
      }
    }
    return { positions, slots: Math.max(slot, 1) };
  }

  function compareRatioDesc(xNumerator, xDenominator, yNumerator, yDenominator) {
    if (!xDenominator && !yDenominator) return 0;
    if (!xDenominator) return 1;
    if (!yDenominator) return -1;
    return yNumerator * xDenominator - xNumerator * yDenominator;
  }

  function comparePlayersDefault(x, y, oneVOneAggregates) {
    let difference = y.wins.length - x.wins.length;
    if (difference) return difference;

    if (x.wins.length) {
      difference = y.finals - x.finals;
      if (difference) return difference;
      difference = compareRatioDesc(x.finalWins, x.finalWins + x.finalLosses, y.finalWins, y.finalWins + y.finalLosses);
      if (difference) return difference;
      difference = y.topFour - x.topFour;
      if (difference) return difference;
      difference = compareRatioDesc(x.topFour, x.entries.length, y.topFour, y.entries.length);
      if (difference) return difference;
      const x1v1 = oneVOneAggregates?.get(x.uid);
      const y1v1 = oneVOneAggregates?.get(y.uid);
      difference = compareRatioDesc(
        x1v1?.mw || 0, x1v1?.matches || 0, y1v1?.mw || 0, y1v1?.matches || 0);
      if (difference) return difference;
      difference = x.entries.length - y.entries.length;
      if (difference) return difference;
    } else {
      difference = x.bestPlacement - y.bestPlacement;
      if (difference) return difference;
      difference = y.finals - x.finals;
      if (difference) return difference;
      difference = y.topFour - x.topFour;
      if (difference) return difference;
      difference = compareRatioDesc(x.mw, x.matches, y.mw, y.matches);
      if (difference) return difference;
      difference = x.entries.length - y.entries.length;
      if (difference) return difference;
    }

    const xName = players.get(x.uid)?.username || String(x.uid);
    const yName = players.get(y.uid)?.username || String(y.uid);
    return xName.localeCompare(yName, undefined, { sensitivity: 'base' });
  }

  window.TBC = {
    players, playersByRoute, groups, groupsByDate, tournaments, bySlug,
    agg, aggregatesFor, buildAggregates, comparePlayersDefault, soloRatingHistory, applyOverallRatingConfidence,
    totalMatches, totalEntries, playedMatchCounts,
    ordinal, placementLabel, roundName,
    TYPE_NAMES, bracketTreeLayout, bracketTitleOdds,
    generated: D.generated,
  };
})();
