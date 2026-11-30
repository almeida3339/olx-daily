import { extractNotebookRamText, NOTEBOOK_MIN_RAM_GB, hasExplicitOtherNotebookCpu, notebookExclusionReason } from './notebook-policy.mjs';
import { extractOlxId, textContainsCpuTerm, extractGpuLabel } from './parsers.mjs';
import { DEFAULT_CPU_TERMS } from './cpu-terms.mjs';
import { readJsonValidated, writeJsonAtomic } from './monitor-runtime.mjs';
import { isOlxRecommendationUrl } from './olx-listing.mjs';
import { reserveOlxAccess } from './olx-traffic.mjs';
import { isLowYieldNotebookFamily } from './notebook-search-plan.mjs';

export const cardKey = card => extractOlxId(card.url) ?? card.url.split('?')[0];
const quotaTerm = term => term.startsWith('family:') ? term.split(':').slice(0, 2).join(':') : term;
const detailLimit = (term, perTerm) => isLowYieldNotebookFamily(term) ? Math.min(2, perTerm)
  : term.startsWith('family:') ? Math.max(perTerm, 4) : perTerm;
export const isGoneOlxDetail = item => item?.validation?.detail_diagnostic?.http_status === 410
  && item.validation.detail_diagnostic.same_ad === true;
const parked = entry => entry.retry_kind === 'missing_configuration';
const fingerprint = card => {
  const text = `${card.title}\n${card.text ?? ''}`;
  return JSON.stringify([card.title, card.price_brl, DEFAULT_CPU_TERMS.filter(cpu => textContainsCpuTerm(text,cpu)),
    extractNotebookRamText(text), extractGpuLabel(text)]);
};
const candidateAllowed = card => {
  const text = `${card.title}\n${card.text ?? ''}`;
  return !isOlxRecommendationUrl(card.url) && !hasExplicitOtherNotebookCpu(text)
    && !notebookExclusionReason(text)
    && (extractNotebookRamText(text) ?? NOTEBOOK_MIN_RAM_GB) >= NOTEBOOK_MIN_RAM_GB;
};
const evidenceScore = (card, evidence) => {
  const text = `${card.title}\n${card.text ?? ''}`;
  return 4 * Number(Boolean(DEFAULT_CPU_TERMS.some(cpu => textContainsCpuTerm(text, cpu)) || evidence?.cpu_confirmed))
    + 2 * Number((extractNotebookRamText(text) ?? evidence?.ram_gb ?? 0) >= NOTEBOOK_MIN_RAM_GB)
    + Number(Boolean(extractGpuLabel(text) ?? evidence?.gpu));
};
const hasStrongListing = card => {
  const text = `${card.title}\n${card.text ?? ''}`;
  return (extractNotebookRamText(text) ?? 0) >= NOTEBOOK_MIN_RAM_GB
    && DEFAULT_CPU_TERMS.some(cpu => textContainsCpuTerm(text, cpu));
};
export function descriptionRetryPolicy(entry, item) {
  const reasons = item?.validation?.reasons ?? entry.last_reasons ?? [];
  const attempts = Math.max(1, entry.detail_attempts ?? 1);
  const transient = item?.validation?.description_checked === false
    || /indispon[ií]vel|n[aã]o localiz|n[aã]o consegui|timeout|net::|conex[aã]o|HTTP|aguardando leitura/i.test(reasons.join(' '));
  const configuration = !transient && /CPU n[aã]o confirmada|Especifica[cç][aã]o n[aã]o confirmada/i.test(reasons.join(' '));
  const conflict = !transient && /diverg|corresponde|entrada|parcela/i.test(reasons.join(' '));
  return conflict ? { kind: 'conflicting_evidence', hours: attempts === 1 ? 24 : attempts === 2 ? 72 : 168 }
    : configuration ? { kind: 'missing_configuration', hours: null }
    : { kind: 'retryable_read', hours: attempts >= 3 ? 72 : attempts >= 2 ? 24 : 6 };
}
function applyRetryPolicy(entry, item) {
  const policy = descriptionRetryPolicy(entry, item);
  entry.retry_kind = policy.kind;
  if (policy.hours == null) {
    delete entry.next_retry_at;
    return;
  }
  const planned = Date.parse(entry.last_detail_attempt_at) + policy.hours * 3600_000;
  if (Number.isFinite(planned)) entry.next_retry_at = new Date(Math.max(planned, Date.parse(entry.next_retry_at ?? '') || 0)).toISOString();
}
const clearAttempt = entry => {
  entry.detail_attempts = 0;
  for (const key of ['last_detail_attempt_at','next_retry_at','last_reasons','last_evidence','retry_kind']) delete entry[key];
};
export function compareDescriptionCandidates(a, b, displayMaxPrice = 8000) {
  return Number(a.card.price_brl > displayMaxPrice) - Number(b.card.price_brl > displayMaxPrice)
    || Number(hasStrongListing(b.card)) - Number(hasStrongListing(a.card))
    || evidenceScore(b.card) - evidenceScore(a.card)
    || Number(a.retry_kind === 'missing_configuration') - Number(b.retry_kind === 'missing_configuration')
    || Number(Boolean(a.last_detail_attempt_at)) - Number(Boolean(b.last_detail_attempt_at))
    || evidenceScore(b.card,b.last_evidence) - evidenceScore(a.card,a.last_evidence)
    || (b.last_observed_at ?? '').slice(0, 10).localeCompare((a.last_observed_at ?? '').slice(0, 10))
    || Number(a.card.price_brl) - Number(b.card.price_brl)
    || (Date.parse(a.last_detail_attempt_at ?? a.first_observed_at) || 0) - (Date.parse(b.last_detail_attempt_at ?? b.first_observed_at) || 0);
}
export function cardCpuState(text, term) {
  if (textContainsCpuTerm(text, term)) return 'match';
  if (DEFAULT_CPU_TERMS.some(cpu => textContainsCpuTerm(text, cpu))) return 'other';
  // Only explicit model numbers identify another CPU; "i7" alone is insufficient.
  if (hasExplicitOtherNotebookCpu(text)) return 'other';
  return 'unknown';
}

