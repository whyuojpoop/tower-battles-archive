/* app.js — routing + rendering. Depends on window.TBC from compute.js. */
'use strict';
(function () {
  const TBC = window.TBC;
  const $view = document.getElementById('view');
  const SITE_ROOT = new URL('.', document.currentScript.src).pathname;
  const SITE_NAME = 'Tower Battles Tournament Rankings';

  /* ================= utilities ================= */

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const num = (n) => n.toLocaleString('en-US');
  const pct = (x) => (x * 100).toFixed(1) + '%';

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return MONTHS[m - 1] + ' ' + d + ', ' + y;
  }
  function fmtSpan(span) {
    if (!span) return '';
    const [a, b] = span.split('..');
    if (!b || a === b) return fmtDate(a);
    const [ya, ma, da] = a.split('-').map(Number);
    const [yb, mb, db] = b.split('-').map(Number);
    if (ya === yb) return MONTHS[ma - 1] + ' ' + da + ' – ' + MONTHS[mb - 1] + ' ' + db + ', ' + ya;
    return fmtDate(a) + ' – ' + fmtDate(b);
  }

  const VERSION_LABEL = { tbc1: 'TBC1', tbc2: 'TBC2' };
  const BK_SHORT = { 'hunts-bracket': 'HB', 'non-hunts-bracket': '', combined: '' };

  // Index only the member fragment assigned to each Roblox ID. Indexing the
  // full team entry would make a search for one teammate return every other
  // member of that team as a false hit.
  const entryNamesByPlayer = new Map();
  for (const t of TBC.tournaments) {
    for (const part of t.parts) {
      for (const [rawName, uid] of part.rawMembers || []) {
        if (uid == null || !rawName) continue;
        if (!entryNamesByPlayer.has(uid)) entryNamesByPlayer.set(uid, new Set());
        entryNamesByPlayer.get(uid).add(rawName);
      }
    }
  }
  function playerSearchText(uid) {
    const p = TBC.players.get(uid);
    return [p?.username, p?.robloxUsername, p?.display, ...(entryNamesByPlayer.get(uid) || [])]
      .filter(Boolean).join(' ').toLowerCase();
  }
  function matchingEntryName(uid, query) {
    return [...(entryNamesByPlayer.get(uid) || [])]
      .find((name) => name.toLowerCase().includes(query));
  }

  function playerName(uid) {
    const p = TBC.players.get(uid);
    return p ? p.username : '#' + uid;
  }
  function playerHref(uid) {
    const route = TBC.players.get(uid)?.route || String(uid);
    return SITE_ROOT + 'p/' + encodeURIComponent(route) + '/';
  }
  function tournamentHref(t) {
    return SITE_ROOT + 't/' + encodeURIComponent(t.slug) + '/';
  }
  function decodeRouteValue(value) {
    try {
      return decodeURIComponent(value);
    } catch (e) {
      return null;
    }
  }
  function playerIdFromRoute(value) {
    const decoded = decodeRouteValue(value);
    if (decoded == null) return null;
    if (/^\d+$/.test(decoded)) return Number(decoded);
    if (TBC.playersByRoute.has(decoded)) return TBC.playersByRoute.get(decoded).id;
    return TBC.players.has(decoded) ? decoded : null;
  }
  function playerLink(uid, query = '') {
    return '<a href="' + playerHref(uid) + query + '" translate="no">' + esc(playerName(uid)) + '</a>';
  }
  function avatarHtml(uid, size) {
    const initial = playerName(uid).slice(0, 1).toUpperCase();
    const imageUrl = TBC.players.get(uid)?.avatar;
    const sizeClass = size === 'large' ? ' avatar-large' : size === 'tiny' ? ' avatar-tiny' : ' avatar-small';
    return '<span class="avatar' + sizeClass + '" aria-hidden="true"' +
      (imageUrl ? ' data-avatar-src="' + esc(imageUrl) + '"' : '') + '>' + esc(initial) + '</span>';
  }

  let avatarObserver = null;
  let avatarFrame = 0;
  let playerMatchObserver = null;
  const avatarRoots = new Set();
  function loadAvatar(el) {
    if (!el.dataset.avatarSrc) return;
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = el.dataset.avatarSrc;
    el.removeAttribute('data-avatar-src');
    el.appendChild(img);
  }
  function wireAvatars(root, reset) {
    if (reset && avatarObserver) {
      avatarObserver.disconnect();
      avatarObserver = null;
    }
    if (reset) avatarRoots.clear();
    avatarRoots.add(root);
    if (avatarFrame) return;
    avatarFrame = setTimeout(() => {
      avatarFrame = 0;
      const roots = [...avatarRoots];
      avatarRoots.clear();
      if (!('IntersectionObserver' in window)) {
        roots.forEach((item) => item.querySelectorAll('[data-avatar-src]').forEach(loadAvatar));
        return;
      }
      if (!avatarObserver) {
        avatarObserver = new IntersectionObserver((entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            avatarObserver.unobserve(entry.target);
            loadAvatar(entry.target);
          });
        }, { rootMargin: '240px' });
      }
      roots.forEach((item) => item.querySelectorAll('[data-avatar-src]').forEach((el) => avatarObserver.observe(el)));
    });
  }
  function replaceAvatarHtml(container, html) {
    if (avatarObserver) {
      container.querySelectorAll('[data-avatar-src]').forEach((el) => avatarObserver.unobserve(el));
    }
    container.innerHTML = html;
    wireAvatars(container);
  }

  let ratingHistoryPromise = null;
  const ADJUSTED_PEAK_LABEL = 'Adjusted Peak Elo';
  function prepareRatingHistory(data) {
    if (data.rows) return data;
    if (data.encoding !== 'absolute') {
      for (const row of data.players) {
        for (let i = 3; i < row.length; i++) row[i] += row[i - 1];
      }
    }
    if (!data.solo) data.ratingConfidence = TBC.applyOverallRatingConfidence(data.players);
    data.rows = new Map();
    data.peaks = new Map();
    data.peakDates = new Map();
    for (const row of data.players) {
      data.rows.set(row[0], row);
      recordRatingPeaks(row, data.peaks, data.peakDates);
    }
    return data;
  }

  function recordRatingPeaks(row, peaksByPlayer, datesByPlayer) {
    const [uid, start] = row;
    const peaks = row.slice();
    const dates = [uid, start, start];
    for (let i = 3; i < peaks.length; i++) {
      if (peaks[i] > peaks[i - 1]) {
        dates[i] = start + i - 2;
      } else {
        peaks[i] = peaks[i - 1];
        dates[i] = dates[i - 1];
      }
    }
    peaksByPlayer.set(uid, peaks);
    datesByPlayer.set(uid, dates);
  }

  function soloHistory(version = 'all') {
    return prepareRatingHistory(TBC.soloRatingHistory(version));
  }
  function loadRatingHistory(solo = false, version = 'all') {
    if (solo) return Promise.resolve(soloHistory(version));
    if (window.TBC_RATING_HISTORY) return Promise.resolve(prepareRatingHistory(window.TBC_RATING_HISTORY));
    if (ratingHistoryPromise) return ratingHistoryPromise;
    ratingHistoryPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SITE_ROOT + 'ratings.js';
      script.onload = () => resolve(prepareRatingHistory(window.TBC_RATING_HISTORY));
      script.onerror = () => {
        script.remove();
        ratingHistoryPromise = null;
        reject(new Error('Could not load rating history'));
      };
      document.head.appendChild(script);
    });
    return ratingHistoryPromise;
  }

  const TITLE_REFERENCE_ELO = 1750;
  let eventEloPromise;
  let eventElo;

  function loadEventElo() {
    if (eventEloPromise) return eventEloPromise;
    eventEloPromise = loadRatingHistory().then(async overall => {
      const solo = await loadRatingHistory(true);
      const groupsById = new Map(TBC.groups.map(group => [group.id, group]));
      const getEnds = data => {
        let available = '';
        return data.snapshots.map(([id, day]) => {
          const end = groupsById.get(id)?.span.split('..').at(-1);
          available = [available, day, end || day].sort().at(-1);
          return available;
        });
      };
      const overallEnds = getEnds(overall), soloEnds = getEnds(solo);
      const brackets = new Map(), matches = new Map();
      for (const t of TBC.tournaments) {
        const isSolo = t.teamSize === '1v1';
        const history = isSolo ? solo : overall;
        const ends = isSolo ? soloEnds : overallEnds;
        const firstDay = TBC.groups[t.groupIdx].span.split('..')[0];
        const start = firstDay && firstDay < t.date ? firstDay : t.date;
        const index = ends.findLastIndex(day => day < start);
        const rating = uid => ratingSeriesValue(history.rows, uid, index) ?? 1500;
        const elos = t.parts.map(part => {
          const players = [...new Set(part.members)];
          return players.length ? players.reduce((sum, uid) => sum + rating(uid), 0) / players.length : 1500;
        });
        const referenceOdds = TBC.bracketTitleOdds(t, elos, TITLE_REFERENCE_ELO);
        const entrantOdds = referenceOdds.length ? TBC.bracketTitleOdds(t, elos) : [];
        brackets.set(t.ti, {referenceOdds, entrantOdds, total:referenceOdds.reduce((sum, p) => sum + p, 0)});
        for (const m of t.matches) {
          if (!m.videos) continue;
          const left = t.parts[m.p1]?.members, right = t.parts[m.p2]?.members;
          if (!left?.length || !right?.length) continue;
          const players = [...new Set([...left, ...right])];
          const elo = players.reduce((sum, uid) => sum + rating(uid), 0) / players.length;
          const tier = historicalEloTier(history, index, Math.round(elo));
          matches.set(matchEloKey(t, m), {elo, tier});
        }
      }
      eventElo = {brackets, matches};
      return eventElo;
    }).catch(error => {
      eventEloPromise = null;
      throw error;
    });
    return eventEloPromise;
  }

  function matchEloKey(t, m) {
    return t.ti + ':' + m.key;
  }

  function historicalEloTier(history, index, elo) {
    if (index < 0) return null;
    let count = 0, above = 0, tied = 0;
    for (const [uid, row] of history.rows) {
      const rating = row[index - row[1] + 2];
      if (index < row[1] || rating == null || !TBC.players.has(uid)) continue;
      count++;
      if (rating > elo) above++;
      else if (rating === elo) tied++;
    }
    if (!count) return null;
    const place = Math.min(count, above + Math.floor(tied / 2) + 1);
    return RANK_TIERS[rankAtPlace(place, rankSizes(count)).tier];
  }

  function averageTitleOdds(indices, data) {
    let sum = 0, count = 0;
    for (const index of indices) {
      const bracket = data.brackets.get(index);
      if (!bracket) continue;
      sum += bracket.total;
      count += bracket.referenceOdds.length;
    }
    return count ? sum / count : null;
  }

  function titleOddsText(odds) {
    return odds < 0.001 ? '<0.1%' : (odds * 100).toFixed(1) + '%';
  }

  function positionDifficulty(odds) {
    const score = 1 + 4.5 * Math.log10(0.5 / Math.max(0.005, odds));
    return Math.min(10, Math.max(1, score)).toFixed(1);
  }

  const DIFFICULTY_METER_HTML = '<span class="difficulty-meter" aria-hidden="true"><i></i><i></i><i></i></span>';

  function difficultyLevel(odds) {
    return odds < 0.05 ? 'hard' : odds < 0.15 ? 'moderate' : 'easy';
  }

  function positionDifficultyHtml(odds) {
    return '<span class="position-difficulty difficulty-' + difficultyLevel(odds) + '">' +
      DIFFICULTY_METER_HTML + '<strong>' + positionDifficulty(odds) + '/10</strong></span>';
  }

  function difficultyHtml(odds) {
    if (odds == null) return '';
    const percent = esc(titleOddsText(odds));
    const reference = num(TITLE_REFERENCE_ELO);
    const label = percent + ' average title chance for a ' + reference + ' Elo entrant';
    return '<span class="difficulty difficulty-' + difficultyLevel(odds) + '" role="img" aria-label="' + label + '" title="' +
      label + '">' + DIFFICULTY_METER_HTML +
      '<strong>' + percent + '</strong><span> title chance at ' + reference + ' Elo</span></span>';
  }

  function difficultySlot(brackets) {
    return '<span hidden data-difficulty="' + brackets.map(t => t.ti).join(',') + '"></span>';
  }

  function videoEloSlot(t, m) {
    return '<span hidden class="video-elo" title="Average ' + (t.teamSize === '1v1' ? '1v1' : 'Overall') +
      ' Elo of the matchup before the tournament" data-match-elo="' + matchEloKey(t, m) + '"></span>';
  }

  function showEventElo(root) {
    if (!eventElo) return;
    for (const slot of root.querySelectorAll('[data-difficulty]')) {
      const value = averageTitleOdds(slot.dataset.difficulty.split(',').map(Number), eventElo);
      slot.innerHTML = difficultyHtml(value);
      slot.hidden = value == null;
    }
    for (const slot of root.querySelectorAll('[data-match-elo]')) {
      const rating = eventElo.matches.get(slot.dataset.matchElo);
      if (rating) {
        const {elo, tier} = rating;
        slot.innerHTML = '<span class="video-elo-value">' + num(Math.round(elo)) + ' avg Elo</span>' +
          (tier ? '<span class="video-elo-tier"><img src="' + SITE_ROOT + 'assets/ranks/' + tier.key +
            '.png" width="19" height="19" alt=""> ' + tier.name + '</span>' : '');
      } else {
        slot.textContent = 'Avg Elo unavailable';
      }
      slot.hidden = false;
    }
    for (const slot of root.querySelectorAll('[data-title-position]')) {
      const [ti, position] = slot.dataset.titlePosition.split(':').map(Number);
      const bracket = eventElo.brackets.get(ti);
      const odds = bracket?.referenceOdds[position];
      if (odds == null) continue;
      const percent = titleOddsText(bracket.entrantOdds[position]);
      slot.innerHTML = positionDifficultyHtml(odds) + '<span class="entrant-title-chance">' + esc(percent) + '</span>';
      slot.title = positionDifficulty(odds) + ' out of 10 difficulty at ' + num(TITLE_REFERENCE_ELO) + ' Elo. ' +
        percent + ' estimated title chance for this entrant.';
      slot.hidden = false;
    }
    for (const slot of root.querySelectorAll('[data-title-positions]')) {
      const ti = Number(slot.dataset.titlePositions);
      const t = TBC.tournaments[ti], bracket = eventElo.brackets.get(ti);
      if (!bracket?.referenceOdds.length) {
        slot.textContent = 'Title odds are unavailable for this bracket.';
        continue;
      }
      const positions = [...t.parts].sort((a, b) => (a.seed ?? a.pi + 1) - (b.seed ?? b.pi + 1));
      replaceAvatarHtml(slot, '<p class="small mut">Difficulty rates each starting slot for a <strong>' + num(TITLE_REFERENCE_ELO) +
        ' Elo ' + (t.teamSize === '1v1' ? 'player' : 'team') + '</strong> on a scale from 1 (easiest) to 10 (hardest). ' +
        'Title chance uses the listed entrant’s pre-tournament Elo to estimate their odds of winning the bracket.</p>' +
        '<div class="tbl-wrap title-positions-table" role="region" aria-label="Bracket position odds" tabindex="0">' +
        '<table class="tbl"><thead><tr><th>Difficulty (1–10)</th><th>Seed</th><th>Bracket entry</th>' +
        '<th class="num">Title chance</th></tr></thead><tbody>' +
        positions.map(part =>
          '<tr><td>' + positionDifficultyHtml(bracket.referenceOdds[part.pi]) + '</td>' +
          '<td>' + esc(part.seed ?? part.pi + 1) + '</td><td>' + eventEntryHtml(part) +
          '</td><td class="num">' + esc(titleOddsText(bracket.entrantOdds[part.pi])) + '</td></tr>').join('') +
        '</tbody></table></div>');
    }
  }

  function wireEventElo(root) {
    if (!root.querySelector('[data-difficulty], [data-match-elo], [data-title-position], [data-title-positions]')) return;
    if (eventElo) {
      showEventElo(root);
      return;
    }
    loadEventElo().then(() => {
      if (root.isConnected) showEventElo(root);
    }).catch(() => {});
  }

  function eloSortHtml(id, metric, selected) {
    const options = [['newest', 'Newest first'], ['high', 'Highest ' + metric], ['low', 'Lowest ' + metric]];
    return '<label class="elo-sort">Sort by <select id="' + id + '">' +
      options.map(([value, label]) => '<option value="' + value + '"' + (value === selected ? ' selected' : '') +
        '>' + label + '</option>').join('') + '</select></label>';
  }

  function sortByEventElo(rows, order, getElo) {
    if (!eventElo || order === 'newest') return;
    const direction = order === 'low' ? 1 : -1;
    rows.sort((a, b) => {
      const left = getElo(a), right = getElo(b);
      if (left == null) return right == null ? 0 : 1;
      if (right == null) return -1;
      return direction * (left - right);
    });
  }

  function wireEloListSort(select, list, state, apply) {
    select.addEventListener('change', () => {
      state.sort = select.value;
      apply();
    });
    apply();
    if (eventElo) return;
    select.disabled = true;
    loadEventElo().then(() => {
      if (!list.isConnected) return;
      select.disabled = false;
      if (state.sort === 'newest') showEventElo(list);
      else apply();
    }).catch(() => {
      if (!list.isConnected) return;
      select.options[0].textContent = 'Elo sorting unavailable';
      select.selectedIndex = 0;
    });
  }

  function playerWithAvatar(uid, query = '') {
    return '<span class="player-ident">' + avatarHtml(uid) + playerLink(uid, query) + '</span>';
  }
  function memberHtml(m) {
    if (TBC.players.has(m)) return playerLink(m);
    return '<span class="unres" title="Could not be resolved to a Roblox account">' + esc(m) + '</span>';
  }
  function entryHtml(part) {
    const content = part.members.length
      ? part.members.map(memberHtml).join(' <span class="mut">&amp;</span> ')
      : esc(part.name);
    return '<span translate="no">' + content + '</span>';
  }
  function originalEntryHtml(part) {
    const text = part.name || '';
    const members = (part.rawMembers || []).map(([raw, uid], index) => ({
      raw: raw || '', uid, index, used: false,
    }));
    let out = '', cursor = 0;
    const lower = text.toLowerCase();
    function findMember(raw, from) {
      const exact = lower.indexOf(raw.toLowerCase(), from);
      if (exact >= 0) return { at: exact, length: raw.length };
      let pattern = '';
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (/\s/.test(ch)) {
          while (i + 1 < raw.length && /\s/.test(raw[i + 1])) i++;
          pattern += '\\s+';
        } else if (/[,/&]/.test(ch)) {
          pattern += '\\s*[,/&]\\s*';
        } else {
          pattern += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
      }
      const match = text.slice(from).match(new RegExp(pattern, 'i'));
      return match ? { at: from + match.index, length: match[0].length } : null;
    }
    while (cursor < text.length) {
      let next = null;
      for (const member of members) {
        if (member.used || !member.raw) continue;
        const found = findMember(member.raw, cursor);
        if (!found) continue;
        if (!next || found.at < next.at || (found.at === next.at && found.length > next.length)) {
          next = { member, at: found.at, length: found.length };
        }
      }
      if (!next) { out += esc(text.slice(cursor)); break; }
      out += esc(text.slice(cursor, next.at));
      const label = text.slice(next.at, next.at + next.length);
      out += next.member.uid != null
        ? '<a href="' + playerHref(next.member.uid) + '">' + esc(label) + '</a>'
        : '<span class="unres" title="Could not be resolved to a Roblox account">' + esc(label) + '</span>';
      next.member.used = true;
      cursor = next.at + next.length;
    }
    return out || entryHtml(part);
  }
  function entryWithAvatars(part, compact) {
    const uids = [...new Set(part.uids || [])];
    const avatars = uids.length
      ? '<span class="avatar-stack">' + uids.map((uid) => avatarHtml(uid, compact ? 'tiny' : 'small')).join('') + '</span>'
      : '';
    return '<span class="entry-ident' + (compact ? ' compact' : '') + '">' + avatars +
      '<span class="entry-text" translate="no">' + originalEntryHtml(part) + '</span></span>';
  }
  function tournamentLink(t, label) {
    return '<a href="' + tournamentHref(t) + '">' + esc(label || t.title) + '</a>';
  }

  const ARCHIVE_YEARS = [...new Set(TBC.groups.map((g) => g.year))].sort((a, b) => b - a);
  const LATEST_TOURNAMENT_DATE = TBC.tournaments.reduce((latest, t) => (t.date > latest ? t.date : latest), '');
  const ONE_V_ONE_AGG = TBC.aggregatesFor('all', '1v1');

  function bracketChipLabel(t) {
    const bits = [];
    if (t.session !== 'unknown') bits.push('Ses ' + t.session);
    if (BK_SHORT[t.bracketKind]) bits.push(BK_SHORT[t.bracketKind]);
    if (t.teamSize !== 'unknown') bits.push(t.teamSize);
    if (t.type !== 'SE') bits.push(t.type);
    return bits.join(' · ') || t.type;
  }

  function resultBadge(t, part) {
    const label = TBC.placementLabel(t, part);
    if (part.isWinner) return '<span class="badge b-win">🏆 Winner</span>';
    if (label === 'Finalist' || label === 'Runner-up') return '<span class="badge b-2">' + label + '</span>';
    return '<span class="badge">' + esc(label) + '</span>';
  }

  function wlHtml(w, l, nc = 0) {
    const ncText = nc ? ' <span class="mut" title="No contests, excluded from win percentage">· ' + num(nc) + ' NC</span>' : '';
    return '<span class="wl nowrap"><span class="w">' + num(w) + '</span><span class="mut">–</span><span class="l">' + num(l) + '</span>' + ncText + '</span>';
  }

  const scoreTxt = (v) => (v == null ? '–' : v === -1 ? 'FF' : String(v));
  // some hosts recorded marker scores like 999–998 to force a result;
  // treat any |score| > 50 (other than -1 forfeits) as "no meaningful score"
  const isJunkScore = (v) => typeof v === 'number' && v !== -1 && Math.abs(v) > 50;
  const junkPair = (s1, s2) => isJunkScore(s1) || isJunkScore(s2);

  function matchRoundName(t, m) {
    return m.isGroup
      ? (m.groupName ? m.groupName + ' · ' : '') + 'Round ' + m.round
      : TBC.roundName(t, m.round);
  }

  function statTile(label, value, note, gold) {
    return '<div class="tile' + (gold ? ' gold' : '') + '">' +
      '<div class="t-label">' + esc(label) + '</div>' +
      '<div class="t-value">' + value + '</div>' +
      (note ? '<div class="t-note">' + note + '</div>' : '') +
      '</div>';
  }

  /* ================= bracket rendering ================= */

  const SOLO_CARD_W = 224, TEAM_CARD_W = 292;
  const CARD_H = 51, COL_GAP = 50, ROW_GAP = 4, PAD = 38, HEAD_H = 36;
  const MATCH_PREDICTIONS = window.TBC_MATCH_PREDICTIONS?.matches || {};

  function videosForSide(m, side) {
    return m.videos?.[side] || [];
  }

  function videoButtonHtml(t, m, side, pageButton) {
    const videos = videosForSide(m, side);
    const pi = side === 0 ? m.p1 : m.p2;
    if (!videos.length || pi < 0) return '';
    const participant = t.parts[pi].name;
    const label = 'Watch match video for ' + participant +
      (videos.length > 1 ? ' (' + videos.length + ' parts)' : '');
    return '<button class="' + (pageButton ? 'video-watch' : 'video-open') + '" type="button" ' +
      'data-video-open data-video-tournament="' + esc(t.slug) + '" data-video-match="' + m.key + '" ' +
      'data-video-side="' + side + '" aria-label="' + esc(label) + '" title="' + esc(label) + '">' +
      '<span aria-hidden="true">▶</span>' +
      (pageButton ? '<span>Watch video' + (videos.length > 1 ? ' · ' + videos.length + ' parts' : '') + '</span>' : '') +
      '</button>';
  }

  function cardWidth(t) {
    return t.teamSize === '2v2' || t.teamSize === '3v3' ? TEAM_CARD_W : SOLO_CARD_W;
  }

  function matchPrediction(t, m) {
    const value = MATCH_PREDICTIONS[t.slug]?.[m.key];
    return Number.isFinite(value) ? [value, 10000 - value] : null;
  }

  function roundedProbabilities(prediction) {
    const exact = prediction.map((value) => value / 100);
    const rounded = exact.map(Math.floor);
    let remaining = 100 - rounded[0] - rounded[1];
    const order = [0, 1].sort((a, b) =>
      (exact[b] - Math.floor(exact[b])) - (exact[a] - Math.floor(exact[a])) || exact[b] - exact[a]);
    for (let i = 0; i < remaining; i++) rounded[order[i]] += 1;
    return rounded;
  }

  function probabilityAttrs(value, rounded) {
    const exact = (value / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
    return ' data-prob="' + rounded + '%" data-prob-exact="' + exact + '%"' +
      (value > 5000 ? ' data-favored="true"' : '');
  }

  function matchRowsHtml(t, m) {
    const junk = junkPair(m.s1, m.s2);
    const prediction = matchPrediction(t, m);
    const rounded = prediction ? roundedProbabilities(prediction) : null;
    return [[m.p1, m.s1], [m.p2, m.s2]].map(([pi, sc], side) => {
      const isWin = m.w >= 0 && pi === m.w;
      let scHtml = m.noContest ? 'NC' : m.st !== 0 ? '' : junk ? (isWin ? '✓' : '') : scoreTxt(sc);
      if (m.st === 0 && m.w >= 0 && m.l >= 0 && m.s1 == null && m.s2 == null) scHtml = isWin ? 'W' : 'L';
      let nameHtml;
      if (pi >= 0) {
        const part = t.parts[pi];
        nameHtml = entryWithAvatars(part, true);
        nameHtml = '<span class="mname" title="' + esc(part.name) + '">' + nameHtml + '</span>';
      } else {
        nameHtml = '<span class="mname mut">' + (m.st === 0 ? '—' : 'TBD') + '</span>';
      }
      const startingSlot = pi >= 0 && (t.type === 'RR' || t.hasGroups
        ? (!t.hasGroups || m.isGroup) && t.matches.find(candidate =>
          (!t.hasGroups || candidate.isGroup) && (candidate.p1 === pi || candidate.p2 === pi)) === m
        : m.round > 0 && (side ? m.pr2 : m.pr1) == null);
      return '<div class="mrow' + (isWin ? ' mwin' : '') + '"' +
        (pi < 0 ? '' : prediction ? probabilityAttrs(prediction[side], rounded[side]) : ' data-prob="—" data-prob-unavailable="true"') + '>' +
        nameHtml + (startingSlot
          ? '<span class="title-position-odds" hidden data-title-position="' +
            t.ti + ':' + pi + '"></span>' : '') + videoButtonHtml(t, m, side, false) +
        '<span class="mscore">' + scHtml + '</span></div>';
    }).join('');
  }

  function matchCard(t, m, x, y, width) {
    return '<span class="mnum" style="left:' + (x - 31) + 'px;top:' + (y + CARD_H / 2 - 9) + 'px">' +
      (m.ident == null ? '' : m.ident) + '</span>' +
      '<div class="match" style="left:' + x + 'px;top:' + y + 'px;width:' + width + 'px" title="' +
      esc(matchRoundName(t, m)) + '">' + matchRowsHtml(t, m) + '</div>';
  }

  function bracketSection(t, ms, name) {
    if (!ms.length) return '';
    const widthOfCard = cardWidth(t);
    const rounds = [...new Set(ms.map((m) => m.round))].sort((a, b) => Math.abs(a) - Math.abs(b));
    const tree = TBC.bracketTreeLayout(ms);
    const pos = new Map();
    const items = [];
    const baseY = PAD + HEAD_H;
    const step = CARD_H + ROW_GAP;
    const columns = rounds.map((r) => ms.filter((m) => m.round === r).sort((a, b) =>
      tree.positions.get(a.ident) - tree.positions.get(b.ident) || a.ident - b.ident));
    let anchor = 0;
    for (let i = 1; i < columns.length; i++) {
      if (columns[i].length > columns[anchor].length) anchor = i;
    }
    const yById = new Map();

    function placeColumn(index, desiredFor) {
      let nextY = baseY;
      for (let i = 0; i < columns[index].length; i++) {
        const m = columns[index][i];
        const desired = desiredFor(m, i);
        const y = Math.max(Math.round(desired), nextY);
        yById.set(m.ident, y);
        nextY = y + step;
      }
    }

    // The densest round defines the compact vertical rhythm.
    placeColumn(anchor, (_, i) => baseY + i * step);

    // Preserve the tree-relative half-slot offset for early play-in matches.
    // Flattening these to the successor card's top edge makes a bottom-slot
    // feeder bend downward instead of following the familiar bracket path.
    for (let i = anchor - 1; i >= 0; i--) {
      placeColumn(i, (m, order) => {
        const successors = ms.filter((candidate) =>
          (candidate.pr1 === m.ident || candidate.pr2 === m.ident) && yById.has(candidate.ident));
        return successors.length
          ? successors.reduce((sum, successor) => sum + yById.get(successor.ident) +
            (tree.positions.get(m.ident) - tree.positions.get(successor.ident)) * step, 0) / successors.length
          : baseY + order * step;
      });
    }

    // Later rounds sit midway between their visible prerequisites. A single
    // prerequisite (the other side is a bye/external drop) stays level.
    for (let i = anchor + 1; i < columns.length; i++) {
      placeColumn(i, (m, order) => {
        const prereqs = [m.pr1, m.pr2].filter((id) => id != null && yById.has(id));
        return prereqs.length
          ? prereqs.reduce((sum, id) => sum + yById.get(id), 0) / prereqs.length
          : baseY + order * step;
      });
    }

    rounds.forEach((r, ci) => {
      const x = PAD + ci * (widthOfCard + COL_GAP);
      for (const m of columns[ci]) {
        const y = yById.get(m.ident);
        pos.set(m.ident, { x, y });
        items.push({ x, y, m });
      }
    });
    const width = PAD * 2 + rounds.length * widthOfCard + (rounds.length - 1) * COL_GAP;
    const height = Math.max(...items.map((it) => it.y)) + CARD_H + PAD;

    let paths = '';
    for (const it of items) {
      for (const [slot, pr] of [it.m.pr1, it.m.pr2].entries()) {
        const p = pr != null ? pos.get(pr) : null;
        if (!p) continue;
        const x1 = p.x + widthOfCard, y1 = p.y + CARD_H / 2;
        const x2 = it.x, y2 = it.y + CARD_H * (slot === 0 ? 0.25 : 0.75);
        const midX = x1 + COL_GAP / 2;
        paths += '<path d="M' + x1 + ' ' + y1 + 'H' + midX + 'V' + y2 + 'H' + x2 + '"></path>';
      }
    }
    let heads = '';
    rounds.forEach((r, ci) => {
      heads += '<div class="round-head" style="left:' + (PAD + ci * (widthOfCard + COL_GAP)) + 'px;width:' + widthOfCard + 'px">' +
        esc(TBC.roundName(t, r)) + '</div>';
    });
    const cards = items.map((it) => matchCard(t, it.m, it.x, it.y, widthOfCard)).join('');
    return '<div class="bracket-sec">' +
      (name ? '<h3>' + esc(name) + '</h3>' : '') +
      '<div class="bracket-scroll"><div class="bracket-canvas" style="width:' + width + 'px;height:' + height + 'px">' +
      '<svg width="' + width + '" height="' + height + '">' + paths + '</svg>' +
      heads + cards +
      '</div></div></div>';
  }

  function bracketHtml(t) {
    const wb = t.matches.filter((m) => !m.isGroup && m.round > 0);
    const lb = t.matches.filter((m) => !m.isGroup && m.round < 0);
    let s = bracketSection(t, wb, lb.length ? 'Winners bracket' : '');
    if (lb.length) {
      s += bracketSection(t, lb, 'Losers bracket');
      s += '<p class="small mut">Teams knocked out of the winners bracket drop into the losers bracket for a second chance.</p>';
    }
    return s;
  }

  function groupStageHtml(t) {
    const names = [...new Set(t.matches.filter((m) => m.isGroup).map((m) => m.groupName || 'Group stage'))];
    if (!names.length) return '';
    const sections = names.map((name) => {
      const matches = t.matches.filter((m) => m.isGroup && (m.groupName || 'Group stage') === name);
      const participantIds = [...new Set(matches.flatMap((m) => [m.p1, m.p2]).filter((pi) => pi >= 0))];
      const stats = new Map(participantIds.map((pi) => [pi, { pi, w: 0, l: 0 }]));
      for (const m of matches) {
        if (m.st !== 0) continue;
        const p1 = stats.get(m.p1), p2 = stats.get(m.p2);
        if (m.w === m.p1) { p1.w += 1; p2.l += 1; }
        else if (m.w === m.p2) { p2.w += 1; p1.l += 1; }
      }
      const order = [...stats.values()].sort((a, b) =>
        b.w - a.w || a.l - b.l || t.parts[a.pi].name.localeCompare(t.parts[b.pi].name));
      let rank = 0;
      let previous = null;
      const rows = order.map((stat, index) => {
        const signature = [stat.w, stat.l].join('|');
        if (signature !== previous) rank = index + 1;
        previous = signature;
        const advanced = t.finalists.has(stat.pi);
        return '<tr><td class="rank">' + rank + '</td><td>' + entryWithAvatars(t.parts[stat.pi], false) + '</td>' +
          '<td class="num">' + stat.w + '</td><td class="num">' + stat.l + '</td>' +
          '<td>' + (advanced ? '<span class="badge b-2">Advanced</span>' : '<span class="badge">Group stage</span>') + '</td></tr>';
      }).join('');
      const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
      const schedule = rounds.map((round) => {
        const roundMatches = matches.filter((m) => m.round === round).sort((a, b) => a.key - b.key);
        return '<section class="rr-round"><h3>Round ' + round + '</h3><div class="rr-match-grid">' +
          roundMatches.map((m) => '<div class="rr-match-wrap"><span class="rr-match-num">' +
            (m.ident == null ? '' : m.ident) + '</span><div class="match rr-match">' +
            matchRowsHtml(t, m) + '</div></div>').join('') + '</div></section>';
      }).join('');
      return '<section class="group-stage-section"><h2>' + esc(name) + '</h2>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="rank">#</th><th>Entry</th>' +
        '<th class="num">W</th><th class="num">L</th><th>Result</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<div class="rr-schedule">' + schedule + '</div></section>';
    }).join('');
    return '<div class="card section group-stage"><h2>Group stage</h2>' + sections + '</div>';
  }

  /* ---- round robin ---- */

  function rrRoundsHtml(t) {
    const rounds = [...new Set(t.matches.map((m) => m.round))].sort((a, b) => a - b);
    return '<div class="rr-schedule">' + rounds.map((round) => {
      const matches = t.matches.filter((m) => m.round === round).sort((a, b) => a.ident - b.ident);
      return '<section class="rr-round"><h2>' + esc(TBC.roundName(t, round)) + '</h2>' +
        '<div class="rr-match-grid">' + matches.map((m) =>
          '<div class="rr-match-wrap"><span class="rr-match-num">' + (m.ident == null ? '' : m.ident) + '</span>' +
          '<div class="match rr-match">' + matchRowsHtml(t, m) + '</div></div>'
        ).join('') + '</div></section>';
    }).join('') + '</div>';
  }

  function rrStandingsHtml(t) {
    const order = t.parts.slice().sort((a, b) => a.placement - b.placement || a.name.localeCompare(b.name));
    let standings = '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
      '<th class="rank">#</th><th>Entry</th><th class="num">W</th><th class="num">L</th><th class="num">Games</th><th>Result</th>' +
      '</tr></thead><tbody>';
    for (const p of order) {
      standings += '<tr><td class="rank">' + p.placement + '</td><td>' + entryWithAvatars(p, false) + '</td>' +
        '<td class="num">' + p.w + '</td><td class="num">' + p.l + '</td>' +
        '<td class="num">' + p.gw + '–' + p.gl + '</td><td>' + resultBadge(t, p) + '</td></tr>';
    }
    standings += '</tbody></table></div>';

    return rrRoundsHtml(t) +
      '<div class="card section"><h2>Standings</h2>' + standings + '</div>' +
      '<div class="card section"><details class="results-details"><summary>Results grid</summary>' +
      '<div class="lazy-detail-content"></div></details></div>';
  }

  function rrMatrixHtml(t) {
    const order = t.parts.slice().sort((a, b) => a.placement - b.placement || a.name.localeCompare(b.name));
    const cell = new Map(); // "a|b" -> [{s, win}]
    for (const m of t.matches) {
      if (m.st !== 0 || m.p1 < 0 || m.p2 < 0) continue;
      const add = (a, b, sa, sb, won) => {
        const k = a + '|' + b;
        if (!cell.has(k)) cell.set(k, []);
        const txt = junkPair(sa, sb) || (sa == null && sb == null)
          ? (won === 1 ? 'W' : won === 0 ? 'L' : '—')
          : scoreTxt(sa) + '–' + scoreTxt(sb);
        cell.get(k).push({ txt, won });
      };
      add(m.p1, m.p2, m.s1, m.s2, m.w === m.p1 ? 1 : m.w === m.p2 ? 0 : -1);
      add(m.p2, m.p1, m.s2, m.s1, m.w === m.p2 ? 1 : m.w === m.p1 ? 0 : -1);
    }
    let matrix = '<div class="tbl-wrap"><table class="tbl rr-matrix"><thead><tr><th class="rname">Entry</th>';
    order.forEach((_, i) => { matrix += '<th>' + (i + 1) + '</th>'; });
    matrix += '</tr></thead><tbody>';
    order.forEach((p, i) => {
      matrix += '<tr><td class="rname">' + (i + 1) + '. ' + entryWithAvatars(p, true) + '</td>';
      order.forEach((q) => {
        if (p === q) { matrix += '<td class="diag"></td>'; return; }
        const res = cell.get(p.pi + '|' + q.pi);
        if (!res) { matrix += '<td class="mut">·</td>'; return; }
        matrix += '<td>' + res.map((r) =>
          '<span class="' + (r.won === 1 ? 'c-winx' : r.won === 0 ? 'c-lossx' : '') + '">' + r.txt + '</span>'
        ).join('<br>') + '</td>';
      });
      matrix += '</tr>';
    });
    matrix += '</tbody></table></div>';
    // color whole cells via class on td is cleaner; simple post-process:
    matrix = matrix
      .replace(/<td><span class="c-winx">/g, '<td class="c-win"><span>')
      .replace(/<td><span class="c-lossx">/g, '<td class="c-loss"><span>');

    return '<p class="small mut">Scores read row vs. column.</p>' + matrix;
  }

  /* ================= views ================= */

  let closeEloPlayback = null;
  let rankPreviewDialog;

  function setNav(key) {
    document.querySelectorAll('#site-nav a').forEach((a) => {
      const active = a.dataset.nav === key;
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  function render(key, title, html, wire, fullTitleOverride) {
    closeEloPlayback?.();
    closeEloPlayback = null;
    if (rankPreviewDialog?.open) rankPreviewDialog.close();
    setNav(key);
    document.title = fullTitleOverride || (title ? title + ' — ' + SITE_NAME : SITE_NAME);
    const currentUrl = location.origin + location.pathname;
    const canonical = document.querySelector('link[rel="canonical"]');
    const openGraphUrl = document.querySelector('meta[property="og:url"]');
    const openGraphTitle = document.querySelector('meta[property="og:title"]');
    if (canonical) canonical.href = currentUrl;
    if (openGraphUrl) openGraphUrl.content = currentUrl;
    if (openGraphTitle) openGraphTitle.content = document.title;
    closeVideoModal();
    if (playerMatchObserver) {
      playerMatchObserver.disconnect();
      playerMatchObserver = null;
    }
    $view.classList.remove('show-predictions');
    delete $view.dataset.staticRoute;
    delete $view.dataset.ratingCurrent;
    delete $view.dataset.ratingCurrentDate;
    delete $view.dataset.ratingPeak;
    delete $view.dataset.ratingPeakDate;
    // Scrolling after a large insertion forces Safari to synchronously lay out
    // the whole new page before it can display the route.
    window.scrollTo(0, 0);
    $view.innerHTML = html;
    if (['home', 'players', 'compare'].includes(key) && !$view.querySelector('.local-rating-note')) {
      const heading = $view.querySelector('.home-lede, .p-sub') || $view.querySelector('h1');
      heading?.insertAdjacentHTML('afterend',
        '<p class="small mut local-rating-note">Match records include your edits. Ratings after the edited events are locally reconstructed estimates.</p>');
    }
    if (wire) wire($view);
    wireAvatars($view, true);
  }

  /* ---------- video modal ---------- */

  const $videoModal = document.getElementById('video-modal');
  const $videoModalTitle = document.getElementById('video-modal-title');
  const $videoModalKicker = document.getElementById('video-modal-kicker');
  const $videoParts = document.getElementById('video-parts');
  const $videoEmbed = document.getElementById('video-embed');
  const $videoNote = document.getElementById('video-modal-note');
  const $videoExternal = document.getElementById('video-external');
  let activeModalVideos = [];
  let activeModalParticipant = '';

  function youtubeVideoSource(url) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      let id = '';
      if (host === 'youtu.be') {
        id = parsed.pathname.split('/').filter(Boolean)[0] || '';
      } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
        id = parsed.searchParams.get('v') || '';
        if (!id) {
          const path = parsed.pathname.split('/').filter(Boolean);
          if (['embed', 'shorts', 'live'].includes(path[0])) id = path[1] || '';
        }
      }
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;

      const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
      const rawStart = parsed.searchParams.get('start') ||
        parsed.searchParams.get('t') || hashParams.get('t') || '';
      let start = 0;
      if (/^\d+$/.test(rawStart)) {
        start = Number(rawStart);
      } else {
        const time = rawStart.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
        if (time && rawStart) {
          start = Number(time[1] || 0) * 3600 + Number(time[2] || 0) * 60 + Number(time[3] || 0);
        }
      }
      if (!Number.isSafeInteger(start) || start < 0) start = 0;
      return { id, start };
    } catch (e) {
      return null;
    }
  }

  function clearVideoModal() {
    $videoEmbed.replaceChildren();
    $videoParts.replaceChildren();
    $videoNote.textContent = '';
    $videoNote.hidden = true;
    $videoExternal.removeAttribute('href');
    activeModalVideos = [];
    activeModalParticipant = '';
  }

  function closeVideoModal() {
    if ($videoModal.open) $videoModal.close();
    else clearVideoModal();
  }

  function loadVideoPart(index) {
    const video = activeModalVideos[index];
    if (!video) return;
    const [url, note] = video;
    const source = youtubeVideoSource(url);
    $videoEmbed.replaceChildren();
    if (source) {
      const iframe = document.createElement('iframe');
      iframe.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(source.id) +
        '?autoplay=1&rel=0' + (source.start ? '&start=' + source.start : '');
      iframe.title = activeModalParticipant + ' match video' +
        (activeModalVideos.length > 1 ? ', part ' + (index + 1) : '');
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      $videoEmbed.appendChild(iframe);
    } else {
      const message = document.createElement('p');
      message.className = 'video-load-error';
      message.textContent = 'This video cannot be embedded. Open it on YouTube instead.';
      $videoEmbed.appendChild(message);
    }
    $videoExternal.href = url;
    $videoNote.textContent = note || '';
    $videoNote.hidden = !note;
    $videoParts.querySelectorAll('button').forEach((button, buttonIndex) => {
      button.setAttribute('aria-pressed', String(buttonIndex === index));
    });
  }

  function openVideoModal(button) {
    const t = TBC.bySlug.get(button.dataset.videoTournament);
    const matchKey = Number(button.dataset.videoMatch);
    const side = Number(button.dataset.videoSide);
    const m = t?.matches.find((item) => item.key === matchKey);
    const pi = m && (side === 0 ? m.p1 : m.p2);
    const videos = m ? videosForSide(m, side) : [];
    if (!t || !m || pi == null || pi < 0 || !videos.length) return;

    activeModalVideos = videos;
    activeModalParticipant = t.parts[pi].name;
    $videoModalTitle.textContent = activeModalParticipant + ' video';
    $videoModalKicker.textContent = t.title + ' · ' + matchRoundName(t, m) + ' · Match ' + m.ident;
    $videoModalKicker.insertAdjacentHTML('beforeend', videoEloSlot(t, m));
    wireEventElo($videoModalKicker);
    $videoParts.hidden = videos.length < 2;
    if (videos.length > 1) {
      videos.forEach((video, index) => {
        const partButton = document.createElement('button');
        partButton.type = 'button';
        partButton.textContent = 'Part ' + (index + 1);
        partButton.setAttribute('aria-pressed', String(index === 0));
        partButton.addEventListener('click', () => loadVideoPart(index));
        $videoParts.appendChild(partButton);
      });
    }
    if (typeof $videoModal.showModal === 'function') $videoModal.showModal();
    else $videoModal.setAttribute('open', '');
    loadVideoPart(0);
  }

  document.getElementById('video-modal-close').addEventListener('click', closeVideoModal);
  $videoModal.addEventListener('close', clearVideoModal);
  $videoModal.addEventListener('click', (e) => {
    if (e.target === $videoModal) closeVideoModal();
  });
  document.addEventListener('click', (e) => {
    const button = e.target.closest('[data-video-open]');
    if (button) openVideoModal(button);
  });

  /* ---------- home ---------- */

  function pageHeading(title, details = '') {
    return '<header class="page-banner"><h1>' + esc(title) + '</h1>' + details + '</header>';
  }

  function playersHref(view = '', solo = false, custom = false) {
    const params = new URLSearchParams();
    if (view) params.set('view', view);
    if (solo) params.set('format', '1v1');
    if (custom) params.set('custom', '1');
    const query = params.toString();
    return SITE_ROOT + 'players/' + (query ? '?' + query : '');
  }

  function ratingFormatLinks(overallHref, soloHref, solo) {
    return '<nav class="rank-format" aria-label="Rating ladder">' +
      '<a href="' + esc(overallHref) + '"' + (!solo ? ' aria-current="page"' : '') + '>Overall</a>' +
      '<a href="' + esc(soloHref) + '"' + (solo ? ' aria-current="page"' : '') + '>1v1</a></nav>';
  }

  function playersSectionHtml(view = '', solo = false, custom = false) {
    const viewingTable = view !== 'best';
    const active = ' class="active" aria-current="page"';
    const years = ARCHIVE_YEARS.map((year) =>
      '<a href="' + esc(playersHref(year, solo, custom)) + '"' + (view === String(year) ? active : '') + '>' + year + '</a>'
    ).join('');
    const allYears = '<a href="' + esc(playersHref('', solo, custom)) + '"' +
      (viewingTable && !ARCHIVE_YEARS.includes(Number(view)) ? active : '') + '>All years</a>';
    return '<header class="page-banner page-banner-actions"><h1>Players &amp; Rankings</h1>' +
      '<a class="btn" href="' + SITE_ROOT + 'compare/">Compare players →</a></header>' +
      '<nav aria-label="Players and rankings"><div class="tabs">' +
      '<a href="' + esc(playersHref('', solo, custom)) + '"' + (viewingTable ? active : '') + '>Player table</a>' +
      '<a href="' + esc(playersHref('best', solo)) + '"' + (view === 'best' ? active : '') + '>Elo history</a></div>' +
      '<div class="year-bar players-years"><span>By year</span>' + allYears + years + '</div></nav>';
  }

  function playerBrowseControls(period, solo, custom) {
    return ratingFormatLinks(playersHref(period, false, custom), playersHref(period, true, custom), solo) +
      '<a class="btn" id="pl-custom" href="' + esc(playersHref(period, solo, !custom)) + '">' +
      (custom ? 'Back to overview' : 'Custom search') + '</a>';
  }

  function playerBrowseFocus(custom) {
    const control = document.activeElement;
    if (control?.id === 'pl-custom') return custom ? '#pl-q' : '#pl-custom';
    if (control?.closest('.players-years')) return '.players-years [aria-current]';
    if (control?.closest('.player-search .rank-format')) return '.player-search .rank-format [aria-current]';
    return null;
  }

  function hasLowRatingSample(data, uid, snapshot) {
    const row = data?.rows?.get(uid);
    return Boolean(data?.ratingConfidence?.has(uid) && row && snapshot != null && snapshot >= row[1]);
  }

  function ratingSummaryFromHistory(data, uid) {
    const row = data.rows.get(uid);
    const peakRow = data.peaks.get(uid);
    const peakSnapRow = data.peakDates.get(uid);
    if (!row || row.length < 3 || !peakRow || !peakSnapRow) return null;
    const lastOffset = row.length - 1;
    const currentSnapIdx = row[1] + lastOffset - 2;
    const peakSnapIdx = peakSnapRow[lastOffset];
    return {
      uid,
      current: row[lastOffset],
      currentDate: data.snapshots[currentSnapIdx]?.[1] || '',
      peak: peakRow[lastOffset],
      peakDate: data.snapshots[peakSnapIdx]?.[1] || '',
      peakSnapshot: peakSnapIdx,
      lowRatingSample: hasLowRatingSample(data, uid, currentSnapIdx),
    };
  }

  function sortedCurrentRatings(data) {
    const records = data.solo ? ONE_V_ONE_AGG : TBC.agg;
    return [...data.rows.keys()]
      .filter((uid) => TBC.players.has(uid))
      .map((uid) => ratingSummaryFromHistory(data, uid))
      .filter(Boolean)
      .sort((a, b) => compareCurrentRatings(a, b, records));
  }

  function compareCurrentRatings(a, b, records) {
    return b.current - a.current ||
      (records.get(b.uid)?.mw || 0) - (records.get(a.uid)?.mw || 0) ||
      playerName(a.uid).localeCompare(playerName(b.uid), undefined, {sensitivity:'base'});
  }

  function sortedPeakRatings(data) {
    return [...data.rows.keys()]
      .filter((uid) => TBC.players.has(uid))
      .map((uid) => ratingSummaryFromHistory(data, uid))
      .filter(Boolean)
      .sort((a, b) => {
        if (b.peak !== a.peak) return b.peak - a.peak;
        if (b.current !== a.current) return b.current - a.current;
        return a.peakSnapshot - b.peakSnapshot ||
          playerName(a.uid).localeCompare(playerName(b.uid), undefined, { sensitivity: 'base' });
      });
  }

  const RANK_TIERS = [
    {key:'recruit', name:'Recruit', color:'#62b73b'},
    {key:'warlord', name:'Warlord', color:'#318fec'},
    {key:'phantom', name:'Phantom', color:'#737984'},
    {key:'necrolord', name:'Necrolord', color:'#ef515c'},
    {key:'void', name:'Void Sovereign', color:'#ae69ef'},
  ];
  const VOID_TIER = RANK_TIERS.length - 1;
  const NECROLORD_TIER = VOID_TIER - 1;
  const VOID_PLACES = 15;
  const RATING_COLUMNS = ['rating', 'peakrating', 'rankheld'];
  const rankHistoryCache = new WeakMap();
  const currentLadderCache = new WeakMap();
  const ACTIVE_MATCH_MINIMUM = 5;
  const ELO_ACTIVITY_RULE = 'Necrolord and Void Sovereign require ' + ACTIVE_MATCH_MINIMUM +
    ' played matches in the last 12 months in this ladder. The activity count excludes forfeits and no contests. ' +
    'All players are eligible for Recruit, Warlord, and Phantom.';

  function rankSizes(count, upperTierLimit = count) {
    const voidCount = Math.min(upperTierLimit, VOID_PLACES);
    const necrolord = Math.min(upperTierLimit - voidCount, Math.round(count * 0.02));
    const phantom = Math.min(count - voidCount - necrolord, Math.round(count * 0.075));
    const recruit = Math.min(count - voidCount - necrolord - phantom, Math.round(count * 0.70));
    const warlord = count - recruit - phantom - necrolord - voidCount;
    return [recruit, warlord, phantom, necrolord, voidCount];
  }

  function rankAtPlace(place, sizes) {
    let cutoff = 0;
    for (let tier = VOID_TIER; tier >= 0; tier--) {
      cutoff += sizes[tier];
      if (place <= cutoff) {
        // Within numbered tiers, the smallest place has the highest strength.
        return {tier, place, strength:tier + (tier >= NECROLORD_TIER ? 1 / place : 0)};
      }
    }
    return null;
  }

  function currentLadder(data) {
    const date = new Date();
    const today = date.toISOString().slice(0, 10);
    const cached = currentLadderCache.get(data);
    if (cached?.today === today) return cached;
    const month = date.getUTCMonth();
    date.setUTCFullYear(date.getUTCFullYear() - 1);
    if (date.getUTCMonth() !== month) date.setUTCDate(0);
    const counts = TBC.playedMatchCounts(date.toISOString().slice(0, 10), today, data.solo, data.version);
    const rows = sortedCurrentRatings(data).map(item => ({...item, matches:counts.get(item.uid) ?? 0}));
    let upperTierCount = 0;
    let lastUpperTierIndex = -1;
    let skipped = 0;
    // Fill the upper tiers in Elo order. Each candidate's cutoff accounts for
    // the players ahead who would have to be excluded to award that place.
    for (const [index, item] of rows.entries()) {
      if (item.matches < ACTIVE_MATCH_MINIMUM) {
        skipped++;
        continue;
      }
      const sizes = rankSizes(rows.length - skipped);
      if (upperTierCount >= sizes[VOID_TIER] + sizes[NECROLORD_TIER]) break;
      upperTierCount++;
      lastUpperTierIndex = index;
    }
    const active = rows.filter((item, index) => {
      item.inactive = index < lastUpperTierIndex && item.matches < ACTIVE_MATCH_MINIMUM;
      return !item.inactive;
    });
    const sizes = rankSizes(active.length, upperTierCount);
    let place = 1;
    for (const item of rows) {
      item.rank = rankAtPlace(place, sizes);
      if (!item.inactive) place++;
    }
    const result = {today, rows, active, sizes, byPlayer:new Map(rows.map(item => [item.uid, item]))};
    currentLadderCache.set(data, result);
    return result;
  }

  function rankHistory(data) {
    if (rankHistoryCache.has(data)) return rankHistoryCache.get(data);
    const groups = data.snapshots.map(() => []);
    const days = data.snapshots.map(([, date]) => Date.parse(date) / 86400000);
    const records = data.solo ? ONE_V_ONE_AGG : TBC.agg;
    const byPlayer = new Map();
    for (const [uid, row] of data.rows) {
      if (!TBC.players.has(uid)) continue;
      byPlayer.set(uid, []);
      for (let offset = 2; offset < row.length; offset++) {
        groups[row[1] + offset - 2].push({uid, current:row[offset]});
      }
    }
    for (const [index, group] of groups.entries()) {
      group.sort((a, b) => compareCurrentRatings(a, b, records));
      const gap = index ? days[index] - days[index - 1] : 0;
      const sizes = rankSizes(group.length);
      for (const [order, item] of group.entries()) {
        const rank = rankAtPlace(order + 1, sizes);
        const series = byPlayer.get(item.uid);
        const previous = series.at(-1);
        const best = !previous || rank.strength > previous.peak.strength;
        const held = previous && previous.rank.strength === previous.peak.strength ? gap : 0;
        const numberOne = previous?.rank.place === 1 ? gap : 0;
        series.push({
          rank,
          peak:best ? rank : previous.peak,
          peakHeld:best ? 0 : previous.peakHeld + held,
          totalOne:(previous?.totalOne ?? 0) + numberOne,
          wasOne:rank.place === 1 || previous?.wasOne,
        });
        item.rank = rank;
      }
    }
    const result = {byPlayer, latest:groups.at(-1) || []};
    rankHistoryCache.set(data, result);
    return result;
  }

  function playerRankAt(data, uid, index = null) {
    if (!data?.rows.has(uid)) return null;
    const series = rankHistory(data).byPlayer.get(uid);
    if (!series?.length) return null;
    if (index == null) return series.at(-1);
    return series[index - data.rows.get(uid)[1]] || null;
  }

  function profilePeakRank(historicalPeak, current) {
    if (current && !current.inactive && current.rank.strength > (historicalPeak?.strength ?? -Infinity)) {
      return current.rank;
    }
    return historicalPeak;
  }

  function rankBadgeHtml(rank, extraClass = '', context = '') {
    if (!rank) return '';
    const tier = RANK_TIERS[rank.tier];
    const place = rank.tier >= NECROLORD_TIER && rank.place;
    const isVoid = rank.tier === VOID_TIER;
    const podium = isVoid && place ? ['', ' gold', ' silver', ' bronze'][place] || '' : '';
    const name = tier.name + (place ? ' #' + place : '');
    const filename = tier.key + (isVoid && place ? '-' + place : '') + '.png';
    const version = rank.tier === VOID_TIER && place >= 1 && place <= 3 ? '?v=2' : '';
    const src = SITE_ROOT + 'assets/ranks/' + filename + version;
    const label = (context ? context + ' · ' : '') + name;
    const number = rank.tier === NECROLORD_TIER && place ? ' data-rank-number="#' + place + '"' : '';
    return '<a class="rank-badge ' + extraClass + '"' + number + ' href="' + src + '" aria-haspopup="dialog" data-rank-preview="' +
      esc(label) + '" aria-label="Enlarge ' + esc(label) + '" title="' + esc(label) + '"><img class="rank-crest ' + tier.key + podium +
      '" src="' + src + '" width="256" height="256" alt="" loading="lazy" decoding="async"></a>';
  }

  function openRankPreview(link) {
    // Older browsers without <dialog> keep the plain image link behavior.
    if (typeof HTMLDialogElement === 'undefined') {
      window.open(link.href, '_blank', 'noopener');
      return;
    }
    if (!rankPreviewDialog) {
      rankPreviewDialog = document.createElement('dialog');
      rankPreviewDialog.className = 'rank-preview';
      rankPreviewDialog.setAttribute('aria-labelledby', 'rank-preview-title');
      rankPreviewDialog.innerHTML = '<div class="rank-preview-content">' +
        '<div class="rank-preview-header"><h2 id="rank-preview-title"></h2>' +
        '<button type="button" class="btn" aria-label="Close badge preview" autofocus>×</button></div>' +
        '<div class="rank-preview-art"><img alt=""></div></div>';
      rankPreviewDialog.querySelector('button').onclick = () => rankPreviewDialog.close();
      rankPreviewDialog.addEventListener('click', event => {
        if (event.target === rankPreviewDialog) rankPreviewDialog.close();
      });
      document.body.appendChild(rankPreviewDialog);
    }
    const label = link.dataset.rankPreview;
    const image = rankPreviewDialog.querySelector('img');
    const art = image.parentElement;
    if (link.dataset.rankNumber) art.dataset.rankNumber = link.dataset.rankNumber;
    else art.removeAttribute('data-rank-number');
    rankPreviewDialog.querySelector('h2').textContent = label;
    image.alt = label;
    image.src = link.href;
    rankPreviewDialog.showModal();
  }

  function lowRatingSampleHtml() {
    return '<span class="low-sample-warning"><span class="low-sample-icon" aria-hidden="true">!</span>Low sample size</span>';
  }

  function inactiveEloHtml(item) {
    if (!item?.inactive) return '';
    const label = 'Inactive. ' + item.matches + ' of ' + ACTIVE_MATCH_MINIMUM +
      ' matches played in the last 12 months. Would be #' + item.rank.place + ' if active.';
    return '<span class="elo-inactive-icon" role="img" aria-label="' + label +
      '" title="' + label + '"></span>';
  }

  function profileCurrentRankBadgeHtml(current, extraClass = '', caption = 'Current') {
    const badge = rankBadgeHtml(current?.rank, extraClass, caption + (current?.inactive ? ' would-be rank' : ' rank'));
    return current?.inactive
      ? '<span class="profile-inactive-rank-art">' + badge + inactiveEloHtml(current) + '</span>'
      : badge;
  }

  function rankEloHtml(elo, rank, rankContext = '', current = null) {
    return elo == null ? '<span class="mut">–</span>' :
      '<span class="rank-elo">' + rankBadgeHtml(rank, '', rankContext) + '<strong>' + num(elo) + '</strong>' +
      inactiveEloHtml(current) + '</span>';
  }

  function rankDays(days) {
    return days == null ? '–' : num(days) + (days === 1 ? ' day' : ' days');
  }

  function rankDistributionLine(standings, sizes) {
    const lo = standings.at(-1).current, hi = standings[0].current;
    const unit = Math.max(25, Math.ceil((hi - lo + 1) / 24 / 25) * 25);
    const start = Math.floor(lo / unit) * unit;
    const bins = Array(Math.floor((hi - start) / unit) + 1).fill(0);
    standings.forEach(({current}) => { bins[Math.floor((current - start) / unit)]++; });
    const end = start + bins.length * unit;
    const step = Math.max(1, Math.ceil(Math.max(...bins) / 4 / 5) * 5);
    const max = 4 * step;
    const width = 900, height = 204;
    const x = elo => (elo - start) / (end - start) * width;
    const y = count => height - 4 - (height - 8) * count / max;
    let offset = standings.length, lower = start;
    const bands = sizes.map((size, index) => {
      if (!size) return '';
      offset -= size;
      const upper = offset ? (standings[offset - 1].current + standings[offset].current) / 2 : end;
      const band = '<rect x="' + x(lower) + '" y="0" width="' + (x(upper) - x(lower)) + '" height="' + height +
        '" fill="' + RANK_TIERS[index].color + '" fill-opacity="0.14"/>';
      lower = upper;
      return band;
    }).join('');
    const grid = [4, 3, 2, 1, 0].map(n =>
      '<line x1="0" x2="' + width + '" y1="' + y(n * step) + '" y2="' + y(n * step) + '"/>').join('');
    const points = bins.map((count, i) => {
      const first = start + i * unit;
      return {x:x(first + unit / 2), y:y(count),
        label:num(first) + '–' + num(first + unit - 1) + ' Elo · ' + num(count) + ' players'};
    });
    return '<div class="rank-distribution-chart"><div class="rank-y-axis" aria-hidden="true">' +
      [4,3,2,1,0].map(n => '<span>' + num(n * step) + '</span>').join('') + '</div>' +
      '<svg class="rank-distribution-plot" viewBox="0 0 ' + width + ' ' + height +
      '" preserveAspectRatio="none" role="group" aria-label="Player count by Elo range. Colored bands show the rank cutoffs.">' +
      bands + '<g class="rank-distribution-grid">' + grid + '</g><polyline points="' +
      points.map(point => point.x + ',' + point.y).join(' ') + '"/>' +
      points.map(point => '<circle cx="' + point.x + '" cy="' + point.y + '" r="3" role="img" aria-label="' +
        point.label + '"><title>' + point.label + '</title></circle>').join('') + '</svg>' +
      '<div class="rank-x-axis"><span>' + num(start) + '</span><span>Elo</span><span>' + num(end) + '</span></div></div>';
  }

  function ranksHref(solo = false) {
    return SITE_ROOT + 'ranks/' + (solo ? '?format=1v1' : '');
  }

  function viewRanks() {
    const title = 'Tower Battles Rank Tracker';
    const solo = new URLSearchParams(location.search).get('format') === '1v1';
    const restoreFormatFocus = document.activeElement.closest('.rank-format') !== null;
    const html = '<section class="page-banner rank-hero" aria-labelledby="rank-title"><div class="rank-hero-copy">' +
      '<h1 id="rank-title">' + title + '</h1>' +
      '<p>Track Elo ratings, rank cutoffs, and the players who held the top spot.</p></div>' +
      '<div class="rank-hero-art" aria-hidden="true"><img src="' + SITE_ROOT +
      'assets/ranks/void-1.png?v=2" width="256" height="256" alt=""></div></section>' +
      '<div class="rank-toolbar">' + ratingFormatLinks(ranksHref(), ranksHref(true), solo) +
      '<p id="rank-snapshot" role="status">Loading ratings…</p></div><div id="rank-data"></div>';
    render('ranks', title, html, root => {
      const body = root.querySelector('#rank-data');
      const snapshot = root.querySelector('#rank-snapshot');
      if (restoreFormatFocus) root.querySelector('.rank-format [aria-current="page"]').focus();
      loadRatingHistory(solo).then(data => {
        if (!body.isConnected) return;
        const history = rankHistory(data);
        const ladder = currentLadder(data);
        const {active:standings, sizes} = ladder;
        if (!ladder.rows.length) {
          snapshot.textContent = 'No rated players in this format.';
          return;
        }
        const snapshotDate = data.snapshots.at(-1)[1];
        snapshot.innerHTML = '<strong>' + num(standings.length) + ' ranked of ' + num(ladder.rows.length) +
          ' rated players</strong>' +
          '<span aria-hidden="true"> · </span><time datetime="' + esc(snapshotDate) + '">' +
          esc(fmtDate(snapshotDate)) + '</time>';
        const query = solo ? '?format=1v1' : '?format=all';
        const podium = standings.slice(0, 3).map((row, index) => {
          const place = index + 1;
          return '<li class="rank-podium-row"><span class="rank-podium-place" aria-hidden="true">#' + place + '</span>' +
            rankBadgeHtml(row.rank) + '<div class="rank-podium-player">' +
            playerLink(row.uid, query) + '<span>' + num(row.current) + ' Elo</span></div></li>';
        }).join('');
        const formatPct = ratio => (ratio * 100).toLocaleString('en-US', {maximumFractionDigits:2}) + '%';
        let end = standings.length;
        const bands = RANK_TIERS.map((tier, index) => {
          const count = sizes[index];
          const start = end - count;
          const lower = (standings.length - end) / standings.length;
          const upper = (standings.length - start) / standings.length;
          const low = standings[end - 1]?.current, high = standings[start]?.current;
          const elo = !count ? 'No ranked players' : (low === high ? num(low) : num(low) + '–' + num(high)) + ' Elo';
          end = start;
          return '<article class="card rank-tier-card" style="--rank-color:' + tier.color + '">' +
            '<div class="rank-tier-art">' + rankBadgeHtml({tier:index}, 'rank-badge-large') + '</div>' +
            '<div class="rank-tier-details"><h3>' + tier.name + '</h3>' +
            '<p class="rank-tier-elo">' + elo + '</p>' +
            '<p>' + num(count) + (count === 1 ? ' ranked player' : ' ranked players') + ' · ' +
            formatPct(count / standings.length) + '</p>' +
            '<p>' + formatPct(lower) + '–' + formatPct(upper) + ' percentile</p>' +
            (count && index >= NECROLORD_TIER ? '<p>Places #' + (start + 1) + '–#' + (start + count) + '</p>' : '') +
            '</div></article>';
        }).join('');
        const reigns = [...history.byPlayer.entries()].filter(([, series]) => series.at(-1).wasOne)
          .map(([uid, series]) => ({uid, days:series.at(-1).totalOne}))
          .sort((a, b) => b.days - a.days || playerName(a.uid).localeCompare(playerName(b.uid)));
        const currentLink = '<a href="' + playersHref(solo ? '1v1' : 'current', solo) + '">Current Elo leaderboard →</a>';
        const ladderHtml =
          '<section class="rank-section" aria-labelledby="rank-tiers-title"><h2 id="rank-tiers-title">Rank tiers</h2>' +
          '<p class="mut small">Tier percentages and percentile ranges use the ' + num(standings.length) +
          ' players eligible for a current rank. Tier targets are rounded to whole players.</p>' +
          '<div class="rank-tier-grid">' + bands + '</div></section>' +
          '<div class="rank-overview rank-section">' +
          '<section class="card rank-distribution"><h2>Elo distribution</h2>' +
          '<p class="rank-chart-label">Ranked players per Elo range</p>' + rankDistributionLine(standings, sizes) +
          '<details class="rank-rules"><summary>How ranks are assigned</summary>' +
          '<p>' + ELO_ACTIVITY_RULE + ' Void Sovereign covers the top ' + VOID_PLACES +
          ' places. Necrolord starts at #' + (VOID_PLACES + 1) +
          ' and covers about 2% of the ladder. Recruit targets 70%, Phantom 7.5%, and Warlord fills the remaining places. ' +
          'At equal Elo, match wins and player name break ties, so tier Elo ranges can overlap. ' +
          '<a href="' + SITE_ROOT + 'changes/">How provisional Elo works</a>.</p></details></section>' +
          '<section class="card rank-podium"><h2>Current top three</h2><ol>' + podium + '</ol>' +
          '<p class="small">' + currentLink + '</p></section></div>';
        replaceAvatarHtml(body, ladderHtml +
          '<section class="card rank-section rank-reigns"><h2>Most time at #1</h2>' +
          '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Player</th><th class="num">Total time at #1</th></tr></thead><tbody>' +
          reigns.map(row => '<tr><td>' + playerWithAvatar(row.uid, query) + '</td><td class="num">' +
            rankDays(row.days) + '</td></tr>').join('') + '</tbody></table></div>' +
          '<p class="mut small">Ranks are measured after each tournament. Peak rank held adds all time spent at a player’s best tier, ' +
          'or at their exact best Necrolord or Void place. Time is measured through the latest tournament snapshot.</p></section>');
      }).catch(() => {
        if (snapshot.isConnected) snapshot.textContent = 'Rank history could not be loaded.';
      });
    }, title);
  }

  function recentFinalsVideoCards(count) {
    const picks = [];
    const usedGroups = new Set();
    const groupsDesc = TBC.groupsByDate.slice().reverse();
    for (const pass of [0, 1]) {
      for (const g of groupsDesc) {
        if (picks.length >= count) break;
        if (usedGroups.has(g.idx)) continue;
        for (const t of g.tournaments) {
          if (picks.length >= count) break;
          if (pass === 0 && (t.teamSize !== '1v1' || t.session !== 'B')) continue;
          for (const m of t.matches) {
            if (picks.length >= count) break;
            const winSide = m.w === m.p1 ? 0 : m.w === m.p2 ? 1 : -1;
            const otherSide = winSide === 0 ? 1 : 0;
            const chosenSide = pass === 0
              ? (winSide >= 0 && videosForSide(m, winSide).length ? winSide : -1)
              : (winSide >= 0 && videosForSide(m, winSide).length ? winSide
                : videosForSide(m, otherSide).length ? otherSide : -1);
            if (chosenSide < 0) continue;
            const firstUrl = videosForSide(m, chosenSide)[0]?.[0];
            const yt = firstUrl ? youtubeVideoSource(firstUrl) : null;
            if (!yt) continue;
            if (picks.some((item) => item.t.ti === t.ti && item.m.key === m.key)) continue;
            const p1 = m.p1 >= 0 ? t.parts[m.p1] : null;
            const p2 = m.p2 >= 0 ? t.parts[m.p2] : null;
            const nameOf = (part) => part ? (part.uids.length ? part.uids.map((u) => playerName(u)).join(' & ') : part.name) : 'TBD';
            picks.push({
              g, t, m, side: chosenSide, ytId: yt.id,
              chip: eventBracketChipLabel(g, t),
              matchup: nameOf(p1) + ' vs ' + nameOf(p2),
            });
            usedGroups.add(g.idx);
            break;
          }
          if (usedGroups.has(g.idx)) break;
        }
      }
    }
    return picks;
  }

  function homeEventCardHtml(g) {
    const docs = g.documents.map((url, idx) =>
      '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + (g.documents.length > 1 ? 'Doc ' + (idx + 1) : 'Doc') + ' ↗</a>'
    ).join('');
    const rows = g.tournaments.map((t) => {
      const isTeam = t.teamSize !== '1v1';
      const matchCount = t.matches.filter((m) => m.st === 0).length || t.matches.length;
      const matchLabel = matchCount + (matchCount === 1 ? ' match' : ' matches');
      const winRecordHtml = (p) => (p.w + p.l > 0)
        ? '<span class="home-win-rec">won ' + wlHtml(p.w, p.l, p.nc) + '</span>'
        : '';
      const runnerFor = (wi) => {
        if (t.type === 'RR') {
          const runners = t.parts.filter((p) => p.placement === 2);
          return runners.length ? { parts: runners, pi: runners[0].pi } : null;
        }
        let fi = t.finalMatchLoser;
        if (fi === wi) fi = t.finalMatchWinner;
        if (fi == null || fi < 0 || fi === wi) fi = [...t.finalists].find((pi) => pi !== wi);
        return (fi != null && fi >= 0) ? { parts: [t.parts[fi]], pi: fi } : null;
      };

      let winnerHtml = '<span class="mut small">No recorded champion</span>';
      let runnerHtml = '';
      let vidHtml = '';
      if (t.winners.length > 1) {
        winnerHtml = '<span class="eb-cup">🏆</span>' +
          t.winners.map((wi) => eventEntryHtml(t.parts[wi])).join(' <span class="mut">&amp;</span> ') +
          '<span class="badge">Co-champions</span>';
        vidHtml = t.winners.map((wi) => eventVideoButtonsForPart(t, wi)).find(Boolean) || '';
      } else if (t.winners.length === 1) {
        const wi = t.winners[0];
        const wp = t.parts[wi];
        winnerHtml = '<span class="eb-cup">🏆</span>' + eventEntryHtml(wp) + winRecordHtml(wp);
        const runner = runnerFor(wi);
        if (isTeam && runner) {
          runnerHtml = '<div class="eb-col eb-finalist"><span class="eb-cup">🥈</span>' +
            runner.parts.map((p) => eventEntryHtml(p)).join('<span class="mut">, </span>') + '</div>';
        }
        vidHtml = eventVideoButtonsForPart(t, wi) || (runner ? eventVideoButtonsForPart(t, runner.pi) : '');
      } else if (t.finalMatchWinner != null && t.finalMatchWinner >= 0) {
        const wi = t.finalMatchWinner;
        const wp = t.parts[wi];
        winnerHtml = '<span class="eb-cup eb-cup-text">1st</span>' + eventEntryHtml(wp) + winRecordHtml(wp);
        const fi = t.finalMatchLoser;
        if (isTeam && fi != null && fi >= 0) {
          runnerHtml = '<div class="eb-col eb-finalist"><span class="eb-cup">🥈</span>' + eventEntryHtml(t.parts[fi]) + '</div>';
        }
        vidHtml = eventVideoButtonsForPart(t, wi) || (fi != null && fi >= 0 ? eventVideoButtonsForPart(t, fi) : '');
      }

      if (isTeam) {
        return '<div class="home-bracket-row is-team">' +
          '<div class="home-bracket-col"><a class="chip accent" href="' + tournamentHref(t) + '">' + esc(eventBracketChipLabel(g, t)) + '</a>' +
          '<span class="home-match-count">' + esc(matchLabel) + '</span></div>' +
          '<div class="home-team-stack"><div class="eb-col eb-winner">' + winnerHtml + '</div>' + runnerHtml + '</div>' +
          '<div class="eb-meta">' + vidHtml + '</div>' +
          '</div>';
      }
      return '<div class="home-bracket-row">' +
        '<div class="eb-bracket"><a class="chip accent" href="' + tournamentHref(t) + '">' + esc(eventBracketChipLabel(g, t)) + '</a></div>' +
        '<div class="home-match-count">' + esc(matchLabel) + '</div>' +
        '<div class="eb-col eb-winner">' + winnerHtml + '</div>' +
        '<div class="eb-meta">' + vidHtml + '</div>' +
        '</div>';
    }).join('');
    return '<article class="event-card">' +
      '<div class="event-card-head">' +
      '<h3 class="event-card-title">' + esc(g.title) + '</h3>' +
      '<div class="event-card-meta"><span>' + esc(fmtSpan(g.span)) + '</span><span>·</span><span>' + VERSION_LABEL[g.tournaments[0].version] + '</span>' +
      (docs ? '<span>·</span>' + docs : '') + difficultySlot(g.tournaments) +
      '</div></div>' +
      '<div class="event-brackets">' + rows + '</div>' +
      '</article>';
  }

  function recentDifficultyHtml(data) {
    const now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth() - 6, 1);
    const lastDay = new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate();
    cutoff.setDate(Math.min(now.getDate(), lastDay));
    const dayString = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map(value => String(value).padStart(2, '0')).join('-');
    const first = dayString(cutoff), last = dayString(now);
    const recent = day => day >= first && day <= last;
    const compareElo = (a, b) => b.elo - a.elo || b.date.localeCompare(a.date);
    const groups = TBC.groupsByDate.map(g => ({
      g, date: g.span.split('..').at(-1) || g.date,
      odds: averageTitleOdds(g.tournaments.map(t => t.ti), data),
    })).filter(item => recent(item.date) && item.odds != null)
      .sort((a, b) => a.odds - b.odds || b.date.localeCompare(a.date));
    const seen = new Set();
    const videos = [];
    for (const item of availableVideoPovs()) {
      const key = matchEloKey(item.t, item.m);
      const elo = data.matches.get(key)?.elo;
      if (!recent(item.t.date) || seen.has(key) || elo == null || !youtubeVideoSource(item.videos[0]?.[0])) continue;
      seen.add(key);
      videos.push({...item, elo, date:item.t.date});
    }
    videos.sort(compareElo);

    function extremes(items, high, low, renderItem) {
      if (!items.length) return '<p class="mut small">No rated results in the past six months.</p>';
      const selected = [[items[0], high]];
      if (items.length > 1) selected.push([items.at(-1), low]);
      return '<div class="home-extremes">' + selected.map(([item, label]) =>
        '<div class="home-extreme"><h3>' + label + '</h3>' + renderItem(item) + '</div>').join('') + '</div>';
    }
    return '<section><div class="section-head"><h2>Recent tournament difficulty</h2>' +
      '<span class="mut small">Past six months</span></div>' +
      extremes(groups, 'Hardest', 'Easiest', ({g, odds}) => '<article class="card recent-tournament">' +
        '<a href="' + tournamentHref(g.tournaments[0]) + '">' + esc(g.title) + '</a>' +
        '<span class="mut small">' + esc(fmtSpan(g.span)) + '</span>' + difficultyHtml(odds) + '</article>') +
      '</section><section><div class="section-head"><h2>Recent video matchups by Elo</h2>' +
      '<span class="mut small">Past six months</span></div>' +
      extremes(videos, 'Highest Elo', 'Lowest Elo', videoCardHtml) + '</section>';
  }

  function viewHome() {
    const preservedRatedCard = $view.dataset.staticRoute === 'home'
      ? $view.querySelector('#home-ratings-card')?.innerHTML || ''
      : '';
    const recent = TBC.groupsByDate.slice(-2).reverse();
    const recentRowBudget = recent.reduce((sum, g) =>
      sum + g.tournaments.reduce((s, t) => s + (t.teamSize !== '1v1' ? 1.5 : 1), 0), 0);
    const topPlayerCount = recentRowBudget >= 7.5 ? 9 : 8;
    const featuredVideos = recentFinalsVideoCards(2);
    const totalVideos = TBC.tournaments.reduce((sum, t) =>
      sum + t.matches.reduce((ms, m) => ms + videosForSide(m, 0).length + videosForSide(m, 1).length, 0), 0);
    const yearChips = ARCHIVE_YEARS.map((year) =>
      '<a href="' + playersHref(year) + '">' + year + '</a>'
    ).join('');

    const videoStrip = '<div class="home-videos">' +
      '<div class="home-videos-head"><span class="home-videos-kicker">Recent finals videos</span>' +
      '<a href="' + SITE_ROOT + 'videos/">All ' + num(totalVideos) + ' videos →</a></div>' +
      '<div class="home-videos-grid">' +
      featuredVideos.map((v) =>
        '<button class="video-thumb-card" type="button" data-video-open ' +
        'data-video-tournament="' + esc(v.t.slug) + '" data-video-match="' + v.m.key + '" data-video-side="' + v.side + '" ' +
        'aria-label="Watch ' + esc(v.g.title + ' ' + v.chip + ' final: ' + v.matchup) + '">' +
        '<div class="video-thumb-media">' +
        '<img src="https://i.ytimg.com/vi/' + esc(v.ytId) + '/mqdefault.jpg" alt="' + esc(v.g.title + ' final') + '" loading="eager">' +
        '<span class="video-thumb-tag">' + esc(v.chip) + '</span>' +
        '<span class="video-thumb-play" aria-hidden="true">▶</span>' +
        '</div>' +
        '<div class="video-thumb-body">' +
        '<div class="video-thumb-title">' + esc(v.g.title) + '</div>' +
        '<div class="video-thumb-sub" translate="no">' + esc(v.matchup) + '</div>' +
        videoEloSlot(v.t, v.m) +
        '</div></button>'
      ).join('') +
      '</div></div>';

    let html = '<header class="page-banner home-top"><div class="home-hero">' +
      '<h1>' + SITE_NAME + '</h1>' +
      '<p class="home-lede">Brackets, results, player histories, and finals footage from Tower Battles tournaments (2018–present).</p>' +
      '<div class="home-stats">' +
      '<span><strong>' + num(TBC.groups.length) + '</strong> tournaments</span>' +
      '<span>·</span><span><strong>' + num(TBC.tournaments.length) + '</strong> brackets</span>' +
      '<span>·</span><span><strong>' + num(TBC.players.size) + '</strong> players</span>' +
      '<span>·</span><span><strong>' + num(TBC.totalMatches) + '</strong> matches</span>' +
      '</div>' +
      '<div class="year-bar"><span>By year</span>' + yearChips + '</div>' +
      '</div>' + videoStrip + '</header>';

    const latestCol = '<section>' +
      '<div class="section-head"><h2>Latest tournaments</h2>' +
      '<div class="section-links"><a href="' + SITE_ROOT + 'events/">All ' + num(TBC.groups.length) + ' tournaments →</a></div></div>' +
      '<div class="events-stack">' + recent.map(homeEventCardHtml).join('') + '</div>' +
      '</section>';

    const ratedCol = '<section>' +
      '<div class="section-head"><h2>Top players</h2><span class="mut small" id="home-ratings-date"></span></div>' +
      '<div class="card home-ratings-card" id="home-ratings-card">' + (preservedRatedCard ||
      '<p class="mut small" style="margin:0;padding:14px 18px">Loading players…</p>') + '</div></section>';

    html += '<div class="home-grid">' + latestCol + ratedCol + '</div>' +
      '<div class="home-grid section" id="home-recent-difficulty"></div>';

    render('home', '', html, (root) => {
      const container = root.querySelector('#home-ratings-card');
      const dateEl = root.querySelector('#home-ratings-date');
      const highlights = root.querySelector('#home-recent-difficulty');
      loadEventElo().then(data => {
        if (!highlights.isConnected) return;
        replaceAvatarHtml(highlights, recentDifficultyHtml(data));
        showEventElo(root);
      }).catch(() => {
        if (highlights.isConnected) highlights.textContent = 'Recent Elo highlights are temporarily unavailable.';
      });
      loadRatingHistory().then((data) => {
        if (!container || !container.isConnected) return;
        const topRated = currentLadder(data).active.slice(0, topPlayerCount);
        const latestDate = data.snapshots[data.snapshots.length - 1]?.[1] || '';
        if (dateEl && latestDate) dateEl.textContent = 'As of ' + fmtDate(latestDate);
        const rows = topRated.map((item, index) => {
          const rec = TBC.agg.get(item.uid);
          return '<tr><td class="rank">' + (index + 1) + '</td><td>' + playerWithAvatar(item.uid) + '</td>' +
            '<td class="num"><strong>' + item.current + '</strong></td>' +
            '<td class="num">' + item.peak + '</td>' +
            '<td class="num">' + (rec?.wins.length ? '🏆 ' + rec.wins.length : '–') + '</td>' +
            '<td class="num">' + (rec ? wlHtml(rec.mw, rec.ml, rec.nc) : '–') + '</td></tr>';
        }).join('');
        replaceAvatarHtml(container,
          '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="rank">#</th><th>Player</th><th class="num">Rating</th><th class="num">Peak</th><th class="num">Wins</th><th class="num">Record</th></tr></thead><tbody>' +
          (rows || '<tr><td colspan="6" class="mut">No rated players yet.</td></tr>') +
          '</tbody></table></div>' +
          '<p class="card-foot"><a href="' + playersHref('current') + '">Current Elo leaderboard →</a><a href="' +
          SITE_ROOT + 'compare/">Compare →</a></p>');
      }).catch(() => {});
    });
  }

  /* ---------- rankings ---------- */

  function rankBestHistory(data, byCurrent) {
    const rankings = data.snapshots.map(() => []);
    for (const [uid, row] of data.rows) {
      const peaks = data.peaks.get(uid), reached = data.peakDates.get(uid);
      const name = playerName(uid);
      for (let offset = 2; offset < row.length; offset++) {
        rankings[row[1] + offset - 2].push({uid, name, current:row[offset], peak:peaks[offset], reached:reached[offset]});
      }
    }
    for (const snapshot of rankings) snapshot.sort((a, b) => bestOrder(a, b, byCurrent));
    return rankings;
  }

  // Replay the K=32 team-mean Elo component of the local reconstruction. Keep
  // match effects separate from the published or jointly fitted group totals.
  function bestMatchHistory(data) {
    const groups = new Map(TBC.groups.map(g => [g.id, g]));
    const ratings = new Map();
    const mean = ids => ids.reduce((sum, id) => sum + (ratings.get(id) ?? 1500), 0) / ids.length;
    return data.snapshots.map(([id]) => {
      const steps = new Map();
      for (const t of groups.get(id).tournaments) {
        if (data.solo && t.teamSize !== '1v1') continue;
        for (const m of t.matches) {
          if (!m.noContest && (m.st !== 0 || m.w < 0 || m.l < 0)) continue;
          const a = [...new Set(t.parts[m.p1]?.uids)], b = [...new Set(t.parts[m.p2]?.uids)];
          if (!a.length || !b.length || (data.solo && (a.length !== 1 || b.length !== 1))) continue;
          const chance = 1 / (1 + 10 ** ((mean(b) - mean(a)) / 400));
          const weight = data.solo && (m.s1 === -1 || m.s2 === -1) ? 0.5 : 1;
          const change = m.noContest ? 0 : 32 * weight * (Number(m.w === m.p1) - chance);
          for (const [team, delta, opponent] of [[a, change, m.p2], [b, -change, m.p1]]) {
            for (const uid of team) {
              ratings.set(uid, (ratings.get(uid) ?? 1500) + delta);
              if (!steps.has(uid)) steps.set(uid, []);
              const matches = steps.get(uid);
              const displayDelta = delta * (data.ratingConfidence?.get(uid) ?? 1);
              matches.push({delta:displayDelta, total: (matches.at(-1)?.total ?? 0) + displayDelta,
                opponent: t.parts[opponent].name, title: t.title, match: m.ident, nc: m.noContest});
            }
          }
        }
      }
      return steps;
    });
  }

  function bestTrack(previous, result, games, index) {
    const start = previous || {current:1500, peak:1500, reached:index};
    const first = !previous && !games.length ? 1 : 0;
    const points = [{t:first, current:start.current, peak:start.peak}];
    function add(t, current) {
      const last = points.at(-1);
      // A rising line can hit the previous peak partway through a match.
      if (last.current < last.peak && current > last.peak) {
        const cross = (last.peak - last.current) / (current - last.current);
        points.push({t:last.t + cross * (t - last.t), current:last.peak, peak:last.peak});
      }
      points.push({t, current, peak:Math.max(last.peak, current)});
    }
    games.forEach((g, j) => add((j + 1) / games.length, start.current + g.total));
    if (!games.length && first === 0) add(1, result.current);
    // [1, 2] is the model adjustment at a single tournament date. Clipping
    // this vertical segment too lets a new leader enter at the cutoff.
    points.push({t:2, current:result.current, peak:result.peak});
    return {result, start, first, games, points, spans:[]};
  }

  function bestTrackPoint(track, time) {
    const pts = track.points;
    const i = pts.findIndex(p => p.t >= time);
    if (i <= 0) return pts[i < 0 ? pts.length - 1 : 0];
    const a = pts[i-1], b = pts[i], f = (time - a.t) / (b.t - a.t);
    return {t:time, current:a.current + f * (b.current - a.current), peak:a.peak + f * (b.peak - a.peak)};
  }

  function bestOrder(a, b, byCurrent) {
    return (byCurrent ? b.current - a.current : b.peak - a.peak) ||
      (byCurrent ? b.peak - a.peak : b.current - a.current) || a.reached - b.reached ||
      a.name.localeCompare(b.name) || String(a.uid).localeCompare(String(b.uid));
  }

  function bestLiveRow(track, t, index) {
    const {current, peak} = bestTrackPoint(track, t);
    const reached = peak > track.start.peak ? index : track.start.reached;
    return {...track.result, current, peak, reached, track};
  }

  // Between two vertices each contender's rating and peak are linear. Order
  // can only change at a pairwise crossing; merge adjacent qualifying spans.
  function bestQualifyingSpans(tracks, limit, byCurrent, index) {
    const metric = byCurrent ? 'current' : 'peak', other = byCurrent ? 'peak' : 'current';
    function keep(track, start, end) {
      const last = track.spans.at(-1);
      if (last && last[1] === start) last[1] = end;
      else track.spans.push([start, end]);
    }
    for (const t of tracks) {
      const values = t.points.map(p => p[metric]);
      t.min = Math.min(...values);
      t.max = Math.max(...values);
    }
    function kth(values) { return values.sort((a,b) => b-a)[limit-1] ?? -Infinity; }
    const floor = kth(tracks.filter(t => t.first === 0).map(t => t.min));
    const ceiling = kth(tracks.map(t => t.max));
    let guaranteed = 0;
    const contenders = tracks.filter(t => {
      if (t.min > ceiling && t.first === 0) { keep(t, 0, 2); guaranteed++; return false; }
      return t.max >= floor;
    });
    const slots = limit - guaranteed;
    if (slots >= contenders.length) {
      contenders.forEach(t => keep(t, t.first, 2));
      return;
    }
    const times = [...new Set(contenders.flatMap(t => t.points.map(p => p.t)))].sort((a,b) => a-b);
    for (let i = 1; i < times.length; i++) {
      const lo = times[i-1], hi = times[i];
      const active = contenders.filter(t => t.first <= lo);
      if (active.length <= slots) { active.forEach(t => keep(t, lo, hi)); continue; }
      const bounds = active.map(track => {
        const a = bestTrackPoint(track, lo), b = bestTrackPoint(track, hi);
        return {track, a, b, min:Math.min(a[metric], b[metric]), max:Math.max(a[metric], b[metric])};
      });
      const lower = bounds.map(r=>r.min).sort((a,b)=>b-a)[slots-1];
      const upper = bounds.map(r=>r.max).sort((a,b)=>b-a)[slots-1];
      let remaining = slots;
      const band = bounds.filter(r => {
        if (r.min > upper) { keep(r.track, lo, hi); remaining--; return false; }
        return r.max >= lower;
      });
      if (band.length === remaining) { band.forEach(r => keep(r.track, lo, hi)); continue; }
      const cuts = new Set([lo,hi]);
      for (let j = 0; j < band.length; j++) for (let k = j+1; k < band.length; k++) {
        const p = band[j], q = band[k];
        let left = p.a[metric] - q.a[metric], right = p.b[metric] - q.b[metric];
        if (left === 0 && right === 0) { left = p.a[other] - q.a[other]; right = p.b[other] - q.b[other]; }
        if (left * right < 0) cuts.add(lo + (hi-lo) * left / (left-right));
      }
      const ordered = [...cuts].sort((a,b)=>a-b);
      for (let k=1; k<ordered.length; k++) {
        const a=ordered[k-1], b=ordered[k], mid=(a+b)/2;
        const ranked = band.map(r => bestLiveRow(r.track, mid, index)).sort((p,q)=>bestOrder(p,q,byCurrent));
        ranked.slice(0,remaining).forEach(r => keep(r.track, a, b));
      }
    }
  }

  function bestHistorySeries(rankings, days, limit, matches, byCurrent) {
    const series = new Map(), intervals = [];
    let low = Infinity, high = -Infinity;
    function lineFor(uid) {
      if (!series.has(uid)) series.set(uid, {color:compareColor(series.size), path:'', adjustments:''});
      return series.get(uid);
    }
    function xy(day, value) {
      low = Math.min(low, value); high = Math.max(high, value);
      return day.toFixed(5) + ' ' + (-value).toFixed(4);
    }
    for (const [i, snapshot] of rankings.entries()) {
      // Official standings own the exact date, including the first known date.
      for (const r of snapshot.slice(0,limit)) {
        const point = xy(days[i], r.current);
        lineFor(r.uid).path += 'M' + point + 'L' + point;
      }
      if (i === rankings.length - 1) break;
      const previous = new Map(snapshot.map(r => [r.uid, r]));
      const tracks = rankings[i+1].map(r => bestTrack(previous.get(r.uid), r, matches[i+1].get(r.uid) || [], i+1));
      bestQualifyingSpans(tracks, limit, byCurrent, i+1);
      const visible = tracks.filter(t => t.spans.length);
      intervals.push(visible);
      for (const track of visible) {
        const line = lineFor(track.result.uid);
        for (const [a,b] of track.spans) {
          const points = [bestTrackPoint(track,a), ...track.points.filter(p => p.t>a && p.t<b), bestTrackPoint(track,b)];
          let lastKey;
          for (let j=1; j<points.length; j++) {
            const p=points[j-1], q=points[j];
            const key = p.t>=1 || (!track.games.length && p.current!==q.current) ? 'adjustments' : 'path';
            const day = t => days[i] + (days[i+1]-days[i])*Math.min(1,t);
            if (key!==lastKey) line[key] += 'M'+xy(day(p.t),p.current);
            line[key] += 'L'+xy(day(q.t),q.current);
            lastKey=key;
          }
        }
      }
    }
    function leadersAt(i, t) {
      if (t <= 0 || !intervals[i]) return rankings[i].slice(0,limit);
      return intervals[i].filter(track => track.spans.some(([a,b]) => a<=t && t<b))
        .map(track => bestLiveRow(track,t,i+1)).sort((a,b)=>bestOrder(a,b,byCurrent));
    }
    const pad = Math.max(15, (high-low)/12);
    return {series, leadersAt, low:Math.floor((low-pad)/10)*10, high:Math.ceil((high+pad)/10)*10};
  }

  // Leave the end of each interval for the model adjustment at the next snapshot.
  // This turns the static chart's vertical adjustment into a continuous move.
  const PLAYBACK_MATCH_PORTION = 0.88;

  function playbackPhase(fraction) {
    return fraction <= PLAYBACK_MATCH_PORTION
      ? fraction / PLAYBACK_MATCH_PORTION
      : 1 + (fraction - PLAYBACK_MATCH_PORTION) / (1 - PLAYBACK_MATCH_PORTION);
  }

  function playbackFraction(phase) {
    return phase <= 1
      ? phase * PLAYBACK_MATCH_PORTION
      : PLAYBACK_MATCH_PORTION + (phase - 1) * (1 - PLAYBACK_MATCH_PORTION);
  }

  function playbackTrace(uid, data, days, matches) {
    // Rank controls which players appear. Build each visible player's trail
    // from their rating history, including dates outside the cutoff.
    const row = data.rows.get(uid), peaks = data.peaks.get(uid);
    const points = [];
    let previous = null;
    for (let offset = 2; offset < row.length; offset++) {
      const index = row[1] + offset - 2;
      const day = days[index], games = matches[index].get(uid) || [];
      const result = {current:row[offset], peak:peaks[offset]};
      if (previous || (index > 0 && games.length)) {
        const start = days[index - 1];
        const track = bestTrack(previous, result, games, index);
        for (const point of track.points) {
          const time = point.t === 2 ? day : start + (day - start) * playbackFraction(point.t);
          if (points.at(-1)?.day === time) points.pop();
          points.push({day:time, rating:point.current});
        }
      } else {
        points.push({day, rating:result.current});
      }
      previous = result;
    }
    return points;
  }

  function playbackWindow(points, from, to) {
    function at(day, a, b) {
      return {day, rating:a.rating + (day - a.day) / (b.day - a.day) * (b.rating - a.rating)};
    }
    const first = points.findIndex(point => point.day >= from);
    if (first < 0 || (!first && points[0].day > to)) return [];
    const visible = [];
    if (first > 0 && points[first].day > from) visible.push(at(from, points[first - 1], points[first]));
    for (let i = first; i < points.length; i++) {
      const point = points[i];
      if (point.day > to) {
        visible.push(at(to, points[i - 1], point));
        break;
      }
      visible.push(point);
      if (point.day === to) break;
    }
    return visible;
  }

  function playbackLabels(rows, toY, upper, lower, gap) {
    const labels = rows.map(row => ({row, y:toY(row.current)}))
      .sort((a, b) => a.y - b.y);
    let edge = upper;
    for (const label of labels) {
      label.y = Math.max(edge, label.y);
      edge = label.y + gap;
    }
    edge = lower;
    for (let i = labels.length - 1; i >= 0; i--) {
      labels[i].y = Math.min(edge, labels[i].y);
      edge = labels[i].y - gap;
    }
    return labels;
  }

  function mountEloPlayback(panel, button, options) {
    const {days: snapshotDays, firstDay = 0, start, dayMs, data, matches, onInspect} = options;
    // A small offset keeps separate snapshots on the same day ordered.
    const days = [];
    for (const day of snapshotDays) days.push(Math.max(day, (days.at(-1) ?? -1) + 0.001));
    const lastDay = days.at(-1);
    // Give short gaps room for their matches and spend less time on long gaps.
    const timeline = [0];
    for (let i = 1; i < days.length; i++) {
      timeline.push(timeline[i - 1] + 5 + Math.sqrt(days[i] - days[i - 1]));
    }
    const fullDuration = timeline.at(-1);
    // Opening a zoomed chart can start later, then the replay runs to the
    // final tournament. Panning or zooming the main chart does not move it.
    const rangeStart = interpolateAt(firstDay, days, timeline);
    const length = fullDuration - rangeStart;
    const duration = Math.max(9000, 65000 * Math.sqrt(length / fullDuration));
    const canvas = panel.querySelector('canvas'), stage = canvas.parentElement;
    const pen = canvas.getContext('2d');
    const labels = panel.querySelector('.elo-playback-labels');
    const clock = panel.querySelector('time'), message = panel.querySelector('.elo-playback-message');
    const play = panel.querySelector('[data-play]');
    const seek = panel.querySelector('[data-seek]');
    const speed = panel.querySelector('[data-speed]');
    const dateFormat = new Intl.DateTimeFormat('en-US', {
      month:'short', day:'numeric', year:'numeric', timeZone:'UTC',
    });
    const tickFormat = new Intl.DateTimeFormat('en-US', {month:'short', year:'2-digit', timeZone:'UTC'});
    const detailFormat = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', timeZone:'UTC'});
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const chips = new Map(), traces = new Map();
    let history, camera, frame = 0, lastFrame = 0;
    let elapsed = rangeStart, cursor = 0, playing = false;
    let width = 0, height = 0, colors;

    function startOfInterval(values, value) {
      let low = 0, high = values.length - 1;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (values[mid] <= value) low = mid;
        else high = mid - 1;
      }
      return low;
    }

    function interpolateAt(value, domain, points) {
      const index = startOfInterval(domain, value);
      if (index === domain.length - 1) return points[index];
      const fraction = (value - domain[index]) / (domain[index + 1] - domain[index]);
      return points[index] + (points[index + 1] - points[index]) * fraction;
    }

    function positionAt(day) {
      const index = startOfInterval(days, day);
      const gap = days[index + 1] - days[index];
      return {index, phase: gap > 0 ? playbackPhase((day - days[index]) / gap) : 0};
    }

    function updateSize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = stage.clientWidth;
      height = stage.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      if (!pen) return;
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      const style = getComputedStyle(panel);
      colors = {grid:style.getPropertyValue('--hairline').trim(),
        text:style.getPropertyValue('--ink-2').trim(), marker:style.getPropertyValue('--muted').trim()};
      draw(0);
    }

    function draw(delta) {
      if (panel.hidden || !history || !pen || !width || !height) return;
      cursor = interpolateAt(elapsed, timeline, days);
      const {index, phase} = positionAt(cursor);
      const leaders = history.leadersAt(index, phase);
      const narrow = width < 560, left = narrow ? 38 : 50, right = width - Math.min(narrow ? 153 : 244, width * 0.41);
      const top = 24, bottom = height - 34, gap = narrow ? 25 : 29;
      const capacity = Math.floor((bottom - top - 20) / gap) + 1;
      const named = leaders.slice(0, capacity);
      const visibleLeaders = leaders.slice(0, capacity * 3);
      const recent = days[Math.max(0, index - 8)];
      const upcoming = days[Math.min(days.length - 1, index + 3)];
      const lowerSpan = Math.min(Math.max(7, lastDay), narrow ? 75 : 120);
      const upperSpan = Math.min(Math.max(7, lastDay), narrow ? 500 : 700);
      const targetSpan = Math.min(upperSpan, Math.max(lowerSpan, (upcoming - recent) * 0.85));
      const ease = camera && delta ? 1 - Math.exp(-delta / 260) : 1;
      const span = camera ? camera.span + (targetSpan - camera.span) * ease : targetSpan;
      const leftDay = cursor - span;
      // Keep the scale focused on the current leaders. The plot clips older
      // parts of their trails that extend beyond the visible rating range.
      const ratings = named.map(row => row.current);
      const minimum = ratings.length ? Math.min(...ratings) : history.low;
      const maximum = ratings.length ? Math.max(...ratings) : history.high;
      const midpoint = (minimum + maximum) / 2;
      const radius = ratings.length ? Math.max(40, (maximum - minimum) * 0.65 + 10) : (maximum - minimum) / 2;
      const next = {low:midpoint - radius, high:midpoint + radius, span};
      if (!camera || !delta) camera = next;
      else {
        camera.low = Math.min(camera.low + (next.low - camera.low) * ease, minimum - 8);
        camera.high = Math.max(camera.high + (next.high - camera.high) * ease, maximum + 8);
        camera.span = span;
      }
      const x = day => right + (day - cursor) / camera.span * (right - left);
      const y = value => bottom - (value - camera.low) / (camera.high - camera.low) * (bottom - top);
      const date = dateFormat.format(start + cursor * dayMs);
      if (clock.textContent !== date) {
        clock.textContent = date;
        clock.dateTime = new Date(start + cursor * dayMs).toISOString().slice(0, 10);
        seek.setAttribute('aria-valuetext', date);
      }
      seek.value = Math.round(10000 * (elapsed - rangeStart) / length);
      message.textContent = leaders.length > capacity ? 'Names shown for the first ' + capacity + ' of ' +
        num(leaders.length) + ' players. Open standings to see the full list.' :
        'Elo moves between tournament snapshots are interpolated for playback.';

      pen.clearRect(0, 0, width, height);
      pen.font = (narrow ? '10' : '11') + 'px system-ui, sans-serif';
      pen.textBaseline = 'middle';
      pen.textAlign = 'right';
      pen.lineWidth = 1;
      pen.fillStyle = colors.text;
      pen.strokeStyle = colors.grid;
      const roughStep = (camera.high - camera.low) / 5;
      const magnitude = 10 ** Math.floor(Math.log10(roughStep));
      const tickStep = ([1, 2, 2.5, 5, 10].find(step => step * magnitude >= roughStep)) * magnitude;
      for (let value = Math.ceil(camera.low / tickStep) * tickStep; value <= camera.high; value += tickStep) {
        const py = y(value);
        pen.beginPath();
        pen.moveTo(left, py);
        pen.lineTo(right, py);
        pen.stroke();
        pen.fillText(Math.round(value), left - 7, py);
      }
      const ticks = narrow ? 2 : 4;
      for (let i = 0; i <= ticks; i++) {
        const day = leftDay + camera.span * i / ticks;
        if (day < 0) continue;
        const px = x(day);
        pen.beginPath();
        pen.moveTo(px, top);
        pen.lineTo(px, bottom);
        pen.stroke();
        pen.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center';
        pen.fillText((camera.span < 80 ? detailFormat : tickFormat).format(start + day * dayMs), px, bottom + 18);
      }
      pen.strokeStyle = colors.marker;
      pen.beginPath();
      pen.moveTo(right, top - 6);
      pen.lineTo(right, bottom);
      pen.stroke();

      pen.save();
      pen.beginPath();
      pen.rect(left, top, right - left + 1, bottom - top);
      pen.clip();
      pen.lineCap = 'round';
      pen.lineJoin = 'round';
      for (let rank = visibleLeaders.length - 1; rank >= 0; rank--) {
        const row = visibleLeaders[rank];
        if (!traces.has(row.uid)) traces.set(row.uid, playbackTrace(row.uid, data, days, matches));
        const points = playbackWindow(traces.get(row.uid), leftDay, cursor);
        if (points.length < 2) continue;
        pen.strokeStyle = history.series.get(row.uid).color;
        pen.globalAlpha = rank < capacity ? 0.95 : 0.22;
        pen.lineWidth = rank < capacity ? 2 : 1;
        pen.beginPath();
        pen.moveTo(x(points[0].day), y(points[0].rating));
        for (let i = 1; i < points.length; i++) pen.lineTo(x(points[i].day), y(points[i].rating));
        pen.stroke();
      }
      pen.restore();

      const active = new Set(named.map(row => row.uid));
      for (const [uid, chip] of chips) {
        if (!active.has(uid)) {
          chip.element.remove();
          chips.delete(uid);
        }
      }
      for (const {row, y:labelY} of playbackLabels(named, y, top + 9, bottom - 11, gap)) {
        const color = history.series.get(row.uid).color, pin = y(row.current);
        pen.strokeStyle = color;
        pen.fillStyle = color;
        pen.lineWidth = 1.3;
        pen.beginPath();
        pen.moveTo(right, pin);
        pen.lineTo(right + 9, labelY);
        pen.stroke();
        pen.beginPath();
        pen.arc(right, pin, 2.6, 0, 2 * Math.PI);
        pen.fill();
        if (!chips.has(row.uid)) {
          const element = document.createElement('div');
          element.className = 'elo-playback-player';
          element.innerHTML = playerWithAvatar(row.uid, data.solo ? '?format=1v1' : '?format=all') + '<strong></strong>';
          labels.appendChild(element);
          wireAvatars(element);
          chips.set(row.uid, {element, rating:element.querySelector('strong')});
        }
        const chip = chips.get(row.uid);
        chip.element.style.setProperty('--playback-color', color);
        chip.element.style.left = (right + 10) + 'px';
        chip.element.style.top = labelY + 'px';
        const rating = String(Math.round(row.current));
        if (chip.rating.textContent !== rating) chip.rating.textContent = rating;
      }
    }

    function setPlaying(value) {
      playing = value;
      cancelAnimationFrame(frame);
      lastFrame = 0;
      play.textContent = value ? 'Pause' : elapsed >= fullDuration ? 'Replay' : 'Play';
      if (value) frame = requestAnimationFrame(tick);
    }

    function tick(now) {
      const delta = lastFrame ? Math.min(now - lastFrame, 80) : 0;
      lastFrame = now;
      elapsed = Math.min(fullDuration, elapsed + delta * length * Number(speed.value) / duration);
      draw(delta);
      if (elapsed >= fullDuration) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    }

    function seekTo(time) {
      elapsed = Math.min(fullDuration, Math.max(rangeStart, time));
      setPlaying(false);
      draw(0);
    }

    const jump = day => seekTo(interpolateAt(day, days, timeline));
    play.onclick = () => {
      if (!playing && elapsed >= fullDuration) seekTo(rangeStart);
      setPlaying(!playing);
    };
    panel.querySelector('[data-restart]').onclick = () => {
      seekTo(rangeStart);
      if (!motion.matches) setPlaying(true);
    };
    panel.querySelector('[data-inspect]').onclick = () => {
      setPlaying(false);
      const {index, phase} = positionAt(cursor);
      if (phase > 1) onInspect(index + 1, 0);
      else onInspect(index, phase);
    };
    seek.oninput = () => seekTo(rangeStart + Number(seek.value) / 10000 * length);

    const resize = new ResizeObserver(updateSize);
    resize.observe(stage);
    const theme = new MutationObserver(updateSize);
    theme.observe(document.documentElement, {attributes:true, attributeFilter:['data-theme']});
    return {
      data(value) {
        history = value;
        draw(0);
      },
      show(day, autoplay) {
        panel.hidden = false;
        button.textContent = 'Hide playback';
        button.setAttribute('aria-expanded', 'true');
        jump(day);
        updateSize();
        if (autoplay && !motion.matches && elapsed < fullDuration) setPlaying(true);
      },
      dispose() {
        setPlaying(false);
        resize.disconnect();
        theme.disconnect();
        panel.hidden = true;
        button.textContent = 'Play history';
        button.setAttribute('aria-expanded', 'false');
        labels.replaceChildren();
      },
      jump,
    };
  }

  function viewBestPlayers() {
    const params = new URLSearchParams(location.search);
    const solo = params.get('format') === '1v1';
    if (params.has('metric')) {
      const url = new URL(location.href);
      url.searchParams.delete('metric');
      history.replaceState(history.state, '', url);
    }
    const html = playersSectionHtml('best', solo) +
      '<div class="card"><div class="filters">' +
      '<label>Ratings <select id="best-format"><option value="all">Overall</option>' +
      '<option value="1v1"' + (solo ? ' selected' : '') + '>1v1 only</option></select></label>' +
      '<label>Top <input id="best-limit" type="number" min="1" step="1" value="5" aria-label="Number of leaders"></label></div>' +
      '<div class="rating-chart-head"><h2>Rating history</h2>' +
      '<div class="best-date-controls"><button class="btn" id="best-in" aria-label="Zoom in">+</button>' +
      '<button class="btn" id="best-out" aria-label="Zoom out">−</button>' +
      '<button class="btn" id="best-reset">Full history</button></div></div>' +
      '<div class="rating-chart-card" id="best-chart"><svg id="best-plot" class="rating-chart" tabindex="0" role="group" ' +
      'viewBox="0 0 900 285" aria-label="Historic leaders by tournament date" aria-describedby="best-help">' +
      '<g id="best-grid"></g><svg id="best-lines" x="52" y="12" width="823" height="234" preserveAspectRatio="none"></svg>' +
      '<line id="best-marker" class="best-date-marker" y1="12" y2="246"/></svg>' +
      '<div class="rating-tooltip" id="best-tip" hidden></div>' +
      '<p class="rating-chart-note" id="best-help">' +
      'Lines appear when players enter the selected top group. Each player’s matches are spaced evenly between tournament dates. Solid lines show estimated match Elo. ' +
      'Dashed lines show the adjustment to the recorded tournament rating. ' +
      'Hover over a match to see its Elo change. Scroll over a line to zoom in time and Elo. Drag to pan in either direction, or click to inspect the standings. ' +
      'Use the arrow keys to move between tournaments.</p></div>' +
      '<button type="button" class="btn elo-playback-toggle" id="best-playback-button" aria-expanded="false" ' +
      'aria-controls="best-playback-panel" disabled>Play history</button>' +
      '<section id="best-playback-panel" class="elo-playback" aria-labelledby="best-playback-title" hidden>' +
      '<header class="elo-playback-head"><h2 id="best-playback-title">Elo history playback</h2><time></time></header>' +
      '<div class="elo-playback-stage"><canvas aria-hidden="true"></canvas><div class="elo-playback-labels"></div></div>' +
      '<div class="elo-playback-controls"><button type="button" class="btn elo-playback-play" data-play>Play</button>' +
      '<button type="button" class="btn" data-restart>Restart</button>' +
      '<label>Speed <select data-speed><option value="0.25">¼×</option><option value="0.5">½×</option>' +
      '<option value="1" selected>1×</option>' +
      '<option value="2">2×</option><option value="4">4×</option></select></label>' +
      '<button type="button" class="btn" data-inspect>Open standings</button></div>' +
      '<label class="elo-playback-seek">Timeline <input type="range" min="0" max="10000" value="0" step="1" data-seek></label>' +
      '<p class="elo-playback-message rating-chart-note"></p></section>' +
      '<div class="best-date-controls"><button class="btn" id="best-prev" disabled>Previous</button>' +
      '<output id="best-date" aria-live="polite">Loading ratings…</output>' +
      '<button class="btn" id="best-next" disabled>Next</button></div><div id="best-list" class="tbl-wrap"></div></div>';
    render('players', 'Elo History', html, root => {
      const chart = root.querySelector('#best-chart').parentElement;
      const get = id => chart.querySelector('#best-' + id);
      const format = get('format'), input = get('limit');
      format.onchange = () => {
        const url = new URL(location.href);
        url.searchParams.set('format', format.value);
        navigate(url.href);
      };
      loadRatingHistory(solo).then(data => {
        if (!chart.isConnected) return;
        if (!data.rows.size || !data.snapshots.length) {
          get('date').textContent = 'No rating history available.';
          return;
        }
        const rankings = rankBestHistory(data, true);
        const matches = bestMatchHistory(data);
        const groups = new Map(TBC.groups.map(g => [g.id, g.title]));
        const start = Date.parse(data.snapshots[0][1] + 'T00:00:00Z'), dayMs = 86400000;
        const days = data.snapshots.map(s => (Date.parse(s[1] + 'T00:00:00Z') - start) / dayMs);
        const extent = Math.max(1, days.at(-1)), minSpan = Math.min(7, extent);
        const plot = get('plot'), lines = get('lines'), tip = get('tip');
        const left = 52, width = 823, top = 12, height = 234;
        let from = 0, span = extent, drag = null, historyLines, playback;
        let ratingHigh, ratingSpan;
        let index = Math.max(0, data.snapshots.findLastIndex(s => s[1] <= (params.get('date') || '9999')));
        const savedPart = Number(params.get('at'));
        let progress = data.snapshots[index][1] === params.get('date') && index + 1 < days.length &&
          savedPart > 0 && savedPart < 1 ? savedPart : 0;
        const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
        const maxLimit = Math.max(...rankings.map(rows => rows.length));
        const cleanLimit = n => clamp(Number.isFinite(n) ? Math.round(n) : 5, 1, maxLimit);
        let limit = cleanLimit(Number(params.get('top') || 5));
        input.max = maxLimit;
        input.value = limit;
        const fraction = day => (day - from) / span;
        function position(event) {
          const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(plot.getScreenCTM().inverse());
          return {x: clamp((point.x - left) / width, 0, 1), y: (point.y - top) / height};
        }
        function indexAt(x) {
          const day = from + x * span;
          return Math.max(0, days.findLastIndex(t => t <= day + 1e-7));
        }
        function progressAt(x, i) {
          const gap = days[i+1] - days[i];
          return gap > 0 ? clamp((from + x * span - days[i]) / gap, 0, 1) : 0;
        }
        function setParam(key, value) {
          const url = new URL(location.href);
          if (value == null) url.searchParams.delete(key);
          else url.searchParams.set(key, value);
          history.replaceState(history.state, '', url);
        }
        function drawMarker() {
          const x = fraction(days[index] + progress * ((days[index+1] ?? days[index])-days[index]));
          const marker = get('marker');
          marker.style.display = x < 0 || x > 1 ? 'none' : '';
          marker.setAttribute('x1', left + x * width);
          marker.setAttribute('x2', left + x * width);
        }
        function drawStandings() {
          const [id, day] = data.snapshots[index];
          const incoming = data.snapshots[index+1];
          get('date').textContent = progress ? 'Estimated standings during ' + (groups.get(incoming[0]) || incoming[0]) :
            fmtDate(day) + ' · ' + (groups.get(id) || id);
          get('prev').disabled = index === 0 && !progress;
          get('next').disabled = index === days.length - 1;
          const table = '<table class="tbl"><caption>Top ' + limit + ' by rating on this date' +
            '</caption><thead><tr><th>#</th><th>Player</th>' +
            '<th class="num">Rating at date</th></tr></thead><tbody>' +
            historyLines.leadersAt(index,progress).map((r,i) => '<tr><td class="rank">' + (i+1) +
              '</td><td><span class="compare-name-cell"><span class="compare-color" style="background:' +
              historyLines.series.get(r.uid).color + '"></span>' + playerWithAvatar(r.uid, solo ? '?format=1v1' : '?format=all') +
              '</span></td><td class="num">' + Math.round(r.current) + '</td></tr>').join('') + '</tbody></table>';
          replaceAvatarHtml(get('list'), table);
          drawMarker();
        }
        function setView(first, size, upperRating = ratingHigh) {
          span = clamp(size, minSpan, extent);
          from = clamp(first, 0, extent - span);
          tip.hidden = true;
          const {low, high} = historyLines;
          ratingSpan = (high - low) * (span / extent);
          ratingHigh = clamp(upperRating ?? high, low + ratingSpan, high);
          lines.setAttribute('viewBox', [from, -ratingHigh, span, ratingSpan].join(' '));
          plot.classList.toggle('zoomed', span < extent);
          let grid = '';
          for (let i = 0; i <= 4; i++) {
            const y = top + i * height / 4;
            grid += '<line class="rating-grid-line" x1="52" x2="875" y1="' + y + '" y2="' + y + '"/>' +
              '<text class="rating-axis-label" text-anchor="end" x="44" y="' + (y+4) + '">' +
              (ratingHigh - ratingSpan*i/4).toFixed(ratingSpan < 8 ? 1 : 0) + '</text>';
          }
          const ticks = plot.clientWidth < 550 ? 3 : 6;
          const dateFormat = new Intl.DateTimeFormat('en-US', {timeZone:'UTC', month:'short',
            ...(span > 400 ? {year:'numeric'} : {day:'numeric', year:'2-digit'})});
          for (let i = 0; i <= ticks; i++) {
            const x = left + width*i/ticks, day = from + span*i/ticks;
            grid += '<line class="rating-grid-line vertical" x1="' + x + '" x2="' + x + '" y1="12" y2="246"/>' +
              '<text class="rating-axis-label" text-anchor="' + (i === ticks ? 'end' : i ? 'middle' : 'start') +
              '" x="' + x + '" y="269">' + dateFormat.format(start + day * dayMs) + '</text>';
          }
          get('grid').innerHTML = grid;
          get('in').disabled = span <= minSpan;
          get('out').disabled = get('reset').disabled = span >= extent;
          drawMarker();
        }
        function zoom(factor, anchor = {x:0.5, y:0.5}) {
          const size = clamp(span * factor, minSpan, extent);
          const newRatingSpan = (historyLines.high - historyLines.low) * (size / extent);
          setView(from + (span - size) * anchor.x, size,
            ratingHigh - (ratingSpan - newRatingSpan) * clamp(anchor.y, 0, 1));
        }
        function select(i, reveal = false, part = 0) {
          index = clamp(i, 0, days.length - 1);
          progress = part;
          if (reveal && (days[index] < from || days[index] > from + span)) setView(days[index] - span/2, span);
          const url = new URL(location.href);
          url.searchParams.set('date', data.snapshots[index][1]);
          if (part) url.searchParams.set('at', part);
          else url.searchParams.delete('at');
          history.replaceState(history.state, '', url);
          drawStandings();
          playback?.jump(days[index] + ((days[index + 1] ?? days[index]) - days[index]) * playbackFraction(progress));
        }
        function updateLines() {
          historyLines = bestHistorySeries(rankings, days, limit, matches, true);
          lines.innerHTML = [...historyLines.series].map(([uid, line]) =>
            '<path class="rating-line" data-player="' + esc(String(uid)) + '" style="stroke:' + line.color +
            '" d="' + line.path + '"/>' + (line.adjustments ? '<path class="rating-line" aria-hidden="true" ' +
            'stroke-dasharray="3 3" style="stroke:' + line.color + '" d="' + line.adjustments + '"/>' : '')).join('');
          setView(from, span);
          drawStandings();
          playback?.data(historyLines);
        }
        const playbackButton = get('playback-button'), playbackPanel = get('playback-panel');
        function openPlayback(day, autoplay) {
          playback = mountEloPlayback(playbackPanel, playbackButton, {
            days, firstDay:from, start, dayMs, data, matches,
            onInspect: (i, t) => {
              select(i, true, Math.min(t, 0.999999));
              get('date').scrollIntoView({block:'nearest'});
            },
          });
          closeEloPlayback = () => {
            playback.dispose();
            playback = null;
          };
          playback.data(historyLines);
          playback.show(day, autoplay);
        }
        playbackButton.disabled = days.length < 2;
        playbackButton.onclick = () => {
          if (playback) {
            closeEloPlayback();
            closeEloPlayback = null;
            setParam('playback', null);
          } else {
            setParam('playback', '1');
            openPlayback(from, true);
            playbackPanel.scrollIntoView({block:'start'});
          }
        };
        input.oninput = () => {
          if (!input.validity.valid || !input.value || limit === input.valueAsNumber) return;
          limit = input.valueAsNumber;
          setParam('top', limit);
          updateLines();
        };
        input.onchange = () => {
          input.value = cleanLimit(input.valueAsNumber);
          input.oninput();
        };
        get('prev').onclick = () => select(progress ? index : index - 1, true);
        get('next').onclick = () => select(index + 1, true);
        get('in').onclick = () => zoom(0.5);
        get('out').onclick = () => zoom(2);
        get('reset').onclick = () => setView(0, extent);
        plot.onkeydown = event => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            select(index + (event.key === 'ArrowRight' ? 1 : progress ? 0 : -1), true);
          }
        };
        plot.addEventListener('wheel', event => {
          event.preventDefault();
          zoom(Math.exp(clamp(event.deltaY * (event.deltaMode ? 16 : 1) * 0.002, -1, 1)), position(event));
        }, {passive:false});
        plot.onpointerdown = event => {
          if (event.button !== 0 || !event.isPrimary) return;
          drag = {id:event.pointerId, startX:event.clientX, startY:event.clientY, from, ratingHigh, moved:false};
          plot.setPointerCapture(event.pointerId);
          tip.hidden = true;
        };
        plot.onpointermove = event => {
          const pos = position(event);
          if (drag) {
            if (drag.id !== event.pointerId) return;
            const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
            if (Math.hypot(dx, dy) > 3) drag.moved = true;
            if (drag.moved) {
              const scale = plot.getScreenCTM();
              setView(drag.from - dx * span / (width * scale.a), span,
                drag.ratingHigh + dy * ratingSpan / (height * scale.d));
            }
            return;
          }
          const i = indexAt(pos.x);
          const part = progressAt(pos.x, i);
          const leaders = historyLines.leadersAt(i, part);
          if (!leaders.length || pos.y < 0 || pos.y > 1) { tip.hidden = true; return; }
          const rating = ratingHigh - pos.y * ratingSpan;
          let closest = Infinity, nearest, point, rank, adjustment;
          for (const [order, r] of leaders.entries()) {
            const games = r.track?.games;
            const value = r.current;
            if (value > ratingHigh || value < ratingHigh - ratingSpan) continue;
            const distance = Math.abs(value - rating);
            if (distance < closest) {
              closest = distance; nearest = r; rank = order + 1;
              point = games?.[Math.round(part * games.length) - 1];
              adjustment = r.track && !games.length && r.track.result.current !== r.track.start.current;
            }
          }
          if (!nearest) { tip.hidden = true; return; }
          tip.innerHTML = '<strong>#' + rank + ' ' + esc(nearest.name) + '</strong><span>' +
            (point ? Math.round(nearest.track.start.current + point.total) + ' estimated Elo · ' +
              (point.nc ? 'No contest · 0' : (point.delta > 0 ? 'Win · +' : 'Loss · ') + point.delta.toFixed(1)) +
              ' Elo</span><small>' + esc(point.title) + ' · Match ' + esc(point.match) + ' vs ' + esc(point.opponent) + '</small>' :
              adjustment ? Math.round(nearest.current) + ' estimated Elo · Tournament adjustment ' +
                (nearest.track.result.current > nearest.track.start.current ? '+' : '') + (nearest.track.result.current - nearest.track.start.current) +
                '</span><small>' + esc(fmtDate(data.snapshots[i + 1][1])) + '</small>' :
                Math.round(nearest.current) + (nearest.track ? ' estimated Elo' : ' Elo · ' + esc(fmtDate(data.snapshots[i][1]))) + '</span>');
          tip.hidden = false;
          const half = tip.offsetWidth / 2;
          tip.style.left = clamp(event.clientX, half + 4, innerWidth - half - 4) + 'px';
          tip.style.top = Math.max(tip.offsetHeight + 4, event.clientY - 10) + 'px';
        };
        plot.onpointerup = event => {
          if (drag?.id !== event.pointerId) return;
          const click = !drag.moved;
          drag = null;
          if (click) {
            const x = position(event).x, i = indexAt(x);
            select(i, false, progressAt(x,i));
          }
        };
        plot.onlostpointercapture = plot.onpointercancel = () => { drag = null; };
        plot.onpointerleave = () => { tip.hidden = true; };
        updateLines();
        if (!playbackButton.disabled && params.get('playback') === '1') {
          openPlayback(params.has('date') ? days[index] : from, false);
        }
      }).catch(() => { if (get('date')) get('date').textContent = 'Could not load rating history.'; });
    });
  }

  function playerYearResults(year, solo) {
    const groups = TBC.groupsByDate.filter(g => g.year === year).map(group => ({
      ...group,
      tournaments: group.tournaments.filter(t => t.year === year && (!solo || t.teamSize === '1v1')),
    })).filter(group => group.tournaments.length);
    if (!groups.length) return '';
    return '<section class="section"><div class="section-head"><h2>' + year +
      (solo ? ' 1v1' : '') + ' tournaments (' + num(groups.length) + ')</h2>' +
      '<span class="mut small">Newest first</span></div><div class="events-stack">' +
      groups.slice().reverse().map(eventCardHtml).join('') + '</div></section>';
  }

  const YEAR_RANKING_BATCH = 25;

  function viewPlayerOverview(year, solo) {
    const period = year ? String(year) : '';
    const teamSize = solo ? '1v1' : 'all';
    const profileQuery = solo ? '?format=1v1' : '';
    const title = (year ? period : 'All-time') + (solo ? ' 1v1' : '') + ' Rankings' + (year ? ' & Results' : '');
    const records = TBC.aggregatesFor('all', teamSize, null, year);
    const brackets = TBC.tournaments.filter(t => (!year || t.year === year) && (!solo || t.teamSize === '1v1'));
    const groupCount = new Set(brackets.map(t => t.groupIdx)).size;
    const matchCount = brackets.reduce((count, t) => count + t.matches.length, 0);
    const focusSelection = playerBrowseFocus(false);
    let winners = [];
    let html = playersSectionHtml(period, solo) + '<div class="filters player-search">' +
      playerBrowseControls(period, solo, false) + '</div><h2>' + esc(title) + '</h2>';

    if (!records.size) {
      html += '<p class="lede">No ' + (solo ? '1v1 ' : '') + 'tournaments recorded' +
        (year ? ' in ' + year : '') + '.</p>';
    } else {
      const soloRecords = TBC.aggregatesFor('all', '1v1', null, year);
      winners = [...records.values()].sort((a, b) => TBC.comparePlayersDefault(a, b, soloRecords));
      html += '<div class="home-stats year-stats">' +
        '<span><strong>' + num(groupCount) + '</strong> tournaments</span>' +
        '<span>·</span><span><strong>' + num(brackets.length) + '</strong> brackets</span>' +
        '<span>·</span><span><strong>' + num(records.size) + '</strong> active players</span>' +
        '<span>·</span><span><strong>' + num(matchCount) + '</strong> matches</span></div>' +
        '<div class="grid-2"><section class="card" id="year-wins-card">' +
        '<div class="card-head"><h2>Most ' + (year ? year + ' ' : '') + 'tournament wins</h2>' +
        '<span class="mut small" id="year-wins-count" role="status"></span></div>' +
        '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="rank">#</th><th>Player</th>' +
        '<th class="num">Wins</th><th class="num">Match record</th><th class="num">Entries</th></tr></thead>' +
        '<tbody></tbody></table></div></section>' +
        '<section class="card" id="year-ratings-card"><div class="card-head"><h2>Estimated Elo' +
        (year ? ' (' + year + ')' : '') + '</h2><span class="mut small" id="year-rating-date" role="status">' +
        'Loading ratings…</span></div><div id="year-rating-table"></div></section></div>' +
        '<div class="player-list-actions"><button type="button" class="btn" id="year-rankings-more" ' +
        'aria-controls="year-wins-card year-rating-table" hidden>Generate more</button></div>' +
        (year ? playerYearResults(year, solo) : '');
    }

    render('players', title, html, root => {
      if (focusSelection) root.querySelector(focusSelection)?.focus({preventScroll: true});
      wireEventElo(root);
      const container = root.querySelector('#year-rating-table');
      const date = root.querySelector('#year-rating-date');
      if (!container) return;
      const winsBody = root.querySelector('#year-wins-card tbody');
      const winsCount = root.querySelector('#year-wins-count');
      const more = root.querySelector('#year-rankings-more');
      let shown = YEAR_RANKING_BATCH;
      let ratings = [];

      function updateMore() {
        more.hidden = shown >= Math.max(winners.length, ratings.length);
      }

      function drawWins() {
        const count = Math.min(shown, winners.length);
        winsCount.textContent = 'Showing ' + num(count) + ' of ' + num(winners.length) + ' active players';
        replaceAvatarHtml(winsBody, winners.slice(0, count).map((a, index) =>
          '<tr><td class="rank">' + (index + 1) + '</td><td>' + playerWithAvatar(a.uid, profileQuery) + '</td>' +
          '<td class="num"><strong>' + (a.wins.length ? '🏆 ' + a.wins.length : '–') + '</strong></td>' +
          '<td class="num">' + wlHtml(a.mw, a.ml, a.nc) + '</td><td class="num">' + num(a.entries.length) + '</td></tr>'
        ).join(''));
      }

      function drawRatings() {
        if (!ratings.length) return;
        replaceAvatarHtml(container, '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="rank">#</th>' +
          '<th>Player</th><th class="num">Elo</th><th class="num">Wins</th><th class="num">Match record</th></tr></thead><tbody>' +
          ratings.slice(0, shown).map(({uid, rating, live}, rank) => {
            const rec = records.get(uid);
            return '<tr><td class="rank">' + (live?.rank.place ?? rank + 1) + '</td><td>' +
              playerWithAvatar(uid, profileQuery) + '</td><td class="num"><strong>' + num(rating) + '</strong>' +
              inactiveEloHtml(live) + '</td>' +
              '<td class="num">' + (rec?.wins.length ? '🏆 ' + rec.wins.length : '–') + '</td>' +
              '<td class="num">' + (rec ? wlHtml(rec.mw, rec.ml, rec.nc) : '<span class="mut">Inactive</span>') + '</td></tr>';
          }).join('') + '</tbody></table></div>');
      }

      more.addEventListener('click', () => {
        const previous = shown;
        shown += YEAR_RANKING_BATCH;
        drawWins();
        drawRatings();
        updateMore();
        const firstNewRow = winsBody.rows[previous] || container.querySelector('tbody')?.rows[previous];
        firstNewRow?.scrollIntoView({block: 'center', inline: 'nearest'});
        firstNewRow?.querySelector('a')?.focus({preventScroll: true});
      });
      drawWins();
      updateMore();

      loadRatingHistory(solo).then(data => {
        if (!container.isConnected) return;
        const index = year ? data.snapshots.findLastIndex(([, day]) => day.startsWith(period + '-')) :
          data.snapshots.length - 1;
        if (index < 0) {
          date.textContent = 'No rating snapshots';
          return;
        }
        ratings = !year ? currentLadder(data).rows.map(live => ({uid:live.uid, rating:live.current, live})) :
          [...data.rows.keys()].filter(uid => TBC.players.has(uid))
          .map(uid => ({uid, rating: ratingSeriesValue(data.rows, uid, index)}))
          .filter(item => item.rating != null)
          .sort((a, b) => b.rating - a.rating || (records.get(b.uid)?.mw || 0) - (records.get(a.uid)?.mw || 0) ||
            playerName(a.uid).localeCompare(playerName(b.uid), undefined, {sensitivity: 'base'}));
        date.textContent = 'As of ' + fmtDate(data.snapshots[index][1]);
        drawRatings();
        updateMore();
      }).catch(() => {
        if (container.isConnected) date.textContent = 'Could not load ratings';
      });
    });
  }

  /* ---------- events ---------- */

  const eventsState = { q: '', by: 'tournament', year: '', version: '', ts: '', videos: false, sort: 'newest' };

  function eventEntryHtml(part) {
    const uids = [...new Set(part.uids || [])];
    const avatars = uids.length
      ? '<span class="avatar-stack">' + uids.map((uid) => avatarHtml(uid, 'tiny')).join('') + '</span>'
      : '';
    return '<span class="entry-ident compact">' + avatars + '<span class="entry-text">' + entryHtml(part) + '</span></span>';
  }

  function eventVideoButtonsForPart(t, pi) {
    if (pi == null || pi < 0) return '';
    let out = '';
    for (const m of t.matches) {
      if (m.p1 === pi && videosForSide(m, 0).length) out += videoButtonHtml(t, m, 0, false);
      if (m.p2 === pi && videosForSide(m, 1).length) out += videoButtonHtml(t, m, 1, false);
    }
    return out;
  }

  function tournamentHasVideo(t) {
    return t.matches.some((m) => videosForSide(m, 0).length || videosForSide(m, 1).length);
  }

  function eventBracketChipLabel(g, t) {
    const sameTeamSize = new Set(g.tournaments.map((item) => item.teamSize)).size === 1;
    const titleHasTeamSize = t.teamSize !== 'unknown' &&
      g.title.toLowerCase().includes(t.teamSize.toLowerCase());
    const bits = [];
    if (t.session !== 'unknown') bits.push('Ses ' + t.session);
    if (BK_SHORT[t.bracketKind]) bits.push(BK_SHORT[t.bracketKind]);
    if (t.teamSize !== 'unknown' && !titleHasTeamSize && !sameTeamSize) bits.push(t.teamSize);
    if (t.type !== 'SE') bits.push(t.type);
    if (!bits.length) bits.push(t.teamSize !== 'unknown' ? t.teamSize : 'Main');
    return bits.join(' · ');
  }

  function eventBracketRowHtml(g, t) {
    let colsHtml = '';
    if (t.winners.length > 1) {
      colsHtml = '<div class="eb-col eb-span-2 eb-winner"><span class="eb-cup">🏆</span>' + t.winners.map((wi) =>
        eventEntryHtml(t.parts[wi]) + eventVideoButtonsForPart(t, wi)
      ).join(' <span class="mut">&amp;</span> ') + '<span class="badge">Co-champions</span></div>';
    } else if (t.winners.length === 1) {
      const wi = t.winners[0];
      const winnerCol = '<div class="eb-col eb-winner"><span class="eb-cup">🏆</span>' +
        eventEntryHtml(t.parts[wi]) + eventVideoButtonsForPart(t, wi) + '</div>';
      let runnerCol = '<div class="eb-col"></div>';
      if (t.type === 'RR') {
        const runners = t.parts.filter((p) => p.placement === 2);
        if (runners.length) {
          runnerCol = '<div class="eb-col eb-finalist"><span class="eb-cup">🥈</span>' + runners.map((p) =>
            eventEntryHtml(p) + eventVideoButtonsForPart(t, p.pi)
          ).join('<span class="mut">, </span>') + '</div>';
        }
      } else {
        let finalistIdx = t.finalMatchLoser;
        if (finalistIdx === wi) finalistIdx = t.finalMatchWinner;
        if (finalistIdx == null || finalistIdx < 0 || finalistIdx === wi) {
          finalistIdx = [...t.finalists].find((pi) => pi !== wi);
        }
        if (finalistIdx != null && finalistIdx >= 0) {
          runnerCol = '<div class="eb-col eb-finalist"><span class="eb-cup">🥈</span>' +
            eventEntryHtml(t.parts[finalistIdx]) + eventVideoButtonsForPart(t, finalistIdx) + '</div>';
        }
      }
      colsHtml = winnerCol + runnerCol;
    } else if (t.finalMatchWinner != null && t.finalMatchWinner >= 0) {
      const first = t.finalMatchWinner;
      const second = t.finalMatchLoser;
      colsHtml = '<div class="eb-col"><span class="eb-cup eb-cup-text">1st</span>' +
        eventEntryHtml(t.parts[first]) + eventVideoButtonsForPart(t, first) +
        '<span class="badge">No official winner</span></div>' +
        (second != null && second >= 0
          ? '<div class="eb-col eb-finalist"><span class="eb-cup">🥈</span>' +
            eventEntryHtml(t.parts[second]) + eventVideoButtonsForPart(t, second) + '</div>'
          : '<div class="eb-col"></div>');
    } else {
      colsHtml = '<div class="eb-col eb-span-2 mut small">No recorded champion</div>';
    }

    return '<div class="event-bracket-row">' +
      '<div class="eb-bracket"><a class="chip accent" href="' + tournamentHref(t) + '">' + esc(eventBracketChipLabel(g, t)) + '</a></div>' +
      colsHtml +
      '<div class="eb-meta"><span>' + t.parts.length + ' entries</span>' +
      (g.tournaments.length > 1 ? difficultySlot([t]) : '') + '</div>' +
      '</div>';
  }

  function eventCardHtml(g) {
    const docs = g.documents.map((url, idx) =>
      '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + (g.documents.length > 1 ? 'Doc ' + (idx + 1) : 'Doc') + ' ↗</a>'
    ).join('');
    return '<article class="event-card">' +
      '<div class="event-card-head"><h2 class="event-card-title">' +
      (g.bracketLink ? '<a href="' + g.bracketLink + '">' + esc(g.title) + '</a>' : esc(g.title)) + '</h2>' +
      '<div class="event-card-meta"><span>' + esc(fmtSpan(g.span)) + '</span><span>·</span><span>' +
      VERSION_LABEL[g.tournaments[0].version] + '</span>' + (docs ? '<span>·</span>' + docs : '') +
      difficultySlot(g.tournaments) + '</div></div>' +
      '<div class="event-brackets">' + g.tournaments.map((t) => eventBracketRowHtml(g, t)).join('') + '</div>' +
      '</article>';
  }

  function viewEvents() {
    const years = [...new Set(TBC.groups.map((g) => g.year))].sort((a, b) => b - a);
    const html = pageHeading('Tournaments') +
      '<div class="filters">' +
      '<label class="elo-sort">Search by <select id="ev-by">' +
      '<option value="tournament"' + (eventsState.by === 'tournament' ? ' selected' : '') + '>Tournament</option>' +
      '<option value="bracket"' + (eventsState.by === 'bracket' ? ' selected' : '') + '>Bracket</option></select></label>' +
      '<input type="search" id="ev-q" aria-label="Search tournaments or brackets" value="' + esc(eventsState.q) + '">' +
      '<select id="ev-year"><option value="">All years</option>' +
      years.map((y) => '<option' + (String(y) === eventsState.year ? ' selected' : '') + '>' + y + '</option>').join('') + '</select>' +
      '<select id="ev-version"><option value="">TBC1 + TBC2</option>' +
      ['tbc1', 'tbc2'].map((v) => '<option value="' + v + '"' + (v === eventsState.version ? ' selected' : '') + '>' + VERSION_LABEL[v] + '</option>').join('') + '</select>' +
      '<select id="ev-ts"><option value="">All team sizes</option>' +
      ['1v1', '2v2', '3v3'].map((v) => '<option' + (v === eventsState.ts ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>' +
      '<label class="filter-toggle"><input type="checkbox" id="ev-videos"' + (eventsState.videos ? ' checked' : '') + '> Has videos</label>' +
      eloSortHtml('ev-sort', 'difficulty', eventsState.sort) +
      '<span class="count" id="ev-count"></span>' +
      '</div>' +
      '<div class="events-stack" id="ev-list"></div>';

    render('events', 'Tournaments', html, (root) => {
      const $list = root.querySelector('#ev-list');
      const $count = root.querySelector('#ev-count');
      const $search = root.querySelector('#ev-q');
      function bracketMatchesPlayer(t, q) {
        return t.parts.some(p => p.name.toLowerCase().includes(q) ||
          p.uids.some(uid => playerSearchText(uid).includes(q)));
      }
      function apply() {
        const q = eventsState.q.trim().toLowerCase();
        const byBracket = eventsState.by === 'bracket';
        $search.placeholder = byBracket ? 'Filter by bracket or player…' : 'Filter by tournament or player…';
        const filteredGroups = [];
        let bracketTotal = 0;
        for (const g of TBC.groupsByDate.slice().reverse()) {
          if (eventsState.year && String(g.year) !== eventsState.year) continue;
          const titleHit = !q || !byBracket && g.title.toLowerCase().includes(q);
          const brackets = g.tournaments.filter((t) => {
            if (eventsState.version && t.version !== eventsState.version) return false;
            if (eventsState.ts && t.teamSize !== eventsState.ts) return false;
            if (eventsState.videos && !tournamentHasVideo(t)) return false;
            return titleHit || (byBracket && (t.title + ' ' + t.slug + ' ' +
              eventBracketChipLabel(g, t)).toLowerCase().includes(q)) || bracketMatchesPlayer(t, q);
          });
          if (!brackets.length) continue;
          bracketTotal += brackets.length;
          if (byBracket) {
            filteredGroups.push(...brackets.map(t => ({
              ...g, date:t.date, span:t.date, title:t.title, tournaments:[t], bracketLink:tournamentHref(t),
            })));
          } else {
            filteredGroups.push(brackets.length === g.tournaments.length ? g : { ...g, tournaments: brackets });
          }
        }
        sortByEventElo(filteredGroups, eventsState.sort, g => {
          const odds = averageTitleOdds(g.tournaments.map(t => t.ti), eventElo);
          return odds == null ? null : -odds;
        });
        const bracketFiltered = Boolean(eventsState.videos || eventsState.version || eventsState.ts || q);
        $count.textContent = byBracket ? bracketTotal + (bracketTotal === 1 ? ' bracket' : ' brackets') : bracketFiltered
          ? filteredGroups.length + ' tournaments · ' + bracketTotal + ' brackets'
          : filteredGroups.length + ' of ' + TBC.groups.length + ' tournaments';
        replaceAvatarHtml($list, filteredGroups.map(eventCardHtml).join('') ||
          '<div class="card"><p class="mut">No ' + (byBracket ? 'brackets' : 'tournaments') + ' match those filters.</p></div>');
        showEventElo($list);
      }
      $search.addEventListener('input', (e) => { eventsState.q = e.target.value; apply(); });
      root.querySelector('#ev-by').addEventListener('change', (e) => { eventsState.by = e.target.value; apply(); });
      root.querySelector('#ev-year').addEventListener('change', (e) => { eventsState.year = e.target.value; apply(); });
      root.querySelector('#ev-version').addEventListener('change', (e) => { eventsState.version = e.target.value; apply(); });
      root.querySelector('#ev-ts').addEventListener('change', (e) => { eventsState.ts = e.target.value; apply(); });
      root.querySelector('#ev-videos').addEventListener('change', (e) => { eventsState.videos = e.target.checked; apply(); });
      wireEloListSort(root.querySelector('#ev-sort'), $list, eventsState, apply);
    });
  }

  /* ---------- tournament ---------- */

  const OVERRIDE_KINDS = { top_tie: 'Tied in standings', credited_winner: 'Credited winner', actual_winner: 'Actual winner' };

  function overrideEntriesForDisplay(t) {
    if (!t.override) return [];
    const entries = t.override.entries.filter(([kind]) => OVERRIDE_KINDS[kind]);
    const winnerSet = [...new Set(t.winners)].sort((a, b) => a - b);
    const duplicatesChampions = (kind) => {
      const matching = entries.filter(([entryKind]) => entryKind === kind);
      if (!matching.length || matching.some((entry) => entry[3] < 0)) return false;
      const entrySet = [...new Set(matching.map((entry) => entry[3]))].sort((a, b) => a - b);
      return entrySet.length === winnerSet.length &&
        entrySet.every((participant, index) => participant === winnerSet[index]);
    };
    const redundantKinds = new Set(
      ['actual_winner', 'credited_winner'].filter(duplicatesChampions)
    );
    return entries.filter(([kind]) => !redundantKinds.has(kind));
  }

  function tournamentEntriesTableHtml(t) {
    const order = t.parts.slice().sort((a, b) => a.placement - b.placement || (a.seed || 999) - (b.seed || 999));
    const rows = order.map((p) => '<tr><td class="rank">' + p.placement + (p.tied ? '<span class="mut">T</span>' : '') + '</td>' +
      '<td>' + entryWithAvatars(p, false) + '</td>' +
      '<td class="num">' + (p.seed == null ? '–' : p.seed) + '</td>' +
      '<td class="num">' + wlHtml(p.w, p.l, p.nc) + '</td>' +
      '<td>' + resultBadge(t, p) + '</td></tr>').join('');
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="rank">#</th><th>Entry</th><th class="num">Seed</th>' +
      '<th class="num">W–L</th><th>Result</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function tournamentMatchesTableHtml(t) {
    const ms = t.matches.slice().sort((a, b) =>
      Number(a.isGroup) - Number(b.isGroup) ||
      (a.groupName || '').localeCompare(b.groupName || '') ||
      a.round - b.round || a.key - b.key);
    const rows = ms.map((m) => {
      const nameOf = (pi, side) => pi >= 0
        ? '<span class="match-entry-with-video">' + eventEntryHtml(t.parts[pi]) +
          videoButtonHtml(t, m, side, false) + '</span>'
        : '<span class="mut">' + (m.st === 0 ? '—' : 'TBD') + '</span>';
      if (m.st === 0 && m.w >= 0) {
        const winSide = m.w === m.p1 ? 0 : 1;
        const loseSide = winSide === 0 ? 1 : 0;
        const losePi = winSide === 0 ? m.p2 : m.p1;
        const isForfeit = m.s1 === -1 || m.s2 === -1;
        return '<tr><td class="mut small nowrap">' + esc(matchRoundName(t, m)) + '</td>' +
          '<td style="font-weight:600">' + nameOf(m.w, winSide) + '</td>' +
          '<td>' + nameOf(losePi, loseSide) + (isForfeit ? ' <span class="badge">FF</span>' : '') + '</td></tr>';
      }
      const stLabel = m.noContest ? 'DQ · No contest' : m.st === 1 ? 'Open' : m.st === 2 ? 'Pending' : '—';
      return '<tr><td class="mut small nowrap">' + esc(matchRoundName(t, m)) + '</td>' +
        '<td>' + nameOf(m.p1, 0) + '</td>' +
        '<td>' + nameOf(m.p2, 1) + ' <span class="badge">' + esc(stLabel) + '</span></td></tr>';
    }).join('');
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Round</th><th>Winner / entry</th><th>Opponent</th></tr></thead><tbody>' +
      rows + '</tbody></table></div>';
  }

  function wireTournamentDetails(root, t) {
    wireEventElo(root);
    const predictionToggle = root.querySelector('#prediction-toggle');
    if (predictionToggle) {
      predictionToggle.addEventListener('change', () => {
        root.classList.toggle('show-predictions', predictionToggle.checked);
        root.querySelectorAll('.match .mrow[data-prob-exact]').forEach((row) => {
          if (predictionToggle.checked) row.title = 'Predicted win chance: ' + row.dataset.probExact;
          else row.removeAttribute('title');
        });
      });
    }
    const wire = (selector, build) => {
      const details = root.querySelector(selector);
      if (!details) return;
      details.addEventListener('toggle', () => {
        if (!details.open || details.dataset.loaded) return;
        details.dataset.loaded = 'true';
        const content = details.querySelector('.lazy-detail-content');
        content.innerHTML = '<div class="lazy-loading">Loading…</div>';
        setTimeout(() => {
          if (content.isConnected) build(content);
        }, 0);
      });
    };
    wire('.results-details', (content) => replaceAvatarHtml(content, rrMatrixHtml(t)));
  }

  function viewTournament(slug) {
    const t = TBC.bySlug.get(slug);
    if (!t) return viewNotFound();
    const g = TBC.groups[t.groupIdx];

    const metaBits = [
      '<span>' + esc(fmtDate(t.date)) + '</span>',
      '<span>' + VERSION_LABEL[t.version] + '</span>',
    ];
    if (t.session !== 'unknown') metaBits.push('<span>Session ' + esc(t.session) + '</span>');
    if (t.bracketKind === 'hunts-bracket') metaBits.push('<span>Huntsman bracket</span>');
    if (t.teamSize !== 'unknown') metaBits.push('<span>' + esc(t.teamSize) + '</span>');
    metaBits.push('<span>' + esc(t.hasGroups ? 'Groups → ' + (TBC.TYPE_NAMES[t.type] || t.type) : (TBC.TYPE_NAMES[t.type] || t.type)) + '</span>');
    metaBits.push('<span>' + t.parts.length + (t.teamSize === '1v1' ? ' entries' : ' teams') + '</span>');
    for (const [index, url] of g.documents.entries()) {
      const label = g.documents.length > 1 ? 'Doc ' + (index + 1) + ' ↗' : 'Doc ↗';
      metaBits.push('<a href="' + esc(url) + '" target="_blank" rel="noopener">' + label + '</a>');
    }
    metaBits.push('<a href="' + esc(t.url) + '" target="_blank" rel="noopener">Challonge ↗</a>');

    const titleText = g.tournaments.length > 1 ? g.title : t.title;
    let html = '<header class="page-banner"><div class="crumb"><a href="' + SITE_ROOT + 'events/">Tournaments</a> / <a href="' + playersHref(t.year) + '">' + t.year + '</a></div>' +
      '<h1>' + esc(titleText) + '</h1>' +
      '<div class="t-meta">' + metaBits.join('<span>·</span>') + difficultySlot(g.tournaments) + '</div></header>';

    if (g.tournaments.length > 1) {
      html += '<div class="tabs t-tabs">' + g.tournaments.map((s) =>
        '<a href="' + tournamentHref(s) + '"' + (s === t ? ' class="active" aria-current="page"' : '') + '>' +
        esc(eventBracketChipLabel(g, s)) + difficultySlot([s]) + '</a>').join('') + '</div>';
    }

    if (t.winners.length) {
      const names = t.winners.map((wi) => eventEntryHtml(t.parts[wi])).join(' <span class="mut">&amp;</span> ');
      const wp = t.winners.length === 1 ? t.parts[t.winners[0]] : null;
      const recHtml = wp && (wp.w + wp.l > 0) ? '<span class="c-rec">' + wlHtml(wp.w, wp.l, wp.nc) + '</span>' : '';
      const subParts = [];
      if (t.winners.length === 1 && t.type !== 'RR') {
        let fi = t.finalMatchLoser;
        if (fi === t.winners[0]) fi = t.finalMatchWinner;
        if (fi == null || fi < 0 || fi === t.winners[0]) fi = [...t.finalists].find((pi) => pi !== t.winners[0]);
        if (fi != null && fi >= 0) {
          subParts.push('<span>Finalist</span><span class="eb-cup">🥈</span>' + eventEntryHtml(t.parts[fi]));
        }
      }
      const src = { manual_override: 'winner set by manual override', round_robin_standings: 'decided on round-robin standings', final_match: '' }[t.winnerSource] || '';
      if (src) subParts.push('<span class="mut">' + esc(src) + '</span>');

      // Surface any finals/match videos directly on the champion banner
      const champVidBtns = [];
      for (const m of t.matches) {
        const winSide = m.w === m.p1 ? 0 : m.w === m.p2 ? 1 : -1;
        const sides = [0, 1].filter((s) => videosForSide(m, s).length)
          .sort((a, b) => (a === winSide ? -1 : b === winSide ? 1 : a - b));
        for (const s of sides) {
          const pi = s === 0 ? m.p1 : m.p2;
          const vids = videosForSide(m, s);
          const who = pi >= 0 ? (t.parts[pi].uids.length ? t.parts[pi].uids.map((u) => playerName(u)).join(' & ') : t.parts[pi].name) : 'POV';
          const lbl = who + ' POV' + (vids.length > 1 ? ' (' + vids.length + ' parts)' : '');
          champVidBtns.push('<button class="video-watch" type="button" data-video-open ' +
            'data-video-tournament="' + esc(t.slug) + '" data-video-match="' + m.key + '" data-video-side="' + s + '">' +
            '<span aria-hidden="true">▶</span><span>' + esc(lbl) + '</span></button>');
        }
      }

      html += '<div class="champ-card"><div class="champ-main"><div class="cup">🏆</div><div>' +
        '<div class="c-label">Champion' + (t.winners.length > 1 ? 's' : '') + '</div>' +
        '<div class="c-names">' + names + recHtml + '</div>' +
        (subParts.length ? '<div class="c-sub">' + subParts.join(' <span>·</span> ') + '</div>' : '') +
        '</div></div>' +
        (champVidBtns.length ? '<div class="champ-videos">' + champVidBtns.join('') + '</div>' : '') +
        '</div>';
    }

    if (t.override || t.noOfficialFinal) {
      const overrideTitle = t.noOfficialFinal ? '⚠️ No official final'
        : t.unplayedFinal ? '⚠️ Final not played'
        : '⚠️ Result adjusted manually';
      html += '<div class="callout"><div class="co-title">' + overrideTitle + '</div>' +
        '<div>' + esc(t.override?.reason || 'No official final or finalists were recorded.') + '</div>';
      const entries = overrideEntriesForDisplay(t);
      if (entries.length) {
        html += '<ul style="margin:6px 0 0;padding-left:20px">' + entries.map(([kind, entry, record]) =>
          '<li><strong>' + OVERRIDE_KINDS[kind] + ':</strong> ' + esc(entry || '') +
          (record ? ' <span class="mut">(' + esc(record) + ')</span>' : '') + '</li>').join('') + '</ul>';
      }
      html += '</div>';
    }

    html += '<section class="card section" aria-labelledby="title-positions-heading">' +
      '<div class="card-head"><h2 id="title-positions-heading">Difficulty by bracket position</h2>' +
      difficultySlot([t]) + '</div><div data-title-positions="' + t.ti + '">Loading title odds…</div></section>';

    const predictedMatches = t.matches.filter((m) => Number.isFinite(MATCH_PREDICTIONS[t.slug]?.[m.key])).length;
    html += '<p class="small mut bracket-position-key">The icon and score at each starting slot show difficulty at ' +
      num(TITLE_REFERENCE_ELO) + ' Elo. The percentage below is that entrant’s estimated chance of winning the bracket.</p>';
    if (predictedMatches) {
      html += '<div class="bracket-options"><label class="prediction-toggle" ' +
        'title="Archive probabilities with modeled adjustments for local results">' +
        '<input id="prediction-toggle" type="checkbox"> Show single-match win chances</label></div>';
    }

    if (t.type === 'RR') {
      html += rrStandingsHtml(t);
    } else {
      html += groupStageHtml(t);
      html += bracketHtml(t);
      html += '<div class="card section"><details class="entries-details"><summary>Entries &amp; results (' + t.parts.length + ')</summary>' +
        '<div class="lazy-detail-content">' + tournamentEntriesTableHtml(t) + '</div></details></div>';
    }

    html += '<div class="card section"><details class="matches-details"><summary>All matches (' + t.matches.length + ')</summary>' +
      '<div class="lazy-detail-content">' + tournamentMatchesTableHtml(t) + '</div></details></div>';

    render('events', t.title, html, (root) => wireTournamentDetails(root, t));
  }

  /* ---------- player ---------- */

  let showPlayerMatches = false;
  let playerMatchesForUid = null;
  let playerHistoryFilter = 'all';

  function playerMatchHtml(t, m, playerPi) {
    const playerSide = m.p1 === playerPi ? 0 : 1;
    const oppSide = playerSide === 0 ? 1 : 0;
    const oppPi = playerSide === 0 ? m.p2 : m.p1;
    const oppHtml = oppPi >= 0
      ? eventEntryHtml(t.parts[oppPi])
      : '<span class="mut">' + (m.st === 0 ? '—' : 'TBD') + '</span>';
    const isForfeit = m.st === 0 && (m.s1 === -1 || m.s2 === -1);
    const videos = videoButtonHtml(t, m, playerSide, false) + videoButtonHtml(t, m, oppSide, false);
    let result = '<span class="badge">—</span>';
    if (m.noContest) result = '<span class="badge">DQ · No contest</span>';
    else if (m.st !== 0) result = '<span class="badge">' + esc(m.st === 1 ? 'Open' : 'Pending') + '</span>';
    else if (m.w === playerPi) result = '<span class="badge b-win">W</span>';
    else if (m.l === playerPi) result = '<span class="badge b-loss">L</span>';
    return '<div class="pm-row">' +
      '<span class="pm-round">' + esc(matchRoundName(t, m)) + '</span>' +
      '<span class="pm-opp"><span class="pm-vs">vs.</span>' + oppHtml + '</span>' +
      '<span class="pm-videos">' + videos + '</span>' +
      '<span class="pm-result">' + (isForfeit ? '<span class="badge">FF</span>' : '') + result + '</span>' +
      '</div>';
  }

  function renderPlayerTournamentMatches(container) {
    if (container.dataset.loaded) return;
    const t = TBC.tournaments[Number(container.dataset.ti)];
    const playerPi = Number(container.dataset.pi);
    const matches = t.matches.filter((m) => m.p1 === playerPi || m.p2 === playerPi)
      .sort((a, b) => a.ident - b.ident);
    container.dataset.loaded = 'true';
    replaceAvatarHtml(container,
      matches.length ? matches.map((m) => playerMatchHtml(t, m, playerPi)).join('') : '<div class="no-matches">No matches recorded.</div>');
  }

  function renderPlayerMatchesBatched(list) {
    const containers = [...list.querySelectorAll('.history-event.expanded:not([hidden]) .player-matches:not([data-loaded])')];
    containers.forEach((container) => { container.innerHTML = '<div class="lazy-loading">Loading matches…</div>'; });
    if ('IntersectionObserver' in window) {
      if (playerMatchObserver) playerMatchObserver.disconnect();
      playerMatchObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          playerMatchObserver.unobserve(entry.target);
          renderPlayerTournamentMatches(entry.target);
        });
      }, { rootMargin: '800px 0px' });
      containers.forEach((container) => playerMatchObserver.observe(container));
      return;
    }
    let offset = 0;
    function nextBatch() {
      if (!list.isConnected) return;
      containers.slice(offset, offset + 10).forEach(renderPlayerTournamentMatches);
      offset += 10;
      if (offset < containers.length) setTimeout(nextBatch, 0);
    }
    setTimeout(nextBatch, 0);
  }

  function matchesAgainstPlayer(entries, opponentUid) {
    const found = [];
    const seen = new Set();
    for (const e of entries) {
      const t = TBC.tournaments[e.ti];
      for (const m of t.matches) {
        if (!m.noContest && (m.st !== 0 || m.w < 0 || m.l < 0)) continue;
        if (m.p1 !== e.pi && m.p2 !== e.pi) continue;
        const otherPi = m.p1 === e.pi ? m.p2 : m.p1;
        if (otherPi < 0 || !t.parts[otherPi].uids.includes(opponentUid)) continue;
        const key = t.ti + '|' + m.key;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ t, m, playerPi: e.pi });
      }
    }
    return found.sort((a, b) => b.t.date.localeCompare(a.t.date) || a.m.key - b.m.key);
  }

  function rivalMatchesHtml(entries, opponentUid) {
    const matches = matchesAgainstPlayer(entries, opponentUid);
    return matches.map(({ t, m, playerPi }) =>
      '<div class="rival-match-item"><div class="rival-match-event"><span>' + esc(fmtDate(t.date)) + '</span>' +
      tournamentLink(t) + '<small>' + esc(bracketChipLabel(t)) + '</small></div>' +
      playerMatchHtml(t, m, playerPi) + '</div>'
    ).join('') || '<div class="no-matches">No matches recorded.</div>';
  }

  function playerRatingChartHtml(data, uid) {
    const row = data.rows.get(uid);
    const heading = '<div class="rating-chart-head"><h2>' + (data.solo ? '1v1 Elo' : 'Estimated rating') + '</h2>';
    if (!row || row.length < 3) {
      return heading + '</div><p class="mut small">No estimated rating history available.</p>';
    }

    const start = row[1];
    const values = row.slice(2);
    const groupsById = new Map(TBC.groups.map((group) => [group.id, group]));
    const records = data.solo ? TBC.aggregatesFor(data.version, '1v1') : TBC.agg;
    const playedGroups = records.get(uid)?.groupsSet || new Set();
    const snapshots = values.map((value, index) => ({
      value,
      snapshot: data.snapshots[start + index],
    })).filter((point) => point.snapshot).map((point) => {
      const group = groupsById.get(point.snapshot[0]);
      return {
        ...point,
        group,
        time: Date.parse(point.snapshot[1] + 'T00:00:00Z'),
        played: group ? playedGroups.has(group.idx) : false,
      };
    });
    if (!snapshots.length) {
      return heading + '</div><p class="mut small">No estimated rating history available.</p>';
    }

    const width = 900, height = 270;
    const left = 54, right = 18, top = 18, bottom = 38;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    const valuesOnly = snapshots.map((point) => point.value);
    const current = valuesOnly[valuesOnly.length - 1];
    const peak = Math.max(...valuesOnly);
    const peakIndex = valuesOnly.indexOf(peak);
    const padding = Math.max(25, (peak - Math.min(...valuesOnly)) * 0.12);
    let yMin = Math.floor((Math.min(...valuesOnly) - padding) / 50) * 50;
    let yMax = Math.ceil((peak + padding) / 50) * 50;
    if (yMin === yMax) { yMin -= 50; yMax += 50; }
    const timeMin = snapshots[0].time;
    const timeMax = snapshots[snapshots.length - 1].time;
    const xForTime = (time) => left + (timeMin === timeMax ? plotWidth / 2
      : (time - timeMin) * plotWidth / (timeMax - timeMin));
    const x = (index) => xForTime(snapshots[index].time);
    const y = (value) => top + (yMax - value) * plotHeight / (yMax - yMin);

    let grid = '';
    for (let index = 0; index <= 4; index++) {
      const yy = top + index * plotHeight / 4;
      const value = Math.round(yMax - index * (yMax - yMin) / 4);
      grid += '<line class="rating-grid-line" x1="' + left + '" y1="' + yy +
        '" x2="' + (width - right) + '" y2="' + yy + '"></line>' +
        '<text class="rating-axis-label" x="' + (left - 9) + '" y="' + (yy + 4) +
        '" text-anchor="end">' + value + '</text>';
    }

    const firstYear = new Date(timeMin).getUTCFullYear();
    const lastYear = new Date(timeMax).getUTCFullYear();
    const yearTicks = [{ year: firstYear, time: timeMin }];
    for (let year = firstYear + 1; year <= lastYear; year++) {
      const time = Date.parse(year + '-01-01T00:00:00Z');
      if (time <= timeMax) yearTicks.push({ year, time });
    }
    for (const tick of yearTicks) {
      const xx = xForTime(tick.time);
      grid += '<line class="rating-grid-line vertical" x1="' + xx + '" y1="' + top +
        '" x2="' + xx + '" y2="' + (height - bottom) + '"></line>' +
        '<text class="rating-axis-label" x="' + xx + '" y="' + (height - 13) +
        '" text-anchor="middle">' + tick.year + '</text>';
    }

    const line = snapshots.map((point, index) =>
      (index ? 'L' : 'M') + x(index).toFixed(2) + ' ' + y(point.value).toFixed(2)
    ).join(' ');
    const area = line + ' L' + x(snapshots.length - 1).toFixed(2) + ' ' +
      (height - bottom) + ' L' + x(0).toFixed(2) + ' ' + (height - bottom) + ' Z';
    const currentDate = snapshots[snapshots.length - 1].snapshot[1];
    const peakDate = snapshots[peakIndex].snapshot[1];
    const routeKey = TBC.players.get(uid)?.route || String(uid);
    const summary = '<span class="rating-chart-summary">Current <strong>' + current +
      '</strong><span>·</span> Peak <strong>' + peak + '</strong> on ' +
      esc(fmtDate(peakDate)) + '<span>·</span><a href="' + SITE_ROOT + 'compare/?p=' +
      encodeURIComponent(routeKey) + (data.solo ? '&amp;format=1v1' : '') + '">Compare →</a></span></div>';
    const points = snapshots.map((point, index) => {
      const groupLabel = 'Group ' + point.snapshot[0] +
        (point.group ? ' · ' + point.group.title : '');
      return '<circle class="rating-point ' + (point.played ? 'played' : 'not-played') +
        '" data-rating-point data-x="' + x(index) + '" data-y="' + y(point.value) +
        '" data-rating="' + point.value +
        '" data-group="' + esc(groupLabel) + '" data-date="' +
        esc(fmtDate(point.snapshot[1])) + '" data-played="' + point.played +
        '" cx="' + x(index) + '" cy="' + y(point.value) + '" r="2.5"></circle>';
    }).join('');
    const svg = '<div class="rating-chart-scroll"><div class="rating-chart-stage">' +
      '<svg class="rating-chart" viewBox="0 0 ' + width + ' ' + height +
      '" role="img" aria-label="Estimated rating history for ' +
      esc(playerName(uid)) + '"><title>Estimated rating history for ' +
      esc(playerName(uid)) + '</title>' + grid +
      '<path class="rating-area" d="' + area + '"></path>' +
      '<path class="rating-line" d="' + line + '"></path>' +
      points +
      '<circle class="rating-peak" cx="' + x(peakIndex) + '" cy="' + y(peak) +
      '" r="4"><title>Peak ' + peak + ' · ' + esc(fmtDate(peakDate)) + '</title></circle>' +
      '<circle class="rating-current" cx="' + x(snapshots.length - 1) + '" cy="' + y(current) +
      '" r="4"><title>Current ' + current + ' · ' + esc(fmtDate(currentDate)) + '</title></circle>' +
      '<rect class="rating-hit-area" data-rating-hit x="' + left + '" y="' + top +
      '" width="' + plotWidth + '" height="' + plotHeight + '"></rect></svg>' +
      '<div class="rating-tooltip" data-rating-tooltip hidden>' +
      '<strong></strong><span></span><small></small></div></div></div>';
    return heading + summary + svg +
      '<p class="rating-chart-note">Estimated skill rating after each tournament group · ' + (data.solo ? '1v1 only' : 'all team sizes') + '. ' +
      'Hover over the chart to inspect tournaments; filled points indicate participation.</p>';
  }

  function wirePlayerRatingChart(container) {
    const svg = container.querySelector('.rating-chart');
    const hitArea = container.querySelector('[data-rating-hit]');
    const tooltip = container.querySelector('[data-rating-tooltip]');
    const points = [...container.querySelectorAll('[data-rating-point]')];
    if (!svg || !hitArea || !tooltip || !points.length) return;
    let activePoint = null;

    function clearActivePoint() {
      if (activePoint) {
        activePoint.classList.remove('active');
        activePoint.setAttribute('r', '2.5');
        activePoint = null;
      }
    }

    hitArea.addEventListener('pointerenter', () => {
      container.classList.add('chart-hovering');
    });
    hitArea.addEventListener('pointermove', (event) => {
      const bounds = svg.getBoundingClientRect();
      const viewX = (event.clientX - bounds.left) * 900 / bounds.width;
      const viewY = (event.clientY - bounds.top) * 270 / bounds.height;
      let nearest = points[0];
      let distance = Math.hypot(
        Number(nearest.dataset.x) - viewX,
        Number(nearest.dataset.y) - viewY
      );
      for (let index = 1; index < points.length; index++) {
        const candidateDistance = Math.hypot(
          Number(points[index].dataset.x) - viewX,
          Number(points[index].dataset.y) - viewY
        );
        if (candidateDistance < distance) {
          nearest = points[index];
          distance = candidateDistance;
        }
      }
      if (nearest !== activePoint) {
        clearActivePoint();
        activePoint = nearest;
        activePoint.classList.add('active');
        activePoint.setAttribute('r', '5');
      }

      tooltip.querySelector('strong').textContent = (nearest.dataset.player ? nearest.dataset.player + ' · ' : '') +
        'Rating ' + nearest.dataset.rating;
      tooltip.querySelector('span').textContent = nearest.dataset.group;
      tooltip.querySelector('small').textContent = nearest.dataset.date + ' · ' +
        (nearest.dataset.played === 'true' ? 'Played' : 'Did not play');
      const pointBounds = nearest.getBoundingClientRect();
      const pointCenter = pointBounds.left + pointBounds.width / 2;
      tooltip.style.left = Math.max(120, Math.min(window.innerWidth - 120, pointCenter)) + 'px';
      tooltip.style.top = Math.max(12, pointBounds.top - 8) + 'px';
      tooltip.hidden = false;
    });
    hitArea.addEventListener('pointerleave', () => {
      container.classList.remove('chart-hovering');
      tooltip.hidden = true;
      clearActivePoint();
    });
  }

  function viewPlayer(uid) {
    const lifetime = TBC.agg.get(uid);
    const pl = TBC.players.get(uid);
    if (!lifetime || !pl) return viewNotFound();
    if (playerMatchesForUid !== uid) {
      playerMatchesForUid = uid;
      showPlayerMatches = false;
      playerHistoryFilter = 'all';
    }
    const a = TBC.aggregatesFor(playersState.v, playersState.ts).get(uid) || {
      uid, entries: [], wins: [], finals: 0, finalWins: 0, finalLosses: 0,
      mw: 0, ml: 0, matches: 0, winRate: 0, events: 0,
      bestWinStreak: 0, currentWinStreak: 0,
      bestEntryStreak: 0, currentEntryStreak: 0,
      bestContinuousWinStreak: 0, currentContinuousWinStreak: 0,
      mates: new Map(), opp: new Map(), first: null, last: null,
    };

    const solo = playersState.ts === '1v1';
    const ratingLabel = solo ? '1v1 Elo' : 'Estimated rating';
    const initialHistory = scopedRatingData();
    let initialRating = null;
    if (initialHistory) {
      const r = ratingSummaryFromHistory(prepareRatingHistory(initialHistory), uid);
      if (r) {
        initialRating = {
          current: r.current,
          currentDateLabel: fmtDate(r.currentDate),
          peak: r.peak,
          peakDateLabel: fmtDate(r.peakDate),
        };
      }
    } else if (!solo && $view.dataset.staticRoute === 'player:' + String(uid) && $view.dataset.ratingCurrent) {
      initialRating = {
        current: Number($view.dataset.ratingCurrent),
        currentDateLabel: $view.dataset.ratingCurrentDate || '',
        peak: Number($view.dataset.ratingPeak),
        peakDateLabel: $view.dataset.ratingPeakDate || '',
      };
    }

    const hasDifferentRbx = Boolean(pl.robloxUsername && pl.robloxUsername.toLowerCase() !== pl.username.toLowerCase());
    const showDisplay = pl.display.toLowerCase() !== pl.username.toLowerCase() &&
      (!hasDifferentRbx || pl.display.toLowerCase() !== pl.robloxUsername.toLowerCase());
    const knownLower = new Set([
      pl.username.toLowerCase(),
      pl.display.toLowerCase(),
      (pl.robloxUsername || '').toLowerCase(),
    ]);
    const pastNames = [];
    const seenPast = new Set(knownLower);
    const lifetimeSorted = lifetime.entries.slice().sort((x, y) => {
      const tx = TBC.tournaments[x.ti], ty = TBC.tournaments[y.ti];
      return tx.date < ty.date ? 1 : tx.date > ty.date ? -1 : ty.ti - tx.ti;
    });
    for (const e of lifetimeSorted) {
      const p = TBC.tournaments[e.ti].parts[e.pi];
      const ownRaw = (p.rawMembers || []).find(([, memberUid]) => memberUid === uid)?.[0] || '';
      const tok = ownRaw.split(/[\/|(]/)[0].trim();
      if (!tok || /\s/.test(tok) || tok.length < 3) continue;
      const lower = tok.toLowerCase();
      if (seenPast.has(lower)) continue;
      seenPast.add(lower);
      pastNames.push(tok);
    }
    const activeText = a.entries.length
      ? 'active ' + esc(fmtDate(a.first)) + (a.first === a.last ? '' : ' – ' + esc(fmtDate(a.last)))
      : 'no appearances in this selection';
    const profileText = typeof uid === 'number'
      ? '<a href="https://www.roblox.com/users/' + uid + '/profile" target="_blank" rel="noopener">Roblox ↗</a>'
      : 'Roblox account unresolved';
    const compareHref = SITE_ROOT + 'compare/?p=' + encodeURIComponent(pl.route) + (solo ? '&amp;format=1v1' : '');
    const filteredScope = playersState.v === 'tbc2' || playersState.ts !== 'all';
    const ratingTileNote = (summary) => (!solo && filteredScope ? 'Overall · ' : '') +
      (solo ? 'Adjusted peak ' : 'Peak ') + summary.peak + (summary.peakDateLabel ? ' · ' + esc(summary.peakDateLabel) : '');

    const subBits = [];
    if (hasDifferentRbx) subBits.push('Roblox: <span translate="no">' + esc(pl.robloxUsername) + '</span>');
    if (showDisplay) subBits.push('<span translate="no">' + esc(pl.display) + '</span>');
    if (pastNames.length) {
      const shownPast = pastNames.slice(0, 3).map((n) => '<span translate="no">' + esc(n) + '</span>').join(', ');
      subBits.push('also played as ' + shownPast + (pastNames.length > 3 ? ' +' + (pastNames.length - 3) + ' more' : ''));
    }
    subBits.push(activeText, profileText, '<a href="' + compareHref + '">Compare</a>');

    let html = '<header class="page-banner"><div class="crumb"><a href="' + SITE_ROOT + 'players/">Players</a></div>' +
      '<div class="player-head">' +
      '<div class="player-head-main">' +
      avatarHtml(uid, 'large') +
      '<div><div class="player-name-row"><h1 translate="no">' + esc(pl.username) + '</h1>' +
      '<span class="player-header-ranks" id="player-header-ranks" hidden></span></div><div class="p-sub">' +
      subBits.join(' · ') +
      '</div></div></div>' +
      '<div class="player-head-controls">' + scopeFilterHtml(playersState) + '</div>' +
      '</div></header>';

    html += '<div class="kpis" id="player-kpis">' +
      statTile('Wins', num(a.wins.length), 'tournament brackets won', a.wins.length > 0) +
      statTile('Finals record', wlHtml(a.finalWins, a.finalLosses, a.finalNC), num(a.finals) + ' actual finals') +
      statTile('Match record', wlHtml(a.mw, a.ml, a.nc), a.matches ? pct(a.winRate) + ' win rate' : '') +
      statTile('Tournaments', num(a.events), num(a.entries.length) + ' bracket entries') +
      (initialRating ? statTile(ratingLabel, '<span id="player-kpi-elo">' + initialRating.current + '</span>',
        ratingTileNote(initialRating)) : '') +
      '</div>';

    // Single-column uniform-height clickable Tournament history
    const entries = a.entries.slice().sort((x, y) => {
      const tx = TBC.tournaments[x.ti], ty = TBC.tournaments[y.ti];
      return tx.date < ty.date ? 1 : tx.date > ty.date ? -1 : ty.ti - tx.ti;
    });
    const primaryLower = pl.username.toLowerCase();
    let winEntries = 0, finalEntries = 0, videoEntries = 0;
    let history = '';
    for (const e of entries) {
      const t = TBC.tournaments[e.ti];
      const g = TBC.groups[t.groupIdx];
      const p = t.parts[e.pi];
      const isWin = p.isWinner;
      const isFinal = t.finalists.has(e.pi);
      const vidBtns = t.matches
        .filter((m) => m.p1 === e.pi || m.p2 === e.pi)
        .map((m) => {
          const side = m.p1 === e.pi ? 0 : 1;
          const oppSide = side === 0 ? 1 : 0;
          return videoButtonHtml(t, m, side, false) || videoButtonHtml(t, m, oppSide, false);
        }).join('');
      const hasVid = Boolean(vidBtns);
      if (isWin) winEntries += 1;
      if (isFinal) finalEntries += 1;
      if (hasVid) videoEntries += 1;

      const inlineBits = [];
      const ownRaw = (p.rawMembers || []).find(([, memberUid]) => memberUid === uid)?.[0] || '';
      const aliasTok = ownRaw.split(/[\/|(]/)[0].trim();
      if (aliasTok && aliasTok.toLowerCase() !== primaryLower) {
        inlineBits.push('<span class="history-alias" title="Bracket entry: ' + esc(ownRaw) + '">as <span class="history-alias-name" translate="no">' + esc(aliasTok) + '</span></span>');
      }
      const teammates = [...new Set(p.uids.filter((other) => other !== uid))];
      if (teammates.length) {
        if (inlineBits.length) inlineBits.push('<span class="history-sep" aria-hidden="true">·</span>');
        inlineBits.push('<span class="history-with"><span>with</span>' +
          teammates.map((mateUid) => '<span class="entry-ident compact">' + avatarHtml(mateUid, 'tiny') + playerLink(mateUid) + '</span>').join(' &amp; ') +
          '</span>');
      }

      const tags = ['all'];
      if (isWin) tags.push('wins');
      if (isFinal) tags.push('finals');
      if (hasVid) tags.push('videos');

      history += '<article class="history-event' + (showPlayerMatches ? ' expanded' : '') +
        '" data-tags="' + tags.join(' ') + '">' +
        '<div class="history-summary">' +
        '<span class="history-date">' + esc(fmtDate(t.date)) + '</span>' +
        '<div class="history-title-line">' + tournamentLink(t, g.title) +
        '<span class="chip">' + esc(eventBracketChipLabel(g, t)) + '</span>' +
        inlineBits.join('') + '</div>' +
        '<span class="history-videos">' + vidBtns + '</span>' +
        '<span class="history-record">' + wlHtml(p.w, p.l, p.nc) + '</span>' +
        '<span class="history-result">' + resultBadge(t, p) + '</span>' +
        '<button class="history-chevron" type="button" aria-label="Toggle matches" aria-expanded="' + showPlayerMatches + '">▾</button>' +
        '</div>' +
        '<div class="player-matches" data-ti="' + t.ti + '" data-pi="' + e.pi + '"></div>' +
        '</article>';
    }

    const filterBtns = [
      ['all', 'All (' + entries.length + ')'],
      ...(winEntries ? [['wins', 'Wins (' + winEntries + ')']] : []),
      ...(finalEntries ? [['finals', 'Finals (' + finalEntries + ')']] : []),
      ...(videoEntries ? [['videos', 'Videos (' + videoEntries + ')']] : []),
    ];
    if (!filterBtns.some(([k]) => k === playerHistoryFilter)) playerHistoryFilter = 'all';

    html += '<div class="card section history-card"><div class="history-heading">' +
      '<div class="history-heading-left"><h2>Tournament history</h2>' +
      (filterBtns.length > 1 ? '<div class="history-filters">' + filterBtns.map(([key, label]) =>
        '<button type="button" data-history-filter="' + key + '" aria-pressed="' + (playerHistoryFilter === key) + '">' + label + '</button>'
      ).join('') + '</div>' : '') +
      '</div>' +
      (entries.length ? '<button class="btn btn-small" id="player-matches-toggle" type="button" aria-pressed="' + showPlayerMatches + '">' +
        (showPlayerMatches ? 'Collapse all' : 'Expand all') + '</button>' : '') +
      '</div>' + (history
        ? '<div class="history-list">' + history + '</div>'
        : '<p class="mut" style="padding:14px 18px;margin:0;border-top:1px solid var(--hairline)">No tournament entries in this selection.</p>') + '</div>';

    // Teammates + Most-played opponents
    const mates = [...a.mates.entries()].map(([v, m]) => ({ v, ...m }))
      .sort((x, y) => y.n - x.n || y.wins - x.wins).slice(0, 12);
    let matesHtml = '<div class="card"><h2>Teammates</h2>';
    if (mates.length) {
      matesHtml += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Player</th><th class="num">Entries</th><th class="num">Wins</th><th class="num">Team W–L</th></tr></thead><tbody>' +
        mates.map((m) => '<tr><td>' + playerWithAvatar(m.v) + '</td><td class="num">' + m.n + '</td>' +
          '<td class="num">' + (m.wins ? '🏆 ' + m.wins : '–') + '</td><td class="num">' + wlHtml(m.w, m.l, m.nc) + '</td></tr>').join('') +
        '</tbody></table></div>';
    } else {
      matesHtml += '<p class="mut small">No team entries — 1v1 only.</p>';
    }
    matesHtml += '</div>';

    const rivals = [...a.opp.entries()].map(([v, o]) => ({ v, ...o, n: o.w + o.l + o.nc }))
      .sort((x, y) => y.n - x.n || y.w - x.w).slice(0, 12);
    let rivalsHtml = '<div class="card"><h2>Most-played opponents</h2>';
    if (rivals.length) {
      rivalsHtml += '<div class="tbl-wrap"><table class="tbl rivals-table"><thead><tr><th>Opponent</th><th class="num">Played</th><th class="num">Record</th><th class="num">Win %</th><th></th></tr></thead><tbody>' +
        rivals.map((r) => {
          const rivalKey = encodeURIComponent(String(r.v));
          const rivalRoute = TBC.players.get(r.v)?.route || String(r.v);
          const h2hUrl = SITE_ROOT + 'compare/?p=' + encodeURIComponent(pl.route) + ',' + encodeURIComponent(rivalRoute);
          return '<tr><td>' + playerWithAvatar(r.v) + '</td><td class="num">' + r.n + '</td>' +
            '<td class="num">' + wlHtml(r.w, r.l, r.nc) + '</td><td class="num">' + ((r.w + r.l) ? pct(r.w / (r.w + r.l)) : '–') + '</td>' +
            '<td class="num"><span class="rival-actions"><a class="rival-compare" href="' + h2hUrl + '" title="Compare ratings &amp; head-to-head">Compare</a>' +
            '<button class="btn btn-small" type="button" data-rival-toggle="' + rivalKey + '" aria-expanded="false">Matches</button></span></td></tr>' +
            '<tr class="rival-detail" data-rival-detail="' + rivalKey + '" hidden><td colspan="5"><div class="rival-match-content" data-opponent="' + rivalKey + '"></div></td></tr>';
        }).join('') +
        '</tbody></table></div>';
    } else {
      rivalsHtml += '<p class="mut small">No completed matches on record.</p>';
    }
    rivalsHtml += '</div>';

    html += '<div class="grid-2 section">' + matesHtml + rivalsHtml + '</div>';

    html += '<section class="card section" id="player-ranks" hidden></section>';
    // Estimated rating history at the bottom (secondary metric)
    html += '<div class="card section rating-chart-card" id="player-rating-chart">' +
      '<div class="rating-chart-head"><h2>Estimated rating</h2>' +
      '<span class="mut small">Loading rating history…</span></div></div>';

    render('players', pl.username + ' Tournament Record', html, (root) => {
      wireScopeFilter(root, playersState, () => {
        const url = new URL(location.href);
        if (playersState.ts === '1v1') url.searchParams.set('format', '1v1');
        else url.searchParams.delete('format');
        url.searchParams.delete('era');
        window.history.replaceState({}, '', url);
        viewPlayer(uid);
      });
      const toggle = root.querySelector('#player-matches-toggle');
      const list = root.querySelector('.history-list');

      function applyHistoryFilter() {
        root.querySelectorAll('.history-event').forEach((ev) => {
          const tags = (ev.dataset.tags || '').split(' ');
          ev.hidden = !tags.includes(playerHistoryFilter);
        });
        if (showPlayerMatches && list) renderPlayerMatchesBatched(list);
      }

      root.querySelectorAll('[data-history-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playerHistoryFilter = btn.getAttribute('data-history-filter');
          root.querySelectorAll('[data-history-filter]').forEach((b) =>
            b.setAttribute('aria-pressed', String(b === btn)));
          applyHistoryFilter();
        });
      });

      root.querySelectorAll('.history-event').forEach((ev) => {
        const summary = ev.querySelector('.history-summary');
        const chevron = ev.querySelector('.history-chevron');
        const matchesEl = ev.querySelector('.player-matches');
        summary.addEventListener('click', (event) => {
          if (event.target.closest('a, [data-video-open]')) return;
          const opening = !ev.classList.contains('expanded');
          ev.classList.toggle('expanded', opening);
          if (chevron) chevron.setAttribute('aria-expanded', String(opening));
          if (opening && matchesEl) renderPlayerTournamentMatches(matchesEl);
        });
      });

      if (toggle && list) toggle.addEventListener('click', () => {
        showPlayerMatches = !showPlayerMatches;
        root.querySelectorAll('.history-event').forEach((ev) => {
          ev.classList.toggle('expanded', showPlayerMatches);
          const chevron = ev.querySelector('.history-chevron');
          if (chevron) chevron.setAttribute('aria-expanded', String(showPlayerMatches));
        });
        toggle.setAttribute('aria-pressed', String(showPlayerMatches));
        toggle.textContent = showPlayerMatches ? 'Collapse all' : 'Expand all';
        if (showPlayerMatches) renderPlayerMatchesBatched(list);
        else if (playerMatchObserver) {
          playerMatchObserver.disconnect();
          playerMatchObserver = null;
        }
      });

      applyHistoryFilter();

      root.querySelectorAll('[data-rival-toggle]').forEach((button) => {
        button.addEventListener('click', () => {
          const rival = button.getAttribute('data-rival-toggle');
          const detail = root.querySelector('[data-rival-detail="' + rival + '"]');
          const opening = detail.hasAttribute('hidden');
          if (opening) {
            const content = detail.querySelector('.rival-match-content');
            if (!content.dataset.loaded) {
              content.dataset.loaded = 'true';
              replaceAvatarHtml(content, rivalMatchesHtml(a.entries, playerIdFromRoute(rival)));
            }
          }
          detail.toggleAttribute('hidden', !opening);
          button.setAttribute('aria-expanded', String(opening));
          button.textContent = opening ? 'Hide' : 'Matches';
        });
      });

      const headerRanks = root.querySelector('#player-header-ranks');
      Promise.all([loadRatingHistory(false), loadRatingHistory(true)]).then(([overallData, soloData]) => {
        if (!headerRanks.isConnected) return;
        const badges = [['Overall', overallData], ['1v1', soloData]].map(([scope, data]) => {
          const current = currentLadder(data).byPlayer.get(uid);
          const peak = profilePeakRank(playerRankAt(data, uid)?.peak, current);
          return [['Current ' + scope, current?.rank, true], ['Peak ' + scope, peak, false]]
            .map(([caption, rank, isCurrent]) => {
              if (!rank) return '';
              const art = isCurrent
                ? profileCurrentRankBadgeHtml(current, 'rank-badge-profile', caption)
                : rankBadgeHtml(rank, 'rank-badge-profile', caption + ' rank');
              return '<span class="player-rank-badge">' + art +
                '<span class="player-rank-badge-label">' + caption + '</span>' +
                (isCurrent && current.inactive ? '<span class="profile-rank-inactive-label">Inactive</span>' : '') + '</span>';
            }).join('');
        }).join('');
        if (badges) {
          headerRanks.innerHTML = badges;
          headerRanks.hidden = false;
        }
      }).catch(() => {});

      const ratingChart = root.querySelector('#player-rating-chart');
      loadRatingHistory(solo, playersState.v).then((data) => {
        if (!ratingChart.isConnected) return;
        const row = data.rows.get(uid);
        if (!row || row.length < 3) {
          ratingChart.hidden = true;
          return;
        }
        ratingChart.hidden = false;
        ratingChart.innerHTML = playerRatingChartHtml(data, uid);
        wirePlayerRatingChart(ratingChart);
        const summary = ratingSummaryFromHistory(data, uid);
        const ranked = playerRankAt(data, uid);
        const current = currentLadder(data).byPlayer.get(uid);
        const inactive = inactiveEloHtml(current);
        if (summary && ranked) {
          const peak = profilePeakRank(ranked.peak, current);
          const rankPanel = root.querySelector('#player-ranks');
          rankPanel.hidden = false;
          rankPanel.innerHTML = '<div class="section-head"><h2>' + (solo ? '1v1 rank' : 'Overall rank') +
            '</h2><div class="section-links"><a href="' + ranksHref(solo) +
            '">Rank tracker →</a></div></div><dl class="player-rank-stats">' +
            '<div><dt>Current Elo</dt><dd><span class="rank-elo">' + profileCurrentRankBadgeHtml(current) +
            '<strong>' + num(summary.current) + '</strong></span>' +
            (inactive ? '<span class="profile-rank-inactive-label profile-rank-status">Inactive</span>' : '') +
            '</dd></div>' +
            '<div><dt>' + (solo ? ADJUSTED_PEAK_LABEL : 'Peak Elo') + '</dt><dd>' +
            rankEloHtml(summary.peak, peak, 'Peak rank') +
            (summary.lowRatingSample ? '<div>' + lowRatingSampleHtml() + '</div>' : '') + '</dd></div>' +
            '<div><dt>Peak rank held</dt><dd>' + rankDays(peak === ranked.peak ? ranked.peakHeld : 0) + '</dd></div></dl>';
        }
        if (initialRating) {
          root.querySelector('#player-kpi-elo')?.insertAdjacentHTML('afterend', inactive);
        } else {
          const r = summary;
          if (r) {
            const summaryObj = {
              current: r.current,
              currentDateLabel: fmtDate(r.currentDate),
              peak: r.peak,
              peakDateLabel: fmtDate(r.peakDate),
            };
            const kpis = root.querySelector('#player-kpis');
            if (kpis) {
              kpis.insertAdjacentHTML('beforeend',
                statTile(ratingLabel, String(summaryObj.current) + inactive, ratingTileNote(summaryObj)));
            }
          }
        }
      }).catch(() => {
        if (ratingChart.isConnected) {
          ratingChart.innerHTML = '<div class="rating-chart-head"><h2>Estimated rating</h2></div>' +
            '<p class="mut small">Rating history could not be loaded.</p>';
        }
      });
    });
  }

  /* ---------- players index ---------- */

  const playersState = {
    q: '', sort: 'wins', dir: -1, shown: 100, v: 'all', ts: 'all',
    visible: new Set(['wins', 'finals', 'record', 'winrate', 'activity', 'rating', 'peakrating', 'rankheld', 'last']),
    streakPeriod: 'historical', streakType: 'wins', streakContinuous: false,
    year: null, ratingSnapshot: null,
  };

  function scopeFilterHtml(state) {
    return '<select id="fl-ts" aria-label="Team size">' +
      '<option value="all"' + (state.ts === 'all' ? ' selected' : '') + '>All team sizes</option>' +
      '<option value="1v1"' + (state.ts === '1v1' ? ' selected' : '') + '>1v1 only</option>' +
      '</select>';
  }

  function wireScopeFilter(root, state, onChange) {
    root.querySelector('#fl-ts').addEventListener('change', (e) => {
      state.ts = e.target.value;
      state.v = 'all';
      onChange();
    });
  }

  function streakValue(a) {
    if (playersState.streakType === 'entries') {
      return playersState.streakPeriod === 'current' ? a.currentEntryStreak : a.bestEntryStreak;
    }
    if (playersState.streakContinuous) {
      return playersState.streakPeriod === 'current'
        ? a.currentContinuousWinStreak : a.bestContinuousWinStreak;
    }
    return playersState.streakPeriod === 'current' ? a.currentWinStreak : a.bestWinStreak;
  }

  function scopedRatingData() {
    return playersState.ts === '1v1' ? soloHistory(playersState.v) : window.TBC_RATING_HISTORY;
  }

  function ratingSeriesValue(rows, uid, snapshot) {
    if (!rows || snapshot == null) return null;
    const row = rows.get(uid);
    if (!row) return null;
    const offset = snapshot - row[1];
    return offset < 0 || offset >= row.length - 2 ? null : row[offset + 2];
  }

  const PLAYER_COLS = [
    { key: 'name', label: 'Player', get: (a) => playerName(a.uid).toLowerCase(), html: (a) => playerWithAvatar(a.uid), fixed: true },
    { key: 'wins', label: 'Wins', num: true, get: (a) => a.wins.length, html: (a) => (a.wins.length ? '<strong>🏆 ' + a.wins.length + '</strong>' : '<span class="mut">–</span>'), title: 'Default descending sort uses the full tournament ranking hierarchy' },
    { key: 'finals', label: 'Finals', num: true, get: (a) => a.finals * 1e4 + a.finalWins, html: (a) => (a.finals ? wlHtml(a.finalWins, a.finalLosses, a.finalNC) : '<span class="mut">–</span>'), title: 'Actual elimination final record (excludes round-robin second place)' },
    { key: 'conversion', label: 'Final win %', num: true, get: (a) => (a.finalWins + a.finalLosses) ? a.finalWins / (a.finalWins + a.finalLosses) : -1, html: (a) => (a.finalWins + a.finalLosses) ? pct(a.finalWins / (a.finalWins + a.finalLosses)) : '<span class="mut">–</span>' },
    { key: 'record', label: 'Match record', num: true, get: (a) => a.mw * 1e4 - a.ml, html: (a) => wlHtml(a.mw, a.ml, a.nc), title: 'Total completed match wins and losses' },
    { key: 'winrate', label: 'Win %', num: true, get: (a) => a.matches >= 20 ? a.winRate + a.matches / 1e6 : -1, html: (a) => a.matches ? pct(a.winRate) : '<span class="mut">–</span>', title: 'Sorting places players with fewer than 20 matches after qualified players' },
    { key: 'activity', label: 'Entries', num: true, get: (a) => a.entries.length + a.events / 1e4, html: (a) => '<span title="' + num(a.events) + ' tournaments">' + num(a.entries.length) + '</span>', title: 'Total bracket entries (hover for distinct tournaments)' },
    { key: 'streak', label: 'Best streak', num: true, get: streakValue, html: (a) => num(streakValue(a)), title: 'Configured with the streak settings above the table' },
    { key: 'rating', label: 'Current Elo', num: true, title: 'Sample-adjusted Elo and rank at the selected snapshot' },
    { key: 'peakrating', label: 'Peak Elo', num: true, title: 'Highest sample-adjusted Elo and best rank reached by the selected snapshot' },
    { key: 'rankheld', label: 'Peak rank held', num: true, title: 'Total time at the highest tier or the exact best Necrolord or Void place' },
    { key: 'last', label: 'Last seen', num: true, get: (a) => a.last, html: (a) => '<span class="mut small nowrap">' + esc(fmtDate(a.last)) + '</span>' },
  ];

  const PLAYER_RANKING_PRESETS = new Map([
    ['current', 'Current Elo', 'rating', ['rating', 'peakrating', 'rankheld', 'wins', 'record', 'last']],
    ['peak', 'Peak Elo', 'peakrating', ['peakrating', 'rating', 'rankheld', 'wins', 'record']],
    ['rankheld', 'Time at peak rank', 'rankheld', ['rankheld', 'peakrating', 'rating', 'wins', 'record']],
    ['1v1', 'Current 1v1 Elo', 'rating', ['rating', 'peakrating', 'rankheld', 'wins', 'record', 'last']],
    ['1v1-peak', 'Adjusted Peak 1v1 Elo', 'peakrating', ['peakrating', 'rating', 'rankheld', 'wins', 'record']],
    ['1v1-rankheld', 'Time at peak 1v1 rank', 'rankheld', ['rankheld', 'peakrating', 'rating', 'wins', 'record']],
    ['wins', 'All-time tournament wins', 'wins', ['wins', 'finals', 'record', 'winrate', 'activity', 'rating']],
    ['tbc2-wins', 'TBC2 tournament wins', 'wins', ['wins', 'finals', 'record', 'winrate', 'activity', 'rating']],
  ].map(([mode, label, sort, columns]) => [mode, {label, sort, columns}]));

  function viewPlayers(mode = '', year = null, solo = false) {
    const preset = PLAYER_RANKING_PRESETS.get(mode);
    const currentLeaderboard = preset?.sort === 'rating';
    const tbc2 = mode === 'tbc2-wins';
    const teamSize = solo ? '1v1' : 'all';
    const state = preset ? {
      q: playersState.q, sort: preset.sort, dir: -1, shown: 100,
      v: tbc2 ? 'tbc2' : 'all', ts: teamSize,
    } : playersState;
    if (!preset) {
      if (state.year !== year || state.ts !== teamSize) {
        state.ratingSnapshot = null;
        state.shown = 100;
      }
      state.year = year;
      state.ts = teamSize;
      state.v = 'all';
    }
    const adjustedPeak = solo;
    const period = year ? String(year) : '';
    const yearTitle = year ? year + (solo ? ' 1v1' : '') + ' rankings' : '';
    const emptyPeriod = year && !TBC.aggregatesFor('all', teamSize, null, year).size;
    const ratingColumnsVisible = () => !preset && !emptyPeriod && RATING_COLUMNS.some(key => state.visible.has(key));
    const focusSelection = playerBrowseFocus(!preset);
    const html = playersSectionHtml(period || mode, solo, !preset) +
      '<div class="filters player-search">' +
      '<input type="search" id="pl-q" aria-label="Search players" placeholder="Search players…" value="' + esc(state.q) + '">' +
      (preset ? '' : playerBrowseControls(period, solo, true)) +
      '<label class="filter-toggle" id="pl-inactive-filter"><input id="pl-show-inactive" type="checkbox" ' +
      'aria-controls="pl-table" disabled> Show inactive players</label>' +
      '<span class="count" id="pl-count" aria-live="polite"></span></div>' +
      (preset ? '' :
      '<div class="metric-picker" id="pl-options" role="group" aria-labelledby="pl-columns"><span id="pl-columns">Columns</span>' +
      PLAYER_COLS.filter((c) => !c.fixed).map((c) =>
        '<button type="button" data-column="' + c.key + '" aria-pressed="' + state.visible.has(c.key) + '"' +
        '>' + (adjustedPeak && c.key === 'peakrating' ? ADJUSTED_PEAK_LABEL : c.label) + '</button>'
      ).join('') + '</div>' +
      '<div class="streak-config" id="streak-config"' + (state.visible.has('streak') ? '' : ' hidden') + '>' +
      '<span>Streak settings</span>' +
      '<select id="streak-period" aria-label="Streak period">' +
      '<option value="historical"' + (state.streakPeriod === 'historical' ? ' selected' : '') + '>Historical best</option>' +
      '<option value="current"' + (state.streakPeriod === 'current' ? ' selected' : '') + '>Current</option></select>' +
      '<select id="streak-type" aria-label="Streak type">' +
      '<option value="wins"' + (state.streakType === 'wins' ? ' selected' : '') + '>Win streak</option>' +
      '<option value="entries"' + (state.streakType === 'entries' ? ' selected' : '') + '>Entry streak</option></select>' +
      '<label id="streak-continuous-wrap"' + (state.streakType === 'wins' ? '' : ' hidden') + '>' +
      '<input id="streak-continuous" type="checkbox"' + (state.streakContinuous ? ' checked' : '') + '> Continuous tournaments</label></div>' +
      '<div class="rating-config" id="rating-config"' + (ratingColumnsVisible() ? '' : ' hidden') + '>' +
      '<div class="rating-config-head"><span>Statistics snapshot</span><output id="rating-snapshot-label">Loading rating history…</output></div>' +
      '<input id="rating-snapshot" type="range" min="0" max="0" value="0" disabled aria-label="Statistics tournament group"></div>') +
      '<div class="card players-table-card">' +
      (preset ? '<div class="card-head"><h2>' + preset.label + '</h2><span class="mut small" id="pl-context"></span></div>' : '') +
      (year ? '<div class="card-head"><h2>' + yearTitle + '</h2></div>' : '') +
      (preset && RATING_COLUMNS.includes(preset.sort) ? '<p class="players-footnote">' +
        (currentLeaderboard ? ELO_ACTIVITY_RULE + ' When shown, inactive players display their would-be place. ' : '') +
        '<a href="' + SITE_ROOT + 'changes/">How provisional Elo works</a></p>' : '') +
      '<div class="tbl-wrap" id="pl-table"></div>' +
      '<div class="player-list-actions"><button class="btn" id="pl-more">Show more</button>' +
      '<button class="btn" id="pl-all">Show all</button></div>' +
      (preset && preset.sort !== 'wins' ? '' :
        '<p class="players-footnote">Finals only count actual elimination final matches; round-robin second place is excluded. Win % sorting requires 20 completed matches.</p>') +
      '</div>';

    render('players', yearTitle || 'Players & Rankings', html, (root) => {
      if (focusSelection) root.querySelector(focusSelection)?.focus({preventScroll: true});
      const $t = root.querySelector('#pl-table');
      const $count = root.querySelector('#pl-count');
      const $more = root.querySelector('#pl-more');
      const $all = root.querySelector('#pl-all');
      const $search = root.querySelector('#pl-q');
      const $inactiveFilter = root.querySelector('#pl-inactive-filter');
      const $showInactive = root.querySelector('#pl-show-inactive');
      const $streakConfig = root.querySelector('#streak-config');
      const $streakContinuousWrap = root.querySelector('#streak-continuous-wrap');
      const $ratingConfig = root.querySelector('#rating-config');
      const $ratingSlider = root.querySelector('#rating-snapshot');
      const $ratingLabel = root.querySelector('#rating-snapshot-label');
      let ratingDrawTimer = 0;
      let searchTimer;
      let pendingSearchScroll = null;
      let presetData;
      let tableHistory;
      let presetSummaries = new Map();
      let presetRank = new Map();
      const rankingByElo = preset && preset.sort !== 'wins';
      const $context = root.querySelector('#pl-context');
      if (preset) {
        const scope = solo ? '1v1 only · Two-year match half-life'
          : tbc2 ? 'TBC2 era · Main & Huntsman brackets'
          : preset.sort === 'wins' ? 'All formats · Main & Huntsman brackets' : 'All team sizes';
        $context.textContent = rankingByElo ? 'Loading ratings…' : scope;
        loadRatingHistory(solo).then(data => {
          if (!$t.isConnected) return;
          presetData = data;
          const summaries = currentLeaderboard ? currentLadder(data).rows :
            preset.sort === 'peakrating' ? sortedPeakRatings(data) : sortedCurrentRatings(data);
          presetSummaries = new Map(summaries.map(item => [item.uid, item]));
          if (rankingByElo) {
            presetRank = new Map(summaries.map((item, index) => [item.uid, index + 1]));
            const date = fmtDate(data.snapshots.at(-1)?.[1]);
            $context.textContent = date ? (preset.sort === 'peakrating' ? 'Through ' : 'As of ') + date + ' · ' + scope : scope;
          }
          draw();
        }).catch(() => {
          if ($t.isConnected && rankingByElo) $context.textContent = 'Rating history could not be loaded.';
        });
      }

      function updateRatingLabel(data) {
        const snapshot = data.snapshots[state.ratingSnapshot];
        if (!snapshot) return;
        const group = TBC.groups.find((item) => item.id === snapshot[0]);
        $ratingLabel.textContent = fmtDate(snapshot[1]) + ' · Group ' + snapshot[0] +
          (group ? ' · ' + group.title : '');
      }

      function enableRatings() {
        $ratingSlider.disabled = true;
        $ratingLabel.textContent = 'Loading rating history…';
        loadRatingHistory(solo, state.v).then((data) => {
          if (!$ratingConfig.isConnected) return;
          tableHistory = data;
          const first = year ? data.snapshots.findIndex(([, date]) => date.startsWith(period + '-')) : 0;
          const last = year ? data.snapshots.findLastIndex(([, date]) => date.startsWith(period + '-')) : data.snapshots.length - 1;
          if (first < 0 || last < first) {
            state.ratingSnapshot = null;
            $ratingLabel.textContent = 'No Elo snapshots in this period.';
            draw();
            return;
          }
          if (state.ratingSnapshot == null || state.ratingSnapshot < first || state.ratingSnapshot > last) {
            state.ratingSnapshot = last;
          }
          $ratingSlider.min = String(first);
          $ratingSlider.max = String(last);
          $ratingSlider.value = String(state.ratingSnapshot);
          $ratingSlider.disabled = first === last;
          updateRatingLabel(data);
          draw();
        }).catch(() => {
          if ($ratingConfig.isConnected) $ratingLabel.textContent = 'Rating history could not be loaded.';
        });
      }

      function scrollToSearchMatch() {
        if (!pendingSearchScroll) return;
        const row = $t.querySelector('.player-search-match') ||
          (pendingSearchScroll === 'first' && $t.querySelector('tbody tr'));
        if (!row) return;
        pendingSearchScroll = null;
        row.scrollIntoView({block: 'center', inline: 'nearest'});
      }

      function draw() {
        if (!$t.isConnected) return;
        const hasSnapshotControl = ratingColumnsVisible();
        const snapshot = hasSnapshotControl ? tableHistory?.snapshots[state.ratingSnapshot] : null;
        const cutoff = snapshot ? TBC.groups.find(group => group.id === snapshot[0])?.idx : null;
        const records = TBC.aggregatesFor(state.v, state.ts, cutoff, year);
        const all = rankingByElo
          ? [...presetRank.keys()].map(uid => records.get(uid) || {uid, wins: [], mw: 0, last: ''})
          : [...records.values()].filter(a => !tbc2 || a.wins.length > 0);
        const oneVOneAggregates = TBC.aggregatesFor(state.v, '1v1', cutoff, year);
        const q = state.q.trim().toLowerCase();
        const rows = all;
        const columns = preset
          ? ['name', ...preset.columns].map(key => PLAYER_COLS.find(c => c.key === key))
          : PLAYER_COLS.filter(c => c.fixed || state.visible.has(c.key));
        const visibleCols = adjustedPeak ? columns.map(c => c.key === 'peakrating' ? {
          ...c, label:ADJUSTED_PEAK_LABEL, title:'Highest sample-adjusted Elo by the selected snapshot. The badge shows the best historical rank.',
        } : c) : columns;
        const tableRatingData = preset ? presetData : tableHistory;
        const liveSnapshot = tableHistory && !year &&
          (!hasSnapshotControl || state.ratingSnapshot === tableHistory.snapshots.length - 1);
        const liveData = presetData || (liveSnapshot ? tableHistory : null);
        const liveRanks = liveData ? currentLadder(liveData).byPlayer : null;
        const rankedByCurrent = currentLeaderboard || (liveSnapshot && state.sort === 'rating');
        const canFilterInactive = Boolean((currentLeaderboard || liveSnapshot) && liveRanks);
        $showInactive.disabled = !canFilterInactive;
        $inactiveFilter.title = canFilterInactive ? '' : 'Available for current Elo standings';
        const hideInactive = canFilterInactive && !$showInactive.checked;
        const rankFor = uid => preset || state.ratingSnapshot != null
          ? playerRankAt(tableRatingData, uid, preset ? null : state.ratingSnapshot) : null;
        const eloFor = uid => preset ? presetSummaries.get(uid)?.current :
          ratingSeriesValue(tableRatingData?.rows, uid, state.ratingSnapshot);
        const peakFor = uid => preset ? presetSummaries.get(uid)?.peak :
          ratingSeriesValue(tableRatingData?.peaks, uid, state.ratingSnapshot);
        const valueFor = (col, a) => {
          if (col.key === 'rating') return eloFor(a.uid) ?? -Infinity;
          if (col.key === 'peakrating') return peakFor(a.uid) ?? -Infinity;
          if (col.key === 'rankheld') return rankFor(a.uid)?.peakHeld ?? -Infinity;
          return col.get(a);
        };
        const cellHtml = (col, a) => {
          if (col.key === 'rating') {
            const current = liveRanks?.get(a.uid);
            const rank = current?.rank ?? rankFor(a.uid)?.rank;
            return rankEloHtml(eloFor(a.uid), rank, current?.inactive ? 'Would-be current rank' : '', current);
          }
          if (col.key === 'peakrating') {
            const date = preset ? presetSummaries.get(a.uid)?.peakDate :
              tableRatingData?.snapshots[ratingSeriesValue(tableRatingData?.peakDates, a.uid, state.ratingSnapshot)]?.[1];
            const lowSample = preset ? presetSummaries.get(a.uid)?.lowRatingSample :
              hasLowRatingSample(tableRatingData, a.uid, state.ratingSnapshot);
            return rankEloHtml(peakFor(a.uid), rankFor(a.uid)?.peak, adjustedPeak ? 'Best historical rank' : '') +
              (date ? '<div class="metric-sub">' + esc(fmtDate(date)) + '</div>' : '') +
              (lowSample ? '<div>' + lowRatingSampleHtml() + '</div>' : '');
          }
          if (col.key === 'rankheld') return rankDays(rankFor(a.uid)?.peakHeld);
          if (solo && col.key === 'name') return playerWithAvatar(a.uid, '?format=1v1');
          if (preset && !records.has(a.uid) && (col.key === 'record' || col.key === 'last')) return '<span class="mut">–</span>';
          return col.html(a);
        };
        const col = PLAYER_COLS.find((c) => c.key === state.sort) || PLAYER_COLS[1];
        rows.sort((x, y) => {
          if (state.sort === 'wins' && state.dir < 0) {
            return TBC.comparePlayersDefault(x, y, oneVOneAggregates);
          }
          if (rankingByElo && state.sort === preset.sort && state.sort !== 'rankheld' && state.dir < 0) {
            return presetRank.get(x.uid) - presetRank.get(y.uid);
          }
          if (rankedByCurrent && state.sort === 'rating') {
            const a = liveRanks?.get(x.uid), b = liveRanks?.get(y.uid);
            if (a && b) return compareCurrentRatings(a, b, records) * -state.dir;
          }
          const vx = valueFor(col, x), vy = valueFor(col, y);
          const c = vx < vy ? -1 : vx > vy ? 1 : 0;
          return c * state.dir || y.mw - x.mw;
        });
        const ranked = rows.map((player, index) => ({
          player,
          rank: rankedByCurrent ? liveRanks?.get(player.uid)?.rank.place ?? '–' : index + 1,
        }));
        const searchMatches = q ? ranked.filter(({player}) => playerSearchText(player.uid).includes(q)) : ranked;
        const matches = hideInactive
          ? searchMatches.filter(({player}) => !liveRanks?.get(player.uid)?.inactive)
          : searchMatches;
        let found;
        if (q) {
          found = matches.length === 1 ? matches[0] :
            matches.find(({player}) => playerName(player.uid).toLowerCase() === q);
          if (!found) {
            const exact = matches.filter(({player}) => {
              const profile = TBC.players.get(player.uid);
              return profile && playerSearchNames(profile).includes(q);
            });
            if (exact.length === 1) found = exact[0];
          }
        }
        $count.textContent = rankingByElo && !presetRank.size ? '' : num(matches.length) + ' players';
        const limit = Math.max(state.shown, found ? matches.indexOf(found) + 1 : 0);
        const shown = matches.slice(0, limit);
        let s = '<table class="tbl"><thead><tr><th class="rank">#</th>' + visibleCols.map((c) =>
          '<th class="sortable' + (c.num ? ' num' : '') + '"' +
          (state.sort === c.key ? ' aria-sort="' + (state.dir < 0 ? 'descending' : 'ascending') + '"' : '') + (c.title ? ' title="' + esc(c.title) + '"' : '') + '><button type="button" data-k="' + c.key + '">' + c.label +
          (state.sort === c.key ? ' <span class="arrow">' + (state.dir < 0 ? '▼' : '▲') + '</span>' : '') + '</button></th>').join('') +
          '</tr></thead><tbody>';
        shown.forEach((row, index) => {
          const {player, rank} = row;
          s += '<tr' + (row === found ? ' class="player-search-match"' : '') + '><td class="rank">' +
            (preset || rankedByCurrent ? rank : index + 1) + '</td>' + visibleCols.map(c =>
            '<td' + (c.num ? ' class="num"' : '') + '>' + cellHtml(c, player) + '</td>').join('') + '</tr>';
        });
        s += '</tbody></table>';
        if (!shown.length && (q || !rankingByElo || (hideInactive && searchMatches.length))) {
          const message = emptyPeriod ? 'No ' + (solo ? '1v1 ' : '') + 'players recorded in ' + year + '.' :
            hideInactive && searchMatches.length ? 'Turn on Show inactive players to see the inactive ' +
              (q ? 'players that match your search.' : 'players on this leaderboard.') :
            'No players match your search.';
          s += '<p class="players-footnote">' + message + '</p>';
        }
        replaceAvatarHtml($t, s);
        const hasMore = matches.length > limit;
        $more.style.display = hasMore ? '' : 'none';
        $all.style.display = hasMore ? '' : 'none';
        $t.querySelectorAll('th.sortable button').forEach((button) => {
          button.addEventListener('click', () => {
            const k = button.getAttribute('data-k');
            if (state.sort === k) state.dir *= -1;
            else { state.sort = k; state.dir = k === 'name' ? 1 : -1; }
            state.shown = 100;
            draw();
          });
        });
        scrollToSearchMatch();
      }
      $search.addEventListener('input', (event) => {
        clearTimeout(searchTimer);
        pendingSearchScroll = null;
        state.q = playersState.q = $search.value;
        state.shown = 100;
        draw();
        if (event.isComposing || !state.q.trim()) return;
        searchTimer = setTimeout(() => {
          if (!$search.isConnected) return;
          pendingSearchScroll = 'match';
          scrollToSearchMatch();
        }, 300);
      });
      $search.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing || !state.q.trim()) return;
        event.preventDefault();
        clearTimeout(searchTimer);
        pendingSearchScroll = 'first';
        scrollToSearchMatch();
      });
      $showInactive.addEventListener('change', () => {
        clearTimeout(searchTimer);
        pendingSearchScroll = $showInactive.checked && state.q.trim() ? 'match' : null;
        state.shown = 100;
        draw();
      });
      $more.addEventListener('click', () => { state.shown += 200; draw(); });
      $all.addEventListener('click', () => { state.shown = Number.MAX_SAFE_INTEGER; draw(); });
      draw();
      if (preset) return;
      root.querySelector('#streak-period').addEventListener('change', (e) => {
        state.streakPeriod = e.target.value;
        state.shown = 100;
        draw();
      });
      root.querySelector('#streak-type').addEventListener('change', (e) => {
        state.streakType = e.target.value;
        $streakContinuousWrap.hidden = state.streakType !== 'wins';
        state.shown = 100;
        draw();
      });
      root.querySelector('#streak-continuous').addEventListener('change', (e) => {
        state.streakContinuous = e.target.checked;
        state.shown = 100;
        draw();
      });
      $ratingSlider.addEventListener('input', (e) => {
        state.ratingSnapshot = Number(e.target.value);
        if (tableHistory) updateRatingLabel(tableHistory);
        clearTimeout(ratingDrawTimer);
        ratingDrawTimer = setTimeout(draw, 35);
      });
      $ratingSlider.addEventListener('change', () => {
        clearTimeout(ratingDrawTimer);
        draw();
      });
      root.querySelectorAll('[data-column]').forEach((button) => {
        button.addEventListener('click', () => {
          const key = button.getAttribute('data-column');
          if (state.visible.has(key)) {
            state.visible.delete(key);
            if (state.sort === key) { state.sort = 'wins'; state.dir = -1; }
          } else {
            state.visible.add(key);
          }
          button.setAttribute('aria-pressed', String(state.visible.has(key)));
          if (key === 'streak') $streakConfig.hidden = !state.visible.has('streak');
          if (RATING_COLUMNS.includes(key)) {
            $ratingConfig.hidden = !ratingColumnsVisible();
            if (ratingColumnsVisible() && !tableHistory) enableRatings();
          }
          draw();
        });
      });
      if (!year || ratingColumnsVisible()) enableRatings();
    });
  }

  /* ---------- rating comparison ---------- */

  const comparePlayers = [];
  const compareColors = ['#3988e8', '#e67538', '#2da879', '#b47be8', '#df5d92', '#b39a25', '#28a5b5', '#d86464'];

  function compareColor(index) {
    return compareColors[index] || 'hsl(' + ((index * 137.508) % 360).toFixed(1) + ', 65%, 55%)';
  }

  function comparisonChartHtml(data, players = comparePlayers, selection = null) {
    const series = players.map((uid, index) => {
      const row = data.rows.get(uid);
      const color = compareColor(selection ? selection.slots.get(uid) : index);
      const points = row ? row.slice(2).map((value, offset) => {
        const snapshot = data.snapshots[row[1] + offset];
        return snapshot ? { value, snapshot, time: Date.parse(snapshot[1] + 'T00:00:00Z') } : null;
      }).filter(Boolean) : [];
      return { uid, color, points };
    });
    const allPoints = series.flatMap((item) => item.points);
    if (!allPoints.length) return '<p class="mut">Add players to compare their estimated rating histories.</p>';

    const width = 900, height = 270;
    const left = 54, right = 18, top = 18, bottom = 38;
    const plotWidth = width - left - right, plotHeight = height - top - bottom;
    const minimum = allPoints.reduce((value, point) => Math.min(value, point.value), Infinity);
    const maximum = allPoints.reduce((value, point) => Math.max(value, point.value), -Infinity);
    const padding = Math.max(25, (maximum - minimum) * 0.12);
    const yMin = Math.floor((minimum - padding) / 50) * 50;
    const yMax = Math.ceil((maximum + padding) / 50) * 50;
    const timeMin = selection ? selection.times[0] : allPoints.reduce((value, point) => Math.min(value, point.time), Infinity);
    const timeMax = selection ? selection.times.at(-1) : allPoints.reduce((value, point) => Math.max(value, point.time), -Infinity);
    const x = (time) => left + (timeMin === timeMax ? plotWidth / 2 :
      (time - timeMin) * plotWidth / (timeMax - timeMin));
    const y = (value) => top + (yMax - value) * plotHeight / (yMax - yMin);
    let grid = '';
    for (let index = 0; index <= 4; index++) {
      const yy = top + index * plotHeight / 4;
      grid += '<line class="rating-grid-line" x1="' + left + '" y1="' + yy + '" x2="' +
        (width - right) + '" y2="' + yy + '"></line><text class="rating-axis-label" x="' +
        (left - 9) + '" y="' + (yy + 4) + '" text-anchor="end">' +
        Math.round(yMax - index * (yMax - yMin) / 4) + '</text>';
    }
    const firstYear = new Date(timeMin).getUTCFullYear();
    const lastYear = new Date(timeMax).getUTCFullYear();
    for (let year = firstYear; year <= lastYear; year++) {
      const time = year === firstYear ? timeMin : Date.parse(year + '-01-01T00:00:00Z');
      const xx = x(time);
      grid += '<line class="rating-grid-line vertical" x1="' + xx + '" y1="' + top + '" x2="' +
        xx + '" y2="' + (height - bottom) + '"></line><text class="rating-axis-label" x="' +
        xx + '" y="' + (height - 13) + '" text-anchor="middle">' + year + '</text>';
    }
    const groups = new Map(TBC.groups.map((group) => [group.id, group]));
    const lines = series.map(({ uid, color, points }) => {
      if (!points.length) return '';
      const path = points.map((point, index) => (index ? 'L' : 'M') +
        x(point.time).toFixed(2) + ' ' + y(point.value).toFixed(2)).join(' ');
      const playedGroups = (data.solo ? ONE_V_ONE_AGG : TBC.agg).get(uid)?.groupsSet || new Set();
      const circles = points.map((point) => {
        const group = groups.get(point.snapshot[0]);
        const played = group ? playedGroups.has(group.idx) : false;
        return '<circle class="rating-point ' + (played ? 'played' : 'not-played') +
          '" style="--series-color:' + color + '" data-rating-point data-player="' + esc(playerName(uid)) +
          '" data-x="' + x(point.time) + '" data-y="' + y(point.value) + '" data-rating="' + point.value +
          '" data-group="' + esc('Group ' + point.snapshot[0] + (group ? ' · ' + group.title : '')) +
          '" data-date="' + esc(fmtDate(point.snapshot[1])) + '" data-played="' + played +
          '" cx="' + x(point.time) + '" cy="' + y(point.value) + '" r="2.5"></circle>';
      }).join('');
      const last = points[points.length - 1];
      return '<path class="rating-line" style="stroke:' + color + '" d="' + path + '"><title>' +
        esc(playerName(uid)) + '</title></path>' + circles + '<circle cx="' + x(last.time) +
        '" cy="' + y(last.value) + '" r="3" fill="' + color + '"></circle>';
    }).join('');
    const title = selection ? 'Rating histories of the top players at the selected date' : 'Compared players’ estimated rating histories';
    const selectedX = selection ? x(selection.times[selection.index]) : 0;
    const marker = selection ? '<line class="best-date-marker" x1="' + selectedX + '" x2="' + selectedX +
      '" y1="' + top + '" y2="' + (height-bottom) + '"></line>' : '';
    return '<div class="rating-chart-scroll"><div class="rating-chart-stage"><svg class="rating-chart" ' +
      'viewBox="0 0 900 270" role="img" aria-label="' + title + '">' +
      '<title>' + title + '</title>' + grid + lines + marker +
      '<rect class="rating-hit-area" data-rating-hit x="' + left + '" y="' + top + '" width="' + plotWidth +
      '" height="' + plotHeight + '"></rect></svg><div class="rating-tooltip" data-rating-tooltip hidden>' +
      '<strong></strong><span></span><small></small></div></div></div>' +
      '<p class="rating-chart-note">Estimated skill rating after each tournament group · ' +
      (data.solo ? '1v1 only' : 'all team sizes') + '. ' + (selection ?
        'Click a date to select its top 20. Hover over a line to see the player and Elo.' :
        'Hover over a line to inspect a player’s rating and event; filled points indicate participation.') + '</p>';
  }

  function syncCompareUrl() {
    const routes = comparePlayers
      .map((uid) => TBC.players.get(uid)?.route || String(uid))
      .filter(Boolean);
    const params = [];
    if (routes.length) params.push('p=' + routes.map(encodeURIComponent).join(','));
    if (new URLSearchParams(location.search).get('format') === '1v1') params.push('format=1v1');
    const nextUrl = SITE_ROOT + 'compare/' + (params.length ? '?' + params.join('&') : '');
    if (location.pathname + location.search !== nextUrl) {
      history.replaceState({}, '', nextUrl);
    }
  }

  function loadCompareFromUrl() {
    const param = new URLSearchParams(location.search).get('p');
    if (!param) return;
    const parsed = [];
    for (const raw of param.split(',')) {
      const uid = playerIdFromRoute(raw.trim());
      if (uid != null && TBC.players.has(uid) && !parsed.includes(uid)) parsed.push(uid);
    }
    if (parsed.length) {
      comparePlayers.length = 0;
      comparePlayers.push(...parsed);
    }
  }

  function headToHeadCardHtml(uidA, uidB, records) {
    const aggA = records.get(uidA);
    if (!aggA) return '';
    const opp = aggA.opp.get(uidB);
    const mate = aggA.mates.get(uidB);
    const matches = matchesAgainstPlayer(aggA.entries, uidB);
    if (!opp && !mate) {
      return '<div class="card section"><h2>Head-to-head</h2><p class="mut small">' +
        esc(playerName(uidA)) + ' and ' + esc(playerName(uidB)) + ' have no recorded matchup or shared team in this selection.</p></div>';
    }
    const summaryBits = [];
    if (opp) {
      summaryBits.push('<span class="h2h-score">' + playerWithAvatar(uidA) + ' ' + wlHtml(opp.w, opp.l, opp.nc) + ' ' + playerWithAvatar(uidB) + '</span>');
    }
    if (mate) {
      summaryBits.push('<span class="mut small">As teammates: ' + mate.n + (mate.n === 1 ? ' entry' : ' entries') +
        (mate.wins ? ' · 🏆 ' + mate.wins : '') + ' · ' + wlHtml(mate.w, mate.l, mate.nc) + '</span>');
    }
    return '<div class="card section"><h2>Head-to-head</h2>' +
      '<div class="h2h-summary">' + summaryBits.join('') + '</div>' +
      (matches.length ? rivalMatchesHtml(aggA.entries, uidB) : '') +
      '</div>';
  }

  function compareStatsCardHtml(data, records) {
    if (comparePlayers.length < 2) return '';
    const rows = comparePlayers.map((uid, index) => {
      const a = records.get(uid);
      const r = data ? ratingSummaryFromHistory(data, uid) : null;
      const span = a?.entries.length
        ? fmtDate(a.first).slice(-4) + (a.first.slice(0, 4) === a.last.slice(0, 4) ? '' : '–' + a.last.slice(0, 4))
        : '–';
      return '<tr><td><span class="compare-name-cell"><span class="compare-color" style="background:' +
        compareColor(index) + '"></span>' + playerWithAvatar(uid) + '</span></td>' +
        '<td class="num"><strong>' + (a?.wins.length ? '🏆 ' + a.wins.length : '–') + '</strong></td>' +
        '<td class="num">' + (a?.finals ? wlHtml(a.finalWins, a.finalLosses, a.finalNC) : '<span class="mut">–</span>') + '</td>' +
        '<td class="num">' + (a ? wlHtml(a.mw, a.ml, a.nc) : '–') + '</td>' +
        '<td class="num">' + (a?.matches ? pct(a.winRate) : '<span class="mut">–</span>') + '</td>' +
        '<td class="num">' + (a ? num(a.entries.length) : '–') + '</td>' +
        '<td class="num"><strong>' + (r ? r.current : '–') + '</strong></td>' +
        '<td class="num">' + (r ? r.peak : '–') +
        (r?.lowRatingSample ? '<div>' + lowRatingSampleHtml() + '</div>' : '') + '</td>' +
        '<td class="mut small nowrap">' + esc(span) + '</td></tr>';
    }).join('');
    return '<div class="card section"><div class="card-head"><h2>Overview</h2><span class="mut small">' +
      (records === ONE_V_ONE_AGG ? '1v1 career stats' : 'All-time career stats') + '</span></div>' +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Player</th><th class="num">Wins</th><th class="num">Finals</th>' +
      '<th class="num">Match record</th><th class="num">Win %</th><th class="num">Entries</th><th class="num">Rating</th>' +
      '<th class="num">' + (data?.solo ? ADJUSTED_PEAK_LABEL : 'Peak') + '</th><th>Active</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function viewCompare() {
    loadCompareFromUrl();
    const solo = new URLSearchParams(location.search).get('format') === '1v1';
    const records = solo ? ONE_V_ONE_AGG : TBC.agg;
    render('compare', 'Compare players', pageHeading('Compare players') +
      '<div class="card compare-controls"><label>Ratings <select id="compare-format"><option>All team sizes</option>' +
      '<option value="1v1"' + (solo ? ' selected' : '') + '>1v1 only</option></select></label>' + playerPickerHtml('compare-player', 'Add player') +
      '<div id="compare-list" class="compare-list"></div></div>' +
      '<div id="compare-stats"></div>' +
      '<div class="card section rating-chart-card compare-chart" id="compare-chart"><p class="mut">Loading rating history…</p></div>' +
      '<div id="compare-h2h"></div>',
    (root) => {
      const list = root.querySelector('#compare-list');
      const stats = root.querySelector('#compare-stats');
      const chart = root.querySelector('#compare-chart');
      const h2h = root.querySelector('#compare-h2h');
      root.querySelector('#compare-format').onchange = e => {
        const url = new URL(location.href);
        if (e.target.value === '1v1') url.searchParams.set('format', '1v1');
        else url.searchParams.delete('format');
        navigate(url.href);
      };
      let data = null;
      function draw() {
        syncCompareUrl();
        replaceAvatarHtml(list, comparePlayers.map((uid, index) => {
          const row = data?.rows.get(uid);
          const current = row ? row[row.length - 1] : null;
          return '<div class="compare-player"><span class="compare-color" style="background:' +
            compareColor(index) + '"></span>' + playerWithAvatar(uid) +
            '<span class="compare-rating">' + (current == null ? (data ? 'No rating history' : '') : 'Rating ' + current) +
            '</span><button type="button" class="compare-remove" data-compare-remove="' + index +
            '" aria-label="Remove ' + esc(playerName(uid)) + '">Remove</button></div>';
        }).join(''));
        list.querySelectorAll('[data-compare-remove]').forEach((button) => {
          button.addEventListener('click', () => {
            comparePlayers.splice(Number(button.dataset.compareRemove), 1);
            draw();
          });
        });
        replaceAvatarHtml(stats, compareStatsCardHtml(data, records));
        if (data) {
          chart.innerHTML = comparisonChartHtml(data);
          wirePlayerRatingChart(chart);
        }
        replaceAvatarHtml(h2h, comparePlayers.length === 2
          ? headToHeadCardHtml(comparePlayers[0], comparePlayers[1], records)
          : '');
      }
      const picker = wirePlayerPicker(root, 'compare-player', () => new Set(comparePlayers), (uid) => {
        comparePlayers.push(uid);
        picker.clear();
        draw();
      });
      draw();
      loadRatingHistory(solo).then((history) => {
        if (!chart.isConnected) return;
        data = history;
        draw();
      }).catch(() => {
        if (chart.isConnected) chart.innerHTML = '<p class="mut">Rating history could not be loaded. Reload the page to try again.</p>';
      });
    });
  }

  /* ---------- player autocomplete ---------- */

  function playerSearchNames(p) {
    return [...new Set(
      [p.username, p.robloxUsername, p.display, ...(entryNamesByPlayer.get(p.id) || [])]
        .filter(Boolean)
        .map((s) => s.toLowerCase())
    )];
  }

  function playerMatchScore(names, q) {
    let best = 99;
    for (const name of names) {
      if (name === q) return 0;
      if (name.startsWith(q)) { best = Math.min(best, 1); continue; }
      const parts = name.split(/[\s/_-]+/);
      if (parts.some((tok) => tok === q)) { best = Math.min(best, 1); continue; }
      if (parts.some((tok) => tok.startsWith(q))) { best = Math.min(best, 2); continue; }
      if (name.includes(q)) best = Math.min(best, 3);
    }
    return best === 99 ? -1 : best;
  }

  function playerProminenceCompare(a, b) {
    const aggA = TBC.agg.get(a.id);
    const aggB = TBC.agg.get(b.id);
    return (aggB?.wins.length || 0) - (aggA?.wins.length || 0) ||
      (aggB?.entries.length || 0) - (aggA?.entries.length || 0) ||
      (aggB?.mw || 0) - (aggA?.mw || 0) ||
      a.username.length - b.username.length ||
      a.username.localeCompare(b.username, undefined, { sensitivity: 'base' });
  }

  function playerPickerMatches(query, excluded) {
    const value = query.trim().toLowerCase();
    if (value.length < 2) return [];
    return searchIdx.players.map((entry) => ({
      player: entry.p,
      score: playerMatchScore(entry.names, value),
    })).filter((item) => item.score >= 0 && !excluded.has(item.player.id))
      .sort((left, right) => left.score - right.score || playerProminenceCompare(left.player, right.player))
      .slice(0, 8)
      .map((item) => item.player);
  }

  function playerPickerHtml(id, label) {
    return '<label class="player-picker"><span class="player-picker-label">' + esc(label) + '</span>' +
      '<input id="' + id + '" type="search" placeholder="Search players…" autocomplete="off" spellcheck="false" ' +
      'role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '-results">' +
      '<div class="player-picker-results" id="' + id + '-results" role="listbox"></div></label>';
  }

  function wirePlayerPicker(root, id, excludedPlayers, onSelect) {
    const input = root.querySelector('#' + id);
    const results = root.querySelector('#' + id + '-results');
    let matches = [];
    let selectedIndex = -1;

    function close() {
      results.classList.remove('open');
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      selectedIndex = -1;
    }

    function choose(index) {
      const player = matches[index];
      if (!player) return;
      input.value = player.username;
      close();
      onSelect(player.id);
    }

    function draw() {
      matches = playerPickerMatches(input.value, excludedPlayers());
      selectedIndex = -1;
      if (input.value.trim().length < 2) {
        close();
        return;
      }
      const query = input.value.trim().toLowerCase();
      const html = matches.map((player, index) => {
        const alias = player.display.toLowerCase() !== player.username.toLowerCase() ? player.display : '';
        const currentNames = (player.username + ' ' + player.display).toLowerCase();
        const entryMatch = !currentNames.includes(query) ? matchingEntryName(player.id, query) : null;
        const detail = entryMatch
          ? 'entered as <span translate="no">' + esc(entryMatch) + '</span>'
          : alias ? '<span translate="no">' + esc(alias) + '</span>' : '';
        return '<button type="button" data-picker-index="' + index + '" role="option" id="' + id + '-option-' + index + '" ' +
          'aria-selected="false">' + avatarHtml(player.id) + '<span><strong translate="no">' + esc(player.username) +
          '</strong>' + (detail ? '<span class="sr-sub">' + detail + '</span>' : '') + '</span></button>';
      }).join('');
      replaceAvatarHtml(results, html || '<div class="sr-empty">No available players.</div>');
      results.classList.add('open');
      input.setAttribute('aria-expanded', 'true');
    }

    input.addEventListener('input', draw);
    input.addEventListener('focus', draw);
    input.addEventListener('blur', () => setTimeout(close));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { close(); input.blur(); return; }
      if (!matches.length) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        selectedIndex = event.key === 'ArrowDown'
          ? (selectedIndex + 1) % matches.length
          : (selectedIndex - 1 + matches.length) % matches.length;
        results.querySelectorAll('[role="option"]').forEach((option, index) => {
          const selected = index === selectedIndex;
          option.classList.toggle('sel', selected);
          option.setAttribute('aria-selected', String(selected));
        });
        input.setAttribute('aria-activedescendant', id + '-option-' + selectedIndex);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        choose(selectedIndex >= 0 ? selectedIndex : 0);
      }
    });
    results.addEventListener('mousedown', (event) => event.preventDefault());
    results.addEventListener('click', (event) => {
      const button = event.target.closest('[data-picker-index]');
      if (button) choose(Number(button.dataset.pickerIndex));
    });
    return {
      clear() { input.value = ''; close(); input.focus(); },
    };
  }

  /* ---------- videos ---------- */

  const videosState = { q: '', year: '', ts: '', sort: 'newest' };

  function availableVideoPovs() {
    const result = [];
    for (const t of TBC.tournaments) {
      for (const m of t.matches) {
        const winSide = m.w === m.p1 ? 0 : m.w === m.p2 ? 1 : -1;
        const sides = [0, 1].filter((side) => videosForSide(m, side).length);
        sides.sort((a, b) => (a === winSide ? -1 : b === winSide ? 1 : a - b));
        for (const side of sides) {
          const videos = videosForSide(m, side);
          result.push({ t, m, side, videos, isWinner: side === winSide });
        }
      }
    }
    return result.sort((a, b) =>
      b.t.date.localeCompare(a.t.date) || b.t.ti - a.t.ti || b.m.key - a.m.key ||
      (a.isWinner === b.isWinner ? 0 : a.isWinner ? -1 : 1));
  }

  function videoCardHtml(item) {
    const { t, m, side, videos, isWinner } = item;
    const g = TBC.groups[t.groupIdx];
    const pi = side === 0 ? m.p1 : m.p2;
    const oppPi = side === 0 ? m.p2 : m.p1;
    const yt = videos[0]?.[0] ? youtubeVideoSource(videos[0][0]) : null;
    const chip = eventBracketChipLabel(g, t);
    const round = matchRoundName(t, m);
    const sessionLabel = t.session && t.session !== 'unknown' ? 'Session ' + t.session : '';
    const huntsLabel = t.bracketKind === 'hunts-bracket' ? 'Hunts bracket' : '';
    const metaParts = [fmtDate(t.date), sessionLabel, huntsLabel, round].filter(Boolean);
    const roleTag = (m.w >= 0 ? (isWinner ? '🏆 Winner POV' : '🥈 Finalist POV') : 'POV') +
      (videos.length > 1 ? ' · ' + videos.length + ' parts' : '');

    const povName = pi >= 0 ? eventEntryHtml(t.parts[pi]) : '<span class="mut">TBD</span>';
    const oppHtml = oppPi >= 0
      ? '<div class="vg-opp"><span class="mut">vs.</span>' +
        (oppPi === m.w ? '<span class="eb-cup" title="Match winner">🏆</span>' : '') +
        eventEntryHtml(t.parts[oppPi]) + '</div>'
      : '';

    const thumbHtml = yt
      ? '<button class="vg-thumb" type="button" data-video-open ' +
        'data-video-tournament="' + esc(t.slug) + '" data-video-match="' + m.key + '" data-video-side="' + side + '" ' +
        'aria-label="Play ' + esc(g.title + ' ' + chip + ' ' + round) + ' POV">' +
        '<img src="https://i.ytimg.com/vi/' + esc(yt.id) + '/mqdefault.jpg" alt="' + esc(g.title + ' ' + round) + '" loading="lazy">' +
        '<span class="video-thumb-tag">' + esc(chip) + '</span>' +
        '<span class="video-thumb-povs">' + esc(roleTag) + '</span>' +
        '<span class="video-thumb-play" aria-hidden="true">▶</span>' +
        '</button>'
      : '';

    return '<article class="video-card">' + thumbHtml +
      '<div class="vg-body">' +
      '<div class="video-card-meta">' + esc(metaParts.join(' · ')) + videoEloSlot(t, m) + '</div>' +
      '<h2 class="vg-title">' + tournamentLink(t, g.title) + '</h2>' +
      '<div class="vg-pov-who">' + povName + '</div>' +
      oppHtml +
      '</div></article>';
  }

  function viewVideos() {
    const all = availableVideoPovs();
    const years = [...new Set(all.map(({ t }) => t.year))].sort((a, b) => b - a);
    const sizes = [...new Set(all.map(({ t }) => t.teamSize))].filter((s) => s !== 'unknown').sort();
    const html = pageHeading('Match videos') +
      '<div class="filters">' +
      '<input type="search" id="video-q" placeholder="Filter by player or tournament…" value="' + esc(videosState.q) + '">' +
      '<select id="video-year"><option value="">All years</option>' +
      years.map((y) => '<option value="' + y + '"' + (videosState.year === String(y) ? ' selected' : '') + '>' + y + '</option>').join('') +
      '</select>' +
      '<select id="video-ts"><option value="">All team sizes</option>' +
      sizes.map((s) => '<option value="' + s + '"' + (videosState.ts === s ? ' selected' : '') + '>' + s + '</option>').join('') +
      '</select>' +
      eloSortHtml('video-sort', 'average Elo', videosState.sort) +
      '<span class="count" id="video-count"></span></div>' +
      '<div class="video-grid" id="video-list"></div>';

    render('videos', 'Match Videos', html, (root) => {
      const $list = root.querySelector('#video-list');
      const $count = root.querySelector('#video-count');
      function apply() {
        const q = videosState.q.trim().toLowerCase();
        const rows = all.filter(({ t, m }) => {
          if (videosState.year && String(t.year) !== videosState.year) return false;
          if (videosState.ts && t.teamSize !== videosState.ts) return false;
          if (!q) return true;
          const g = TBC.groups[t.groupIdx];
          const playerTerms = [m.p1, m.p2]
            .filter((pi) => pi >= 0)
            .flatMap((pi) => {
              const part = t.parts[pi];
              return [part.name, ...part.uids.map(playerSearchText)];
            })
            .join(' ');
          return (g.title + ' ' + t.title + ' ' + t.slug + ' ' + playerTerms).toLowerCase().includes(q);
        });
        sortByEventElo(rows, videosState.sort, ({t, m}) => eventElo.matches.get(matchEloKey(t, m))?.elo);
        const totalVids = rows.reduce((s, r) => s + r.videos.length, 0);
        $count.textContent = rows.length + (rows.length === 1 ? ' POV' : ' POVs') +
          (totalVids !== rows.length ? ' · ' + totalVids + ' videos' : '');
        replaceAvatarHtml($list, rows.map(videoCardHtml).join('') ||
          '<div class="card"><p class="mut">No videos match those filters.</p></div>');
        showEventElo($list);
      }
      root.querySelector('#video-q').addEventListener('input', (e) => { videosState.q = e.target.value; apply(); });
      root.querySelector('#video-year').addEventListener('change', (e) => { videosState.year = e.target.value; apply(); });
      root.querySelector('#video-ts').addEventListener('change', (e) => { videosState.ts = e.target.value; apply(); });
      wireEloListSort(root.querySelector('#video-sort'), $list, videosState, apply);
    });
  }

  /* ---------- archive changes ---------- */

  const ORIGINAL_ARCHIVE = 'https://kan18.github.io/tbstuff/tournaments/';
  const ORIGINAL_DATA = 'https://github.com/Kan18/tbstuff/blob/41cecc68273dcb8311913d6759445b5be96401fc/tournaments/data.js';
  const ARCHIVE_CHANGES = [
    {
      slug: '2026-06-06-drafting-wars-2v2-session-b',
      original: ['The result note withheld the title. The recorded final shows ghutzy and eccopaw defeating Newie and Vova1334 1–0.'],
      edited: ['The title goes to ghutzy and eccopaw. The recorded matches and final score stay the same.'],
      reason: 'The site owner requested that the recorded final decide the title on this site. Kan18’s original bracket documents the tournament ruling.',
    },
    {
      slug: '2024-03-30-rng-fest-1v1-session-b',
      original: ['The entry was credited to Deathsized08/Cia.', 'The semifinal against oryx654 and the final slot against Wither_Starr had no recorded winner.'],
      edited: ['The Cia entry is credited to whyuoj.', 'Match 51 is a semifinal win by forfeit over oryx654. Match 53 lists whyuoj and Wither_Starr as the finalists and counts as a no contest. The original tournament award to TastyAstral and Wither_Starr stays in place.'],
      reason: 'whyuoj reported playing as Cia, advancing when oryx654 forfeited, and being disqualified in the final. The no contest adds no win or loss.',
    },
    {
      slug: '2024-03-30-rng-fest-1v1-session-a',
      original: ['The entry was credited to Sernik. Sernik won the quarterfinal and lost the semifinal to Keybird 0–1.'],
      edited: ['The Sernik entry and quarterfinal win are credited to whyuoj. Match 29, the semifinal against Keybird, counts as a no contest. Keybird still advances to the final.'],
      reason: 'whyuoj reported playing as Sernik and clarified that the disqualification applied to the semifinal after a quarterfinal win.',
    },
    {
      slug: '2024-03-09-pairs-2v2-session-b',
      original: ['Sernik and Ali received the title by an admin decision after the final was canceled.'],
      edited: ['The same entry and title are credited to whyuoj and Ali. The match results and admin decision are carried over.'],
      reason: 'whyuoj reported playing under the Sernik entry with Ali. The edit reassigns the entry to whyuoj.',
    },
    {
      slug: '2024-01-06-champions-tournament-1v1-session-a',
      original: ['FloppyF1sh defeated TastyAstral 2–1 in Round 2, Match 3, and received the tournament title.'],
      edited: ['The match is recorded as a TastyAstral win. The game score is unknown. TastyAstral, FloppyF1sh, and aimless each finish 2–1, and FloppyF1sh remains the listed champion.'],
      reason: 'The site owner says TastyAstral won the original match, was required to replay it without a clear explanation, and lost the rematch. Because the site owner considers the rematch unfair, this archive credits TastyAstral with the original win.',
    },
    {
      slug: '2022-12-17-hunters-and-gatherers-2v2-session-b',
      original: ['Sammy and DanielGFX were eliminated by R_man711 and FL1PMODES in the semifinal. pyki and toasting_poptart beat R_man711 and FL1PMODES in the final.'],
      edited: ['The Sammy entry is credited to whyuoj. In matches 22 and 23, whyuoj and DanielGFX win the semifinal, then beat pyki and toasting_poptart for the title. Both revised scores are unknown.'],
      reason: 'whyuoj reported playing under the Sammy entry and winning the final before the bracket was revised after the alternate account was identified.',
    },
  ];

  function viewChanges() {
    const paragraphs = entries => entries.map(entry => '<p>' + esc(entry) + '</p>').join('');
    const cards = ARCHIVE_CHANGES.map(({slug, original, edited, reason}) => {
      const tournament = TBC.bySlug.get(slug);
      const originalHref = ORIGINAL_ARCHIVE + 't/' + encodeURIComponent(slug) + '/';
      return '<article class="card archive-change">' +
        '<header class="archive-change-head"><h2>' + esc(tournament.title) + '</h2>' +
        '<time datetime="' + esc(tournament.date) + '">' + esc(fmtDate(tournament.date)) + '</time></header>' +
        '<div class="archive-change-results">' +
        '<div><h3>Kan18 archive</h3>' + paragraphs(original) + '</div>' +
        '<div><h3>This site</h3>' + paragraphs(edited) + '</div></div>' +
        '<h3>Reason for the edit</h3>' + paragraphs([reason]) +
        '<div class="section-links"><a href="' + tournamentHref(tournament) + '">This site’s bracket</a>' +
        '<a href="' + originalHref + '">Kan18’s bracket ↗</a></div></article>';
    }).join('');

    render('changes', 'Archive Changes',
      pageHeading('Archive changes', '<p class="lede">This copy differs from Kan18’s published tournament data in ' +
      num(ARCHIVE_CHANGES.length) + ' brackets. The entries below show what changed and record the reason given for each local edit. ' +
      '<a href="' + ORIGINAL_DATA + '">View the source data on GitHub ↗</a></p>') +
      '<section class="card"><h2>How this archive counts wins</h2>' +
      '<p>TBC tournaments have eligibility rules that determine who may compete and which results count officially. ' +
      'This archive tracks the skill players showed in the match itself. A completed match won without in-match cheating counts toward a player’s record here, ' +
      'even if TBC excluded the result for eligibility reasons. The original bracket links show TBC’s official rulings.</p></section>' +
      '<section class="card" id="rating-questions"><h2>Rating Q&amp;A</h2>' +
      '<h3>How does provisional Elo work?</h3>' +
      '<p>Overall and 1v1 Elo both start with a neutral rating of 1500. Each full-weight match gives credit for another tenth of the distance from 1500. With five full-weight matches, an estimate of 1900 displays as 1700 and an estimate of 1100 displays as 1300. At ten matches, both estimates display in full.</p>' +
      '<h3>What counts toward ten matches?</h3>' +
      '<p>Overall counts rated results across team sizes. The 1v1 ladder counts only rated 1v1 results. A completed result counts as one match per participant and a forfeit counts as half. No-contest results carry zero weight. The <strong>Low sample size</strong> warning appears below ten full-weight matches in the selected rating scope.</p>' +
      '<h3>What happens to my older ratings when I play again?</h3>' +
      '<p>Your latest match count sets the credit for your whole history on each ladder. Each older rating still uses the match results available on its date. Each additional match gives those ratings more credit too. At ten, your current and older ratings all display in full.</p>' +
      '<h3>Which standings use these ratings?</h3>' +
      '<p>Both ladders use sample-adjusted ratings for current and peak Elo, rating history, historical ranks, and time at peak rank. Bracket win chances come from the separate match prediction export.</p>' +
      '<h3>How are tournament difficulty and video Elo calculated?</h3>' +
      '<p>For each starting position, the model replaces the original entry with a ' + num(TITLE_REFERENCE_ELO) +
      ' Elo player or team and estimates the chance of winning the title based on the bracket and the other entries’ pre-tournament Elo. Difficulty is the average of all starting positions’ title chances. A lower chance means a harder field. A tournament with multiple brackets averages all of their positions.</p>' +
      '<p>The position difficulty score uses a logarithmic scale. A 50% title chance scores 1.0, a 5% chance scores 5.5, and a 0.5% chance scores 10.0. Scores stay within 1–10.</p>' +
      '<p>The model uses the archived match paths for elimination brackets. It simulates double-elimination, round-robin, and group-stage outcomes, giving players tied on round-robin wins an equal chance to advance or take the title.</p>' +
      '<p>Video Elo averages both sides using the latest snapshot before the tournament. Its rank badge shows where that average falls on the same snapshot’s ladder. 1v1 brackets use 1v1 Elo, and team brackets use Overall Elo. Players without an earlier rating start at 1,500.</p></section>' +
      cards +
      '<section class="card"><h2>How ratings use these edits</h2>' +
      '<p>Overall Elo and match win probabilities are estimates reconstructed from the original exports and the 2022–2024 edits. ' +
      'The precomputed exports predate the Drafting Wars title correction. The 1v1 leaderboard is calculated directly from the bracket data.</p></section>');
  }

  /* ---------- 404 ---------- */

  function viewNotFound() {
    render('', 'Not found', pageHeading('Page not found',
      '<p class="lede">That page doesn\'t exist. Try the <a href="' + SITE_ROOT + '">home page</a> or the search box above.</p>'));
  }

  /* ================= search ================= */

  const searchIdx = {
    players: [...TBC.players.values()].map((p) => ({
      names: playerSearchNames(p), p,
    })),
    tournaments: TBC.tournaments.map((t) => ({
      s: (t.title + ' ' + t.slug).toLowerCase(), t,
    })),
  };

  const $search = document.getElementById('search');
  const $results = document.getElementById('search-results');
  let searchSel = -1;

  function runSearch() {
    const q = $search.value.trim().toLowerCase();
    searchSel = -1;
    $search.removeAttribute('aria-activedescendant');
    if (q.length < 2) { closeSearch(); return; }
    const score = (s) => (s.startsWith(q) ? 0 : s.includes(' ' + q) ? 1 : s.includes(q) ? 2 : -1);
    const ps = searchIdx.players.map((e) => ({ e, sc: playerMatchScore(e.names, q) })).filter((x) => x.sc >= 0)
      .sort((a, b) => a.sc - b.sc || playerProminenceCompare(a.e.p, b.e.p)).slice(0, 6);
    const ts = searchIdx.tournaments.map((e) => ({ e, sc: score(e.s) })).filter((x) => x.sc >= 0)
      .sort((a, b) => a.sc - b.sc || (a.e.t.date < b.e.t.date ? 1 : -1)).slice(0, 5);
    let s = '';
    if (ps.length) {
      s += '<div class="sr-head">Players</div>' + ps.map(({ e }) => {
        const a = TBC.agg.get(e.p.id);
        const rbxDiff = e.p.robloxUsername && e.p.robloxUsername.toLowerCase() !== e.p.username.toLowerCase() ? e.p.robloxUsername : '';
        const alias = e.p.display.toLowerCase() !== e.p.username.toLowerCase() && e.p.display.toLowerCase() !== (rbxDiff || '').toLowerCase() ? e.p.display : '';
        const currentNames = (e.p.username + ' ' + (rbxDiff || '') + ' ' + e.p.display).toLowerCase();
        const entryMatch = !currentNames.includes(q) ? matchingEntryName(e.p.id, q) : null;
        const subBits = [
          a ? a.entries.length + (a.entries.length === 1 ? ' entry' : ' entries') + (a.wins.length ? ' · 🏆 ' + a.wins.length : '') : '',
          rbxDiff ? 'Roblox: <span translate="no">' + esc(rbxDiff) + '</span>' : '',
          entryMatch ? 'entered as <span translate="no">' + esc(entryMatch) + '</span>' : '',
          alias ? '<span translate="no">' + esc(alias) + '</span>' : '',
        ].filter(Boolean);
        return '<a class="search-player" href="' + playerHref(e.p.id) + '">' + avatarHtml(e.p.id) +
          '<span><strong translate="no">' + esc(e.p.username) + '</strong><span class="sr-sub">' +
          subBits.join(' · ') + '</span></span></a>';
      }).join('');
    }
    if (ts.length) {
      s += '<div class="sr-head">Tournaments</div>' + ts.map(({ e }) =>
        '<a href="' + tournamentHref(e.t) + '">' + esc(e.t.title) +
        ' <span class="sr-sub">' + esc(fmtDate(e.t.date)) + '</span></a>').join('');
    }
    replaceAvatarHtml($results, s || '<div class="sr-empty">No matches.</div>');
    $results.querySelectorAll('a').forEach((link, index) => {
      link.id = 'search-option-' + index;
      link.setAttribute('role', 'option');
      link.setAttribute('aria-selected', 'false');
    });
    $results.classList.add('open');
    $search.setAttribute('aria-expanded', 'true');
  }

  function closeSearch() {
    $results.classList.remove('open');
    $search.setAttribute('aria-expanded', 'false');
    $search.removeAttribute('aria-activedescendant');
    $results.querySelectorAll('[aria-selected="true"]').forEach((option) => {
      option.setAttribute('aria-selected', 'false');
    });
    searchSel = -1;
  }

  $search.addEventListener('input', runSearch);
  $search.addEventListener('focus', runSearch);
  $search.addEventListener('keydown', (e) => {
    const links = [...$results.querySelectorAll('a')];
    if (e.key === 'Escape') { closeSearch(); $search.blur(); return; }
    if (!links.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      searchSel = e.key === 'ArrowDown'
        ? (searchSel + 1) % links.length
        : (searchSel - 1 + links.length) % links.length;
      links.forEach((l, i) => {
        const selected = i === searchSel;
        l.classList.toggle('sel', selected);
        l.setAttribute('aria-selected', String(selected));
      });
      $search.setAttribute('aria-activedescendant', links[searchSel].id);
      links[searchSel].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = links[searchSel >= 0 ? searchSel : 0];
      if (target) { navigate(target.href); closeSearch(); $search.value = ''; }
    }
  });
  $results.addEventListener('click', (e) => {
    if (e.target.closest('a')) { closeSearch(); $search.value = ''; }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.searchbox')) closeSearch();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
    e.preventDefault();
    $search.focus();
    $search.select();
  });

  /* ================= router ================= */

  function navigate(href, replace) {
    const url = new URL(href, location.href);
    history[replace ? 'replaceState' : 'pushState']({}, '', url.pathname + url.search + url.hash);
    route();
  }

  function requestedRoute() {
    const legacyHash = location.hash.startsWith('#/');
    const value = legacyHash
      ? location.hash.slice(1)
      : location.pathname.startsWith(SITE_ROOT)
        ? location.pathname.slice(SITE_ROOT.length)
        : '';
    return { legacyHash, seg: value.split('/').filter(Boolean) };
  }

  function replaceLegacyHash(legacyHash, href) {
    if (!legacyHash) return;
    const url = new URL(href, location.href);
    history.replaceState({}, '', url.pathname + url.search);
  }

  function route() {
    const { legacyHash, seg } = requestedRoute();
    if (seg.length === 0) {
      replaceLegacyHash(legacyHash, SITE_ROOT);
      return viewHome();
    }
    if (seg[0] === 'events') {
      replaceLegacyHash(legacyHash, SITE_ROOT + 'events/');
      return viewEvents();
    }
    if (seg[0] === 't' && seg[1]) {
      const slug = decodeRouteValue(seg[1]);
      const tournament = slug == null ? null : TBC.bySlug.get(slug);
      if (!tournament) return viewNotFound();
      replaceLegacyHash(legacyHash, tournamentHref(tournament));
      return viewTournament(tournament.slug);
    }
    if (seg[0] === 'p' && seg[1]) {
      const uid = playerIdFromRoute(seg[1]);
      if (uid == null || !TBC.players.has(uid)) return viewNotFound();
      replaceLegacyHash(legacyHash, playerHref(uid));
      const params = new URLSearchParams(location.search);
      playersState.ts = params.get('format') === '1v1' ? '1v1' : 'all';
      playersState.v = 'all';
      return viewPlayer(uid);
    }
    if (seg[0] === 'ranks') {
      replaceLegacyHash(legacyHash, ranksHref(new URLSearchParams(location.search).get('format') === '1v1'));
      return viewRanks();
    }
    if (['players', 'rankings', 'leaderboards'].includes(seg[0])) {
      const params = new URLSearchParams(location.search);
      const view = seg[0] === 'rankings' ? (seg[1] || 'current') : (params.get('view') || '');
      if (view === 'ranks') {
        const href = ranksHref(params.get('format') === '1v1');
        history.replaceState(history.state, '', href);
        return viewRanks();
      }
      const year = /^\d{4}$/.test(view) && ARCHIVE_YEARS.includes(Number(view)) ? Number(view) : null;
      if (view && view !== 'best' && !year && !PLAYER_RANKING_PRESETS.has(view)) return viewNotFound();
      if (legacyHash || seg[0] !== 'players') {
        if (view) params.set('view', view);
        const query = params.toString();
        history.replaceState(history.state, '', playersHref() + (query ? '?' + query : '') +
          (legacyHash ? '' : location.hash));
      }
      if (view === 'best') return viewBestPlayers();
      if (PLAYER_RANKING_PRESETS.has(view)) return viewPlayers(view, null, view.startsWith('1v1'));
      const solo = params.get('format') === '1v1';
      if (params.get('custom') === '1') return viewPlayers('', year, solo);
      return viewPlayerOverview(year, solo);
    }
    if (seg[0] === 'compare') {
      replaceLegacyHash(legacyHash, SITE_ROOT + 'compare/');
      return viewCompare();
    }
    if (seg[0] === 'videos') {
      replaceLegacyHash(legacyHash, SITE_ROOT + 'videos/');
      return viewVideos();
    }
    if (seg[0] === 'changes') {
      replaceLegacyHash(legacyHash, SITE_ROOT + 'changes/');
      return viewChanges();
    }
    return viewNotFound();
  }

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[href]');
    if (!link || link.target || link.hasAttribute('download')) return;
    if (link.hasAttribute('data-rank-preview')) {
      event.preventDefault();
      openRankPreview(link);
      return;
    }
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(SITE_ROOT)) return;
    event.preventDefault();
    navigate(url.pathname + url.search + url.hash);
  });

  window.addEventListener('popstate', route);
  window.addEventListener('hashchange', route);

  route();
})();