export async function createDescriptionQueue(file, round, { perTerm = 2, perRound = 8, displayMaxPrice = 8000, reserveAccess = reserveOlxAccess } = {}) {
  const old = await readJsonValidated(file).catch(() => null);
  const now = Date.now();
  const gone = new Set((old?.cache ?? []).filter(entry => isGoneOlxDetail(entry.item)).map(entry => entry.key));
  const inBudget = card => card.price_brl <= displayMaxPrice;
  const state = {
    schema_version: 1, selection_policy_version: 3, round,
    queue: (old?.queue ?? []).filter(entry => inBudget(entry.card) && !gone.has(entry.key) && candidateAllowed(entry.card)
      && (parked(entry) || now - Date.parse(entry.last_observed_at) < 7 * 86400_000)),
    cache: (old?.cache ?? []).filter(entry => now - Date.parse(entry.checked_at) < 72 * 3600_000),
    metrics: old?.round === round ? old.metrics : { extra_details: 0, total_details: 0, detail_ms: 0, recovered_validated: 0, cache_hits: 0, by_term: {} },
  };
  const results = new Map();
  const unavailable = card => state.cache.some(entry => entry.key === cardKey(card)
    && (entry.unavailable_round ?? old?.round) === round && isGoneOlxDetail(entry.item));
  // Migrate pending retries without renewing observation or attempt timestamps.
  for (const entry of state.queue) {
    entry.terms = [...new Set(entry.terms.map(term => isLowYieldNotebookFamily(term) ? quotaTerm(term) : term))];
    if (isLowYieldNotebookFamily(entry.card.cpu_term)) entry.card.cpu_term = quotaTerm(entry.card.cpu_term);
    if (!entry.last_detail_attempt_at) continue;
    const cached = state.cache.find(value => value.key === entry.key && value.title === entry.card.title && value.price_brl === entry.card.price_brl)?.item;
    entry.last_evidence ??= cached ? { cpu_confirmed: Boolean(cached.validation?.cpu_confirmed),
      ram_gb: cached.ram_gb, gpu: cached.gpu } : null;
    applyRetryPolicy(entry, cached);
  }
  // Keep two rounds' worth of unread candidates for broad family searches.
  // Entries also found by a specific CPU and previously read entries use their existing policy.
  function trimUnreadFamilies() {
    const byFamily = new Map(), removed = new Set();
    state.queue.sort((a, b) => compareDescriptionCandidates(a, b, displayMaxPrice));
    state.queue = state.queue.filter(entry => {
      if (entry.last_detail_attempt_at || entry.retry_kind || !entry.terms.length
          || !entry.terms.every(term => term.startsWith('family:'))) return true;
      const families = [...new Set(entry.terms.map(quotaTerm))];
      if (families.some(family => (byFamily.get(family) ?? 0) >= 2 * detailLimit(family, perTerm))) {
        removed.add(entry.key);
        return false;
      }
      for (const family of families) byFamily.set(family, (byFamily.get(family) ?? 0) + 1);
      return true;
    });
    return removed;
  }
  const save = () => writeJsonAtomic(file, state, { validate: null });
  const trimmedAtStart = trimUnreadFamilies().size;
  if (trimmedAtStart) {
    state.metrics.unread_family_candidates_trimmed = (state.metrics.unread_family_candidates_trimmed ?? 0) + trimmedAtStart;
  }
  if (state.queue.length !== (old?.queue ?? []).length) await save();
  const totalLimit = Number(process.env.OLX_DETAIL_MAX ?? 12);
  const newReserved = Math.min(3, Math.ceil(totalLimit / 4));
  const ready = entry => !parked(entry) && (!entry.next_retry_at || Date.parse(entry.next_retry_at) <= Date.now());
  const summary = () => ({ ...state.metrics, total_detail_limit: totalLimit, queued_candidates: state.queue.length,
    retry_waiting: state.queue.filter(entry => !parked(entry) && !ready(entry)).length, new_candidate_reserve: newReserved,
    ready_within_price: state.queue.filter(entry => ready(entry) && entry.card.price_brl <= displayMaxPrice).length,
    waiting_for_configuration: state.queue.filter(entry => !ready(entry) && entry.retry_kind === 'missing_configuration').length,
    above_display_price: state.queue.filter(entry => entry.card.price_brl > displayMaxPrice).length,
    validation_complete: state.queue.length === 0, per_term_limit: perTerm, per_round_limit: perRound });
  return {
    summary, save, unavailable,
    observation(card) {
      const entry = state.queue.find(value => value.key === cardKey(card) && parked(value)
        && fingerprint(value.card) === fingerprint(card));
      return entry?.last_reasons ?? null;
    },
    needsRecheck: card => gone.has(cardKey(card)),
    cached(card) {
      const key = cardKey(card);
      const entry = state.cache.find(x => !isGoneOlxDetail(x.item) && x.key === key && x.title === card.title && x.price_brl === card.price_brl
        && (x.card_fingerprint ?? fingerprint({ ...x.item, title:x.title, price_brl:x.price_brl })) === fingerprint(card)
        && Date.now() - Date.parse(x.checked_at) < (x.item?.validation?.state === 'rejected' ? 72 : x.item?.validation?.state === 'pending' ? 0.5 : 12) * 3600_000);
      return entry?.item ?? null;
    },
    result(card) {
      const item = results.get(cardKey(card));
      return item?.title === card.title && item.validation?.listing_price_brl === card.price_brl ? item : null;
    },
    async enqueue(cards, term) {
      for (const card of cards) {
        if (!candidateAllowed(card) || unavailable(card)) continue;
        const key = cardKey(card), existing = state.queue.find(x => x.key === key);
        if (!inBudget(card)) {
          if (existing) state.queue = state.queue.filter(entry => entry !== existing);
          state.cache = state.cache.filter(entry => entry.key !== key);
          results.delete(key);
          continue;
        }
        if (gone.has(key)) state.cache = state.cache.filter(entry => entry.key !== key || !isGoneOlxDetail(entry.item));
        if (existing) {
          if (fingerprint(existing.card) !== fingerprint(card)) {
            clearAttempt(existing);
          }
          existing.card = card; existing.last_observed_at = new Date().toISOString();
          if (!existing.terms.includes(term)) existing.terms.push(term);
        } else state.queue.push({ key, card: { ...card, description_discovery: card.description_discovery ?? true }, terms: [term], first_observed_at: new Date().toISOString(), last_observed_at: new Date().toISOString() });
      }
      const trimmed = trimUnreadFamilies();
      if (state.queue.length > 500) {
        state.queue.sort((a, b) => Number(parked(a)) - Number(parked(b))
          || Date.parse(b.last_observed_at) - Date.parse(a.last_observed_at));
        state.queue = state.queue.slice(0, 500);
      }
      await save();
      return trimmed;
    },
    pending(term) { return state.queue.filter(x => ready(x) && (term == null || x.terms.includes(term)))
      .sort((a,b)=>compareDescriptionCandidates(a,b,displayMaxPrice))
      .map(x => ({ ...x.card, cpu_term: term ?? x.card.cpu_term ?? x.terms[0], description_discovery: x.card.description_discovery ?? true })); },
    prioritize(cards) {
      const entryFor = card => {
        const entry = state.queue.find(candidate => candidate.key === cardKey(card));
        return entry && fingerprint(entry.card) === fingerprint(card) ? { ...entry, card } : { card };
      };
      return [...cards].sort((a,b) => compareDescriptionCandidates(entryFor(a),entryFor(b),displayMaxPrice));
    },
    async reserveDetail(term, discovery, card, { finishRound = false, allowReallocation = finishRound } = {}) {
      if (card && (!inBudget(card) || !candidateAllowed(card) || unavailable(card))) return false;
      let waiting = card && state.queue.find(entry => entry.key === cardKey(card));
      if (waiting && fingerprint(waiting.card) !== fingerprint(card)) {
        waiting.card = card; clearAttempt(waiting);
      }
      if (waiting && !ready(waiting)) return false;
      const retry = Boolean(waiting?.last_detail_attempt_at);
      if (retry && !finishRound && (state.metrics.retry_details ?? 0) >= totalLimit - newReserved) return false;
      if ((state.metrics.total_details ?? 0) >= totalLimit) return false;
      const termLimit = detailLimit(term, perTerm);
      const quota = quotaTerm(term);
      const termUsed = state.metrics.by_term[quota] ?? 0;
      let reallocated = false;
      if (discovery && state.metrics.extra_details >= perRound) return false;
      if (discovery && termUsed >= termLimit) {
        const alternative = state.queue.some(entry => entry.card.price_brl <= displayMaxPrice && ready(entry)
          && entry.key !== (card && cardKey(card)) && !results.has(entry.key) && entry.terms.some(other => quotaTerm(other) !== quota
            && (state.metrics.by_term[quotaTerm(other)] ?? 0) < detailLimit(other, perTerm)));
        reallocated = Boolean(finishRound && allowReallocation && term.startsWith('family:') && !isLowYieldNotebookFamily(term) && termUsed === termLimit
          && card?.price_brl <= displayMaxPrice && (state.metrics.reallocated_details ?? 0) < 1 && !alternative);
        if (!reallocated) return false;
      }
      try{await reserveAccess({watchlist:'notebooks',query:term,kind:'detail'});}
      catch(error){if(error.kind!=='deferred')throw error;state.metrics.traffic_deferred=(state.metrics.traffic_deferred??0)+1;state.metrics.traffic_reason=error.message;await save();return false;}
      state.metrics.total_details = (state.metrics.total_details ?? 0) + 1;
      const yieldByTerm = state.metrics.detail_yield ??= {};
      const yieldForTerm = yieldByTerm[term] ??= {reads: 0, validated_offers: 0};
      yieldForTerm.reads++;
      if (card) (yieldForTerm.read_keys ??= []).push(cardKey(card));
      if (card && !waiting) {
        if (gone.has(cardKey(card))) state.cache = state.cache.filter(entry => entry.key !== cardKey(card) || !isGoneOlxDetail(entry.item));
        waiting = { key: cardKey(card), card, terms: [term], first_observed_at: new Date().toISOString(), last_observed_at: new Date().toISOString() };
        state.queue.push(waiting);
      }
      if(waiting){waiting.last_detail_attempt_at=new Date().toISOString();waiting.detail_attempts=(waiting.detail_attempts??0)+1;}
      const counter = retry ? 'retry_details' : 'new_details';
      state.metrics[counter] = (state.metrics[counter] ?? 0) + 1;
      if (reallocated) state.metrics.reallocated_details = (state.metrics.reallocated_details ?? 0) + 1;
      if (discovery) { state.metrics.extra_details++; state.metrics.by_term[quota] = termUsed + 1; }
      await save(); return true;
    },
    async reserve(term) {
      const used = state.metrics.by_term[term] ?? 0;
      if (used >= perTerm || state.metrics.extra_details >= perRound) return false;
      state.metrics.extra_details++; state.metrics.by_term[term] = used + 1;
      // Persist before navigation: an interruption cannot reset the access budget.
      await save(); return true;
    },
    async remember(card, item, elapsed = 0) {
      const key = cardKey(card);
      results.set(key, item);
      state.cache = state.cache.filter(x => x.key !== key);
      const gone = isGoneOlxDetail(item);
      state.cache.push({ key, title: card.title, price_brl: card.price_brl, card_fingerprint:fingerprint(card), checked_at: new Date().toISOString(), item,
        ...(gone ? { unavailable_round: round } : {}) });
      state.cache = state.cache.slice(-1000);
      const detailYield = state.metrics.detail_yield?.[card.cpu_term];
      if (detailYield && item.validation?.state === 'validated' && item.price_brl >= 2000 && item.price_brl <= displayMaxPrice) {
        detailYield.validated_offers++;
      }
      if (!gone && item.validation?.state === 'pending') {
        const waiting = state.queue.find(x => x.key === key);
        if (waiting) {
          waiting.last_detail_attempt_at = new Date().toISOString();
          waiting.last_reasons = item.validation?.reasons ?? [];
          waiting.last_evidence = { cpu_confirmed: Boolean(item.validation?.cpu_confirmed), ram_gb: item.ram_gb, gpu: item.gpu };
          applyRetryPolicy(waiting, item);
        }
      } else state.queue = state.queue.filter(x => x.key !== key);
      if (card.description_discovery && elapsed) {
        state.metrics.detail_ms += elapsed;
        if (item.validation?.state === 'validated') state.metrics.recovered_validated++;
      }
      await save();
    },
    async useCached(card, item) {
      state.metrics.cache_hits++;
      results.set(cardKey(card), item);
      if (item.validation?.state !== 'pending') state.queue = state.queue.filter(x => x.key !== cardKey(card));
      await save();
    },
  };
}
