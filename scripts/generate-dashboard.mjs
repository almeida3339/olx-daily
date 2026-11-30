import { isCompleteOledMonitor, isApprovedOledMonitor, assessOledMonitor, oledPendingReason } from './lib/oled-monitor-scope.mjs';
import { isApprovedMercadoLivreShoe, assessMercadoLivreShoe } from './lib/mercadolivre-shoes.mjs';
import { isConfirmedBarefootShoe, barefootPriority, classifyBarefootShoe } from './lib/shoe-search-rules.mjs';
import { ENJOEI_JAPANESE_JEANS } from './lib/enjoei-japanese-jeans.mjs';
import { meetsNotebookRamMinimum, isEligibleNotebook, notebookCpuTerms, hasExplicitOtherNotebookCpu } from './lib/notebook-policy.mjs';
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractGpuLabel, extractRamGb, formatBrlPrice, parseBrlPrice, textContainsCpuTerm } from "./lib/parsers.mjs";
import { extractMercadoLivreNotebookSpecs } from "./lib/mercadolivre-monitor.mjs";
import { isMercadoLivreNotebookDisplayPrice } from "./lib/mercadolivre-notebook-ranges.mjs";
import { buildMonitorHealth, collectionHealthAlerts } from "./lib/monitor-health.mjs";
import { collectionSummaryLine, roundSummaryLine } from './lib/collection-summary.mjs';
import { buildOlxPriceCoverage, olxPriceCoverageLines } from './lib/olx-price-coverage.mjs';
import { readLatestCommittedRun, readLatestValidSnapshot, writeJsonAtomic, writeTextAtomic } from "./lib/monitor-runtime.mjs";
import { mercadoLivreDashboardCards, resolveWatchlistDataDir } from "./lib/watchlists-registry.mjs";
import { buildLocalTriggerCommands } from "./lib/dashboard-triggers.mjs";
import { createDashboardParser, runTimestampFromFile } from "./lib/dashboard-parsing.mjs";
import { isValidatedOlxItem, revalidateSavedOlxItem } from './lib/olx-notebook-quality.mjs';
import { OLX_FAMILY_EXPERIMENT, OLX_FAMILY_SEARCHES, notebookPriceLabels, notebookAvailability } from './lib/notebook-search-plan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OLX_DIR              = resolveWatchlistDataDir(ROOT, "olx");
const ENJOEI_DIR           = resolveWatchlistDataDir(ROOT, "enjoei");
const ENJOEI_NOTEBOOKS_DIR = resolveWatchlistDataDir(ROOT, "enjoei-notebooks");
const ENJOEI_ZEGNA_DIR = resolveWatchlistDataDir(ROOT, "enjoei-zegna");
const ENJOEI_RICARDO_ALMEIDA_DIR = resolveWatchlistDataDir(ROOT, "enjoei-ricardo-almeida");
const ENJOEI_JACOB_COHEN_DIR = resolveWatchlistDataDir(ROOT, "enjoei-jacob-cohen");
const ENJOEI_BRUNELLO_CUCINELLI_DIR = resolveWatchlistDataDir(ROOT, "enjoei-brunello-cucinelli");
const DOCKSTATIONS_DIR     = resolveWatchlistDataDir(ROOT, "dockstations");
const FITBIT_DIR           = resolveWatchlistDataDir(ROOT, "fitbit");
const LIFEFACTORY_DIR      = resolveWatchlistDataDir(ROOT, "lifefactory");
const TELA_BOOK3_DIR       = resolveWatchlistDataDir(ROOT, "tela-galaxybook3");
const MELANGER_DIR         = resolveWatchlistDataDir(ROOT, "melanger");
const BUDS4PRO_DIR         = resolveWatchlistDataDir(ROOT, "galaxy-buds4-pro");
const ONEPLUS_BUDS_DIR     = resolveWatchlistDataDir(ROOT, "oneplus-buds-pro-3");
const PIXEL_WATCH4_DIR     = resolveWatchlistDataDir(ROOT, "google-pixel-watch-4");
const PIXEL_WATCH5_DIR     = resolveWatchlistDataDir(ROOT, "google-pixel-watch-5");
const OURA_DIR             = resolveWatchlistDataDir(ROOT, "oura-ring5");
const OLED_MONITORES_DIR   = resolveWatchlistDataDir(ROOT, "oled-monitores");
const MERCADOLIVRE_NOTEBOOKS_DIR = resolveWatchlistDataDir(ROOT, "mercadolivre-notebooks");
const MERCADOLIVRE_WATCHLISTS = mercadoLivreDashboardCards();
const OUTPUT = path.join(ROOT, "index.html");
const REPO = "almeida3339/olx-daily";
const BLOB = `https://github.com/${REPO}/blob/main`;
const MAX = 5;
const HIGHLIGHT_MAX = 8;
// Teto de preço para itens exibidos (espelha o filtro de mudanças de preço do
// monitor OLX). Aplicado aqui também para valer retroativamente em relatórios
// antigos, que foram gerados antes do filtro existir. Itens acima disso (ex.:
// notebooks > R$ 10 mil) não aparecem no dashboard.
const PRICE_CAP_BRL = 10000;
const { parseReport, formatRunLabelFromFile } = createDashboardParser({
  summarizeMachine,
  formatDateTimeBrt,
  priceCapBrl: PRICE_CAP_BRL,
  maxItems: MAX,
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}

export { parseReport, formatRunLabelFromFile, summarizeMachine, buildLocalTriggerCommands };

async function main() {
  const japaneseJeans = await Promise.all(ENJOEI_JAPANESE_JEANS.map(async spec => {
    const dir = resolveWatchlistDataDir(ROOT, spec.id);
    return { chip: `Enjoei ${spec.brandName}`, title: spec.label, sub: 'jeans masculino · tamanho 40 · até R$ 350',
      data: await gather(dir, 'report-', null), dpath: `data/${spec.repoFolder}`, upd: await latestRunLabel(dir) };
  }));
  const zegna = await gather(ENJOEI_ZEGNA_DIR, "report-", null);
  const zegnaUpdated = await latestRunLabel(ENJOEI_ZEGNA_DIR);
  const ricardoAlmeida = await gather(ENJOEI_RICARDO_ALMEIDA_DIR, "report-", null);
  const ricardoAlmeidaUpdated = await latestRunLabel(ENJOEI_RICARDO_ALMEIDA_DIR);
  const jacobCohen = await gather(ENJOEI_JACOB_COHEN_DIR, "report-", null);
  const jacobCohenUpdated = await latestRunLabel(ENJOEI_JACOB_COHEN_DIR);
  const brunelloCucinelli = await gather(ENJOEI_BRUNELLO_CUCINELLI_DIR, "report-", null);
  const brunelloCucinelliUpdated = await latestRunLabel(ENJOEI_BRUNELLO_CUCINELLI_DIR);
  const health = await buildMonitorHealth(ROOT);
  const rounds = (await Promise.all(['local','ci'].map(async environment => {
    try {
      const status = JSON.parse(await fs.readFile(path.join(ROOT, 'data/status', `latest-${environment}.json`), 'utf8'));
      return status.round_summary ? { environment, ...status.round_summary, delivery: status.round_summary.delivery ?? status.delivery } : null;
    } catch { return null; }
  }))).filter(Boolean).sort((a,b) => Date.parse(b.completed_at) - Date.parse(a.completed_at));
  await writeJsonAtomic(path.join(ROOT, "data", "status", "monitor-health.json"), health, { validate: null });
  const priceInsights = await buildPriceInsights([
    ["OLX", OLX_DIR], ["Enjoei Notebooks", ENJOEI_NOTEBOOKS_DIR], ["Enjoei Tênis", ENJOEI_DIR],
    ["Mercado Livre Notebooks", MERCADOLIVRE_NOTEBOOKS_DIR], ["Enjoei Calças Zegna 40", ENJOEI_ZEGNA_DIR],
    ["Enjoei Jeans Ricardo Almeida 40", ENJOEI_RICARDO_ALMEIDA_DIR],
    ["Enjoei Jeans Jacob Cohën 40", ENJOEI_JACOB_COHEN_DIR],
    ["Enjoei Jeans Brunello Cucinelli 40", ENJOEI_BRUNELLO_CUCINELLI_DIR],
    ...ENJOEI_JAPANESE_JEANS.map(spec => [spec.label, resolveWatchlistDataDir(ROOT, spec.id)]),
    ...MERCADOLIVRE_WATCHLISTS.map(([chip, , , folder]) => [`Mercado Livre ${chip}`, path.join(ROOT, "data", folder)]),
  ]);
  const olxDetails = await latestSnapshotDetails(OLX_DIR);
  const enjoeiNbDetails = await latestSnapshotDetails(ENJOEI_NOTEBOOKS_DIR);
  const mercadoLivre = {
    reports: await gather(MERCADOLIVRE_NOTEBOOKS_DIR, "report-", null, await latestSnapshotDetails(MERCADOLIVRE_NOTEBOOKS_DIR)),
    updated: await latestRunLabel(MERCADOLIVRE_NOTEBOOKS_DIR),
  };
  if (!mercadoLivre.reports.length) {
    const current = await currentSnapshotReport(MERCADOLIVRE_NOTEBOOKS_DIR, 8000);
    if (current) mercadoLivre.reports.currentReport = current;
  }
  const mercadoLivreWatchlists = await Promise.all(MERCADOLIVRE_WATCHLISTS.map(async ([chip, title, sub, folder]) => {
    const dir = path.join(ROOT, "data", folder);
    const reports = await gather(dir, "report-", null, await latestSnapshotDetails(dir));
    if (!reports.length) {
      const current = await currentSnapshotReport(dir);
      if (current) reports.currentReport = current;
    }
    return {
      chip, title, sub, dpath: `data/${folder}`,
      reports,
      updated: await latestRunLabel(dir),
    };
  }));
  const [olx, enjoeiNb, enjoei, dock, fitbit, lifefactory, telaBook3, melanger, buds4Pro, onePlusBuds, pixelWatch4, pixelWatch5, oura, oledMonitores] = await Promise.all([
    gather(OLX_DIR, "report-", "report-premium-", olxDetails),
    gather(ENJOEI_NOTEBOOKS_DIR, "report-", "report-premium-", enjoeiNbDetails),
    gather(ENJOEI_DIR, "report-", null, await latestSnapshotDetails(ENJOEI_DIR)),
    gather(DOCKSTATIONS_DIR, "report-", null),
    gather(FITBIT_DIR, "report-", null),
    gather(LIFEFACTORY_DIR, "report-", null),
    gather(TELA_BOOK3_DIR, "report-", null),
    gather(MELANGER_DIR, "report-", null),
    gather(BUDS4PRO_DIR, "report-", null),
    gather(ONEPLUS_BUDS_DIR, "report-", null),
    gather(PIXEL_WATCH4_DIR, "report-", null),
    gather(PIXEL_WATCH5_DIR, "report-", null),
    gather(OURA_DIR, "report-", null),
    gather(OLED_MONITORES_DIR, "report-", null, await latestSnapshotDetails(OLED_MONITORES_DIR)),
  ]);
  const currentOled = await currentSnapshotReport(OLED_MONITORES_DIR, 3000);
  const {snapshot:olxSnapshot} = await readLatestValidSnapshot(OLX_DIR);
  if (olxSnapshot?.run?.query_yield) olx.priceCoverage = buildOlxPriceCoverage(olxSnapshot);
  olx.trackedPrices = (olxSnapshot?.items ?? []).filter(item => item.status === 'active' && item.price_tracking)
    .sort((a, b) => a.price_brl - b.price_brl).slice(0, MAX)
    .map(item => ({ title: item.title, price: formatBrlPrice(item.price_brl), url: item.url,
      observationLabel: notebookAvailability(item).label }));
  olx.currentReport = await currentSnapshotReport(OLX_DIR, 8000);
  olx.familyExperiment = olxSnapshot?.run?.family_experiment ?? {};
  if (currentOled) oledMonitores.currentReport = currentOled;
  const [olxUpdated, enjoeiNbUpdated, enjoeiTenisUpdated, dockUpdated, fitbitUpdated, lifefactoryUpdated, telaBook3Updated, melangerUpdated, buds4ProUpdated, onePlusBudsUpdated, pixelWatch4Updated, pixelWatch5Updated, ouraUpdated, oledMonitoresUpdated] = await Promise.all([
    latestRunLabel(OLX_DIR),
    latestRunLabel(ENJOEI_NOTEBOOKS_DIR),
    latestRunLabel(ENJOEI_DIR),
    latestRunLabel(DOCKSTATIONS_DIR),
    latestRunLabel(FITBIT_DIR),
    latestRunLabel(LIFEFACTORY_DIR),
    latestRunLabel(TELA_BOOK3_DIR),
    latestRunLabel(MELANGER_DIR),
    latestRunLabel(BUDS4PRO_DIR),
    latestRunLabel(ONEPLUS_BUDS_DIR),
    latestRunLabel(PIXEL_WATCH4_DIR),
    latestRunLabel(PIXEL_WATCH5_DIR),
    latestRunLabel(OURA_DIR),
    latestRunLabel(OLED_MONITORES_DIR),
  ]);
  await writeTextAtomic(
    OUTPUT,
    buildHtml({ rounds, health, priceInsights, japaneseJeans, zegna, zegnaUpdated, ricardoAlmeida, ricardoAlmeidaUpdated, jacobCohen, jacobCohenUpdated, brunelloCucinelli, brunelloCucinelliUpdated, olx, enjoeiNb, mercadoLivre, mercadoLivreWatchlists, enjoei, dock, fitbit, lifefactory, telaBook3, melanger, buds4Pro, onePlusBuds, pixelWatch4, pixelWatch5, oura, oledMonitores, olxUpdated, enjoeiNbUpdated, enjoeiTenisUpdated, dockUpdated, fitbitUpdated, lifefactoryUpdated, telaBook3Updated, melangerUpdated, buds4ProUpdated, onePlusBudsUpdated, pixelWatch4Updated, pixelWatch5Updated, ouraUpdated, oledMonitoresUpdated }).replace(/[ \t]+$/gm, ""),
  );
  console.log(`Dashboard gerado: ${OUTPUT}`);
}

// ── coleta ──────────────────────────────────────────────────────────────────

async function latestSnapshotDetails(dir) {
  const { snapshot } = await readLatestValidSnapshot(dir);
  return new Map([...(snapshot?.items ?? []), ...(snapshot?.pending_items ?? [])].filter((item) => item.url)
    .map(item => dir === OLX_DIR ? revalidateSavedOlxItem(item) : item).map((item) => {
    const notebook = extractMercadoLivreNotebookSpecs(item.specs);
    return [item.url, {
      ...item,
      cpu: notebook.cpuModel ?? item.cpu,
      ram_gb: notebook.ram ?? item.ram_gb,
      storage_gb: notebook.storage ?? item.storage_gb,
      gpu: notebook.gpu ?? item.gpu,
    }];
  }));
}

async function buildPriceInsights(descriptors) {
  const insights = [];
  for (const [source, dir] of descriptors) {
    const { snapshot } = await readLatestValidSnapshot(dir);
    for (const savedItem of snapshot?.items ?? []) {
      const item = source === 'OLX' ? revalidateSavedOlxItem(savedItem) : savedItem;
      const notebookSource = ['OLX', 'Enjoei Notebooks', 'Mercado Livre Notebooks'].includes(source);
      if (dir === ENJOEI_DIR && !isConfirmedBarefootShoe(item)) continue;
      if (['OLX', 'Enjoei Notebooks', 'Mercado Livre Notebooks'].includes(source) && !isEligibleNotebook(item)) continue;
      if (dir === path.join(ROOT, 'data', 'mercadolivre-tenis-42') && !isApprovedMercadoLivreShoe(item)) continue;
      if ([OLED_MONITORES_DIR, path.join(ROOT, 'data', 'mercadolivre-oled-monitores')].includes(dir) && !isApprovedOledMonitor(item)) continue;
      if (source === 'OLX' && !isValidatedOlxItem(item)) continue;
      if (item.status !== "active" || !item.url || !Number.isFinite(Number(item.price_brl))) continue;
      const observations = [...(item.price_history ?? [])]
        .map((entry) => Number(entry?.price_brl))
        .filter(value => Number.isFinite(value) && value > 0
          && (!notebookSource || (value >= (snapshot?.price_range_brl?.min ?? (source === 'Enjoei Notebooks' ? 1500 : 2000)) && value <= PRICE_CAP_BRL)));
      if (!observations.includes(Number(item.price_brl))) observations.push(Number(item.price_brl));
      // O painel de inteligencia mostra apenas variacoes realmente observadas.
      // Isso evita promover resultados legados de baixa confianca (ex.: acessorio
      // de monitor) so porque estavam presentes em uma snapshot antiga.
      if (observations.length < 2) continue;
      const minimum = Math.min(...observations);
      insights.push({
        source,
        title: item.title ?? "Anúncio sem título",
        url: item.url,
        current: Number(item.price_brl),
        minimum,
        observations: observations.length,
        firstSeen: item.first_seen ?? null,
      });
    }
  }
  return insights
    .sort((left, right) => {
      const leftAtMinimum = left.current === left.minimum ? 0 : 1;
      const rightAtMinimum = right.current === right.minimum ? 0 : 1;
      if (leftAtMinimum !== rightAtMinimum) return leftAtMinimum - rightAtMinimum;
      return left.current - right.current;
    })
    .slice(0, 10);
}

async function gather(dir, prefix, excludePrefix, detailsByUrl = new Map()) {
  const committed = await readLatestCommittedRun(dir);
  const committedAt = Date.parse(committed?.manifest?.committed_at ?? "");
  const all = await fs.readdir(dir).catch(() => []);
  const files = all
    .filter((n) => n.startsWith(prefix) && (!excludePrefix || !n.startsWith(excludePrefix)) && n.endsWith(".md"))
    // Depois que uma fonte adota manifesto, um report criado mas ainda nao
    // promovido nao pode aparecer no painel como se fosse uma rodada completa.
    .filter((n) => !Number.isFinite(committedAt) || (runTimestampFromFile(n)?.getTime() ?? -Infinity) <= committedAt + 1000)
    .sort()
    .reverse();
  const out = [];
  const recentItems = new Map();
  const seenNewItems = new Set();
  const recentCutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const file of files) {
    const txt = await fs.readFile(path.join(dir, file), "utf8").catch(() => null);
    if (!txt) continue;
    const p = parseReport(txt, detailsByUrl);
    if (dir === ENJOEI_DIR) {
      for (const field of ['allNewItems', 'allPriceItems']) p[field] = p[field].filter(item =>
        isConfirmedBarefootShoe(detailsByUrl.get(item.url) ?? { title: item.fullTitle }))
        .sort((a,b) => barefootPriority(detailsByUrl.get(a.url) ?? { title: a.fullTitle }) - barefootPriority(detailsByUrl.get(b.url) ?? { title: b.fullTitle }));
      p.allPendingItems = p.allPendingItems.filter(item => {
        const details = detailsByUrl.get(item.url);
        return details && classifyBarefootShoe(details, details.description_evidence ?? '').state === 'pending';
      });
      p.pendingItems = p.allPendingItems.slice(0, MAX);
      p.pendingCount = p.allPendingItems.length;
      p.newItems = p.allNewItems.slice(0, MAX);
      p.priceItems = p.allPriceItems.slice(0, MAX);
      p.newCount = p.allNewItems.length;
      p.priceCount = p.allPriceItems.length;
    }
    if (dir === OLX_DIR) {
      const allowed = item => !detailsByUrl.get(item.url)?.validation || isValidatedOlxItem(detailsByUrl.get(item.url));
      p.newItems = p.newItems.filter(allowed);
      p.allNewItems = p.allNewItems.filter(allowed);
      p.priceItems = p.priceItems.filter(allowed);
      p.allPriceItems = p.allPriceItems.filter(allowed);
      p.priceCount = p.allPriceItems.length;
      for (const item of [...p.allNewItems, ...p.allPriceItems]) {
        const detail = detailsByUrl.get(item.url);
        if (!detail || !isValidatedOlxItem(detail)) continue;
        item.observationLabel = notebookAvailability(detail).label;
        const shownPrice = parseBrlPrice(item.priceTo ?? item.price);
        item.priceLabels = notebookPriceLabels(shownPrice === Number(detail.price_brl)
          ? detail.opportunity ?? {} : {}, shownPrice);
        if (shownPrice !== Number(detail.price_brl)) item.priceLabels = item.priceLabels.slice(0, 1);
      }
    }
    if (dir === path.join(ROOT, 'data', 'mercadolivre-tenis-42')) {
      const approved = parsed => isApprovedMercadoLivreShoe(detailsByUrl.get(parsed.url));
      for (const field of ['newItems','allNewItems','priceItems','allPriceItems']) p[field] = p[field].filter(approved);
      p.newCount = p.allNewItems.length; p.priceCount = p.allPriceItems.length;
      if (file === files[0]) p.allPendingItems = [...detailsByUrl.values()].filter(item => item.status === 'active'
        && assessMercadoLivreShoe(item).state === 'pending').map(item => ({ title: item.title, fullTitle: item.title,
          url: item.url, price: formatBrlPrice(item.price_brl), priceBrl: item.price_brl, pending: true,
          pendingReason: assessMercadoLivreShoe(item).reasons.join('; ') }));
    }
    if ([OLX_DIR, ENJOEI_NOTEBOOKS_DIR, MERCADOLIVRE_NOTEBOOKS_DIR].includes(dir)) {
      const allowedPending = parsed => {
        const item = detailsByUrl.get(parsed.url) ?? { title: parsed.fullTitle };
        const evidence = `${item.title ?? ''} ${item.description ?? item.description_evidence ?? ''} ${item.cpu_term ?? ''}`;
        return meetsNotebookRamMinimum(item) && item.status !== 'out_of_scope'
          && item.validation?.state !== 'rejected' && !hasExplicitOtherNotebookCpu(evidence)
          && notebookCpuTerms(evidence).length === 1;
      };
      const eligible = item => isEligibleNotebook(detailsByUrl.get(item.url) ?? { title: item.fullTitle });
      for (const field of ['allNewItems', 'allPriceItems']) p[field] = p[field].filter(eligible);
      p.allPendingItems = p.allPendingItems.filter(allowedPending);
      p.newItems = p.allNewItems.slice(0, MAX);
      p.priceItems = p.allPriceItems.slice(0, MAX);
      p.pendingItems = p.allPendingItems.slice(0, MAX);
      p.newCount = p.allNewItems.length;
      p.priceCount = p.allPriceItems.length;
      p.pendingCount = p.allPendingItems.length;
    }
    if ([OLED_MONITORES_DIR, path.join(ROOT, 'data', 'mercadolivre-oled-monitores')].includes(dir)) {
      const accesses=[...txt.matchAll(/^- (?:OLX|Enjoei): (\d+) consultas, (\d+) detalhes/gm)];
      if(accesses.length&&accesses.every(match=>Number(match[1])===0&&Number(match[2])===0)){
        p.allNewItems=[];p.allPriceItems=[];
      }
      for (const field of ['allNewItems', 'allPriceItems']) p[field] = p[field].filter(item => isApprovedOledMonitor(detailsByUrl.get(item.url)));
      p.allPendingItems=p.allPendingItems.filter(parsed=>{
        const item=detailsByUrl.get(parsed.url);
        return Boolean(oledPendingReason(item));
      });
      // Keep expired confirmations visible independently of historical report
      // wording, without promoting them to valid offers or price alerts.
      if (file === files[0]) {
        const pending = new Map(p.allPendingItems.map(item => [item.url, item]));
        for (const item of detailsByUrl.values()) {
          const reason = oledPendingReason(item);
          if (!reason) continue;
          const refresh = assessOledMonitor(item).state === 'approved';
          pending.set(item.url, { title: item.title, fullTitle: item.title, url: item.url,
            price: `${refresh ? 'Último preço: ' : ''}${formatBrlPrice(item.price_brl)}`,
            validationReason: reason, reviewState: refresh ? 'refresh_required' : 'pending',
            observationLabel: formatObservationLabel(item.first_seen, item.details_checked_at) });
        }
        p.allPendingItems = [...pending.values()].sort((a,b) =>
          Number(b.reviewState === 'refresh_required') - Number(a.reviewState === 'refresh_required'));
      }
      p.newItems = p.allNewItems.slice(0, MAX);
      p.priceItems = p.allPriceItems.slice(0, MAX);
      p.pendingItems = p.allPendingItems.slice(0, MAX);
      p.newCount = p.allNewItems.length;
      p.priceCount = p.allPriceItems.length;
      p.pendingCount = p.allPendingItems.length;
    }
    // Pending candidates describe the latest state, not a new event per run.
    if (file === files[0] && p.pendingCount > 0) {
      out.pendingReport = { ...p, file, newCount: 0, priceCount: 0, newItems: [], priceItems: [],
        runLabel: formatRunLabelFromFile(file, p.date), stateLabel: 'Pendências atuais' };
    }
    p.pendingCount = 0;
    p.pendingItems = [];
    p.allPendingItems = [];
    const fileTs = runTimestampFromFile(file)?.getTime() ?? null;
    if (fileTs != null && fileTs >= recentCutoff && fileTs <= Date.now() + 60_000) {
      const runLabel = formatRunLabelFromFile(file, p.date);
      for (const [isPrice, items] of [[true, p.allPriceItems], [false, p.allNewItems]]) {
        for (const item of items) {
          const key = `${isPrice ? "price" : "new"}:${item.url ?? item.title}`;
          if (!recentItems.has(key)) recentItems.set(key, { ...item, isPrice, runLabel });
        }
      }
    }
    if (out.length >= MAX) continue;
    p.newItems = p.newItems.filter((item) => {
      const key = item.url ?? `${item.fullTitle}|${item.price}`;
      if (seenNewItems.has(key)) return false;
      seenNewItems.add(key);
      return true;
    });
    p.newCount = p.newItems.length;
    if (p.newCount > 0 || p.priceCount > 0) out.push({ file, ...p, runLabel: formatRunLabelFromFile(file, p.date) });
  }
  out.recentItems = [...recentItems.values()];
  return out;
}

// Rotulo BRT da rodada mais recente de uma fonte, independente de ter tido
// novidades (o gather so retorna cards com mudanca, entao nao serve para isso).
// Usa o report comum (nao-premium), que toda rodada gera, para que a ordenacao
// lexicografica por nome reflita a ordem cronologica real.
async function latestRunLabel(dir) {
  const committed = await readLatestCommittedRun(dir);
  const committedAt = Date.parse(committed?.snapshot?.run?.completed_at ?? committed?.manifest?.committed_at ?? "");
  if (Number.isFinite(committedAt)) {
    const date = new Date(committedAt);
    return { label: formatDateTimeBrt(date), fresh: Date.now() - committedAt < 24 * 60 * 60 * 1000, ts: committedAt };
  }
  const all = await fs.readdir(dir).catch(() => []);
  const file = all
    .filter((n) => n.startsWith("report-") && !n.startsWith("report-premium-") && n.endsWith(".md"))
    .sort()
    .reverse()[0];
  if (!file) return { label: null, fresh: false, ts: null };
  const ts = runTimestampFromFile(file);
  // "fresh" = última coleta há menos de 24h (destaque no dashboard).
  const fresh = ts != null && (Date.now() - ts.getTime()) < 24 * 60 * 60 * 1000;
  return { label: formatRunLabelFromFile(file, null), fresh, ts: ts ? ts.getTime() : null };
}

// ── parser ───────────────────────────────────────────────────────────────────

function summarizeMachine(text, details = null) {
  const [rawTitle, ...metaParts] = (text ?? "").split(/\s+[—–]\s+/).map((part) => part.trim()).filter(Boolean);
  const title = rawTitle || text || "";
  const meta = metaParts.join(" — ");
  const detailMeta = details ? formatSnapshotSpecs(details) : "";
  const all = `${title} ${meta} ${detailMeta}`;
  const brand = extractBrand(title);
  const cpu = extractCpu(title) ?? extractCpu(meta) ?? extractCpu(detailMeta) ?? details?.cpu ?? extractCpuFromMeta(meta);
  const ram = details?.validation ? (details.ram_gb ? `${details.ram_gb} GB` : 'n/d') : extractRam(all);
  const ssd = details?.validation ? (details.storage_gb ? `${details.storage_gb} GB` : 'n/d') : extractSsd(all);
  const gpu = details?.validation ? details.gpu : extractGpu(title) ?? extractGpu(meta) ?? extractGpu(detailMeta);
  const model = cleanModel(title, brand, cpu, gpu, ram, ssd);
  return { brand, model, cpu, ram, ssd, gpu };
}

function formatSnapshotSpecs(item) {
  const cpuLabel =
    item.cpu ??
    item.cpu_term ??
    (Array.isArray(item.cpu_terms) && item.cpu_terms.length ? item.cpu_terms.join(", ") : null);
  return [
    cpuLabel ? `cpu: ${cpuLabel}` : "",
    item.ram_gb ? `${item.ram_gb} GB RAM` : "",
    item.storage_gb ? `${item.storage_gb} GB SSD` : "",
    item.gpu ? `GPU ${item.gpu}` : "",
  ].filter(Boolean).join(" / ");
}

function extractBrand(text) {
  const brands = [
    ["Alienware", /\balienware\b/i],
    ["Lenovo", /\blenovo\b/i],
    ["Lenovo", /\bloq\b|\blegion\b|\bideapad\b|\bthinkpad\b/i],
    ["Acer", /\bacer\b/i],
    ["Acer", /\baspire\b|\bpredator\b|\bnitro\b/i],
    ["Dell", /\bdell\b/i],
    ["Dell", /\binspiron\b|\bxps\b/i],
    ["Asus", /\basus\b|\brog\b|\btuf\b/i],
    ["HP", /\bhp\b|\belitebook\b|\bomen\b/i],
    ["Samsung", /\bsamsung\b|\bgalaxy book\b/i],
    ["Vaio", /\bvaio\b/i],
    ["MSI", /\bmsi\b|\btitan\b|\bkatana\b|\braider\b|\bstealth\b/i],
    ["Gigabyte", /\bgigabyte\b|\baorus\b/i],
    ["Avell", /\bavell\b/i],
    ["Nave", /\bnave\b/i],
    ["GPD", /\bgpd\b/i],
  ];
  return brands.find(([, re]) => re.test(text))?.[0] ?? "n/d";
}

function extractCpu(text) {
  const patterns = [
    /\b(?:intel\s+)?core\s+ultra\s+i?([579])[\s-]*(\d{3})(h|hx)?\b/i,
    /\bultra\s+i?([579])[\s-]*(\d{3})(h|hx)?\b/i,
    /\bryzen\s+ai\s+max\+?\s*(?:pro\s+)?(\d{3})\b/i,
    /\bryzen\s+ai\s+([3579])[\s-]*(\d{3})\b/i,
    /\bai\s*([3579])[\s-]*(\d{3})\b/i,
    /\bai([3579])(\d{3})\b/i,
    /\b(?:intel\s+)?core\s+([3579])[\s-]*(\d{4,5})([a-z]{0,2})\b/i,
    /\b(?:intel\s+)?(?:core\s+)?(i[3579])[\s-]*(\d{4,5})([a-z]{0,2})\b/i,
    /\bryzen\s+(?:ai\s+)?([3579])[\s-]*(\d{4})([a-z]{1,3})\b/i,
    /\bhx\s*(370|470)\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (!m) continue;
    if (/\bai\s+max/i.test(m[0])) return `Ryzen AI Max ${m[1]}`;
    if (/\bhx\s*\d{3}/i.test(m[0])) return `HX ${m[1]}`;
    if (/ultra/i.test(m[0])) return `Ultra ${m[1]} ${m[2]}${(m[3] ?? "h").toUpperCase()}`;
    if (/\b(?:ryzen\s+)?ai/i.test(m[0])) return `Ryzen AI ${m[1]} ${m[2]}`;
    if (/\bcore\s+[3579]\b/i.test(m[0])) return `Core ${m[1]} ${m[2]}${(m[3] ?? "").toUpperCase()}`;
    if (/ryzen/i.test(m[0])) return `Ryzen ${m[1]} ${m[2]}${(m[3] ?? "").toUpperCase()}`;
    return `${m[1].toUpperCase()}-${m[2]}${(m[3] ?? "").toUpperCase()}`;
  }
  return null;
}

function extractCpuFromMeta(text) {
  const m = text.match(/\bcpu:\s*([^—]+)/i);
  if (!m) return "n/d";
  return m[1]
    .split(",")
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 2)
    .join(", ") || "n/d";
}

// Reusa o extrator de RAM canônico (parsers.mjs), que também resolve "16gb"
// sem qualificador quando há armazenamento separado ("1tb ssd"). Evita manter
// dois parsers divergentes — era por isso que o card ML mostrava RAM n/d.
function extractRam(text) {
  const gb = extractRamGb(text ?? "");
  return gb != null ? `${gb} GB` : "n/d";
}

function extractSsd(text) {
  const mTb = text.match(/\b(\d+(?:[\.,]\d+)?)\s*tb\b/i);
  if (mTb) {
    const value = Number(mTb[1].replace(",", "."));
    return Number.isFinite(value) ? `${value.toLocaleString("pt-BR")} TB` : "n/d";
  }
  const mGb = text.match(/\b(\d{2,5})\s*(?:gb)?\s*(?:ssd|nvme|m\.2)\b/i)
    ?? text.match(/\bssd\s*(?:de\s*)?(\d{2,5})\s*gb\b/i)
    ?? text.match(/\/\s*(\d{2,5})\s*GB\b/i)
    ?? text.match(/\b(128|256|512|1024|2048|4096)\s*gb\b/i);
  if (!mGb) return "n/d";
  const gb = Number(mGb[1]);
  // 1024/2048/... GB vira "1 TB"/"2 TB": mais legível e consistente com os
  // títulos (antes mostrava "1.024 GB", que confunde e diverge dos outros cards).
  if (gb >= 1024 && gb % 1024 === 0) return `${gb / 1024} TB`;
  return `${gb.toLocaleString("pt-BR")} GB`;
}

function extractGpu(text) {
  return extractGpuLabel(text);
}

function cleanModel(text, brand, cpu, gpu, ram, ssd) {
  let s = (text ?? "").toString().toLowerCase();
  s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  s = s
    .replace(/\bnotebook\b|\blaptop\b|\bgamer\b|\bpremium\b|\btop de linha\b|\btop\b|\bautentico\b|\bnovo em folha\b|\bnovinho em folha\b|\bnovo\b|\bfolha\b|\bpouco uso\b|\bbrindes?\b|\blacrado\b|\bbarato\b|\bestado de novo\b|\bcaixa original\b|\boriginal\b/gi, " ")
    .replace(/\bryzen\s+[3579]\b/gi, " ")
    .replace(/\bryzen\s+ai\s+[3579]\s*\d{3}\b|\bai\s*[3579]\s*\d{3}\b|\bai[3579]\d{3}\b/gi, " ")
    .replace(/\b(?:core\s+)?ultra\s+i?[579]\s*-?\s*\d{3}(?:h|hx)?\b/gi, " ")
    .replace(/\bintel\b|\bcore\b|\bultra\b|\bamd\b|\bryzen\b/gi, " ")
    .replace(/\b(i[3579])[\s-]*(\d{4,5})([a-z]{0,2})\b/gi, " ")
    .replace(/\b[3579][\s-]*\d{4,5}(?:h|hx|hs)?\b/gi, " ")
    .replace(/\b[3579][\s-]*\d{3}(?:h|hx)\b/gi, " ")
    .replace(/\bai\s+[3579]\b/gi, " ")
    .replace(/\b\d{3}hx\b/gi, " ")
    .replace(/\b\d{3}h\b/gi, " ")
    .replace(/\bhx\s*370\b|\bai\b/gi, " ")
    .replace(/\b\d{4,5}(?:h|hx|hs)\b/gi, " ")
    .replace(/\bddr\d?\b/gi, " ")
    .replace(/\b\d{1,3}\s*(?:gb|gbs)\s*(?:de\s*)?(?:ram|memoria|ddr\d?)\b/gi, " ")
    .replace(/\b(?:ram|memoria)\s*:?\s*\d{1,3}\s*(?:gb|gbs)\b/gi, " ")
    .replace(/\b(?:4|6|8|12|16|24|32|64)\s*(?:gb|gbs)\b/gi, " ")
    .replace(/\b\d+(?:[\.,]\d+)?\s*tb\b/gi, " ")
    .replace(/\b\d{2,5}\s*(?:gb)?\s*(?:ssd|nvme|m\.2)\b/gi, " ")
    .replace(/\b(128|256|512|1024|2048|4096)\s*gb\b/gi, " ")
    .replace(/\bssd\s*(?:de\s*)?\d+(?:[\.,]\d+)?\s*tb\b/gi, " ")
    .replace(/\bssd\s*(?:de\s*)?\d{2,5}\s*gb\b/gi, " ")
    .replace(/\brtx\s*\d{4}(?:\s*(?:ti|super))?\b|\bgtx\s*\d{4}(?:\s*(?:ti|super))?\b|\bradeon\s*(?:rx\s*)?\d{4}[a-z]{0,2}\b|\barc\s*[a-z]\d{3}\b/gi, " ")
    .replace(/\bssd\b|\bnvme\b|\bm\.2\b|\boled\b|\bram\b|\brtx\b|\bgtx\b|\braro\b|\b\d{4,5}gb\b|\b\d+(?:[,.]\d+)?k\b|\b\d{2,5}\s*mhz\b|\b\d{2,3}\s*hz\b/gi, " ")
    .replace(/\btela\b|\btouch screen\b|\bwindows\b|\bwin\s*11\b|\bw11\b|\bfhd\b|\bips\b|\bfull hd\b|\bquad hd\b|\bquadhd\b|\bnebula\b|\bcaixa\b|\bcinza[-\s\w]*/gi, " ")
    .replace(/\b\d{2}(?:[,.]\d)?\s*(?:\"|p|pol|polegadas)/gi, " ");
  s = s.replace(/\bdell\b|\balienware\b|\blenovo\b|\bacer\b|\basus\b|\bhp\b|\bsamsung\b|\bgalaxy book\b|\bvaio\b|\bmsi\b|\bgigabyte\b|\bavell\b|\bnave\b|\bgpd\b/gi, " ");
  s = s.replace(/\s*[|/(),:;.+*\-]\s*/g, " ").replace(/\s+/g, " ").trim();
  const stopwords = new Set(["de", "do", "da", "com", "e", "em", "para", "na", "no", "a", "br"]);
  const words = s.split(" ").filter((word) => word && !stopwords.has(word)).slice(0, 5);
  return toTitleCase(words.join(" ")) || "n/d";
}

function toTitleCase(text) {
  return text.replace(/\b([a-zà-ú0-9]+)\b/gi, (word) => {
    const upperWords = new Set(["g15", "loq", "rog", "tuf", "ssd", "oled", "g11", "g16", "f15", "v15", "m16"]);
    if (/^ux\d+$/i.test(word)) return word.toUpperCase();
    return upperWords.has(word.toLowerCase()) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1);
  });
}

async function currentSnapshotReport(dir, displayMax = Infinity) {
  const { snapshot, file } = await readLatestValidSnapshot(dir);
  if (!snapshot) return null;
  const items = (snapshot.items ?? [])
    .filter((item) => item.status === "active" && Number(item.price_brl) <= displayMax
      && (dir !== MERCADOLIVRE_NOTEBOOKS_DIR || isEligibleNotebook(item))
      && (dir !== OLX_DIR || (Number(item.price_brl) >= 2000 && isValidatedOlxItem(item)))
      && (dir !== path.join(ROOT, 'data', 'mercadolivre-tenis-42') || isApprovedMercadoLivreShoe(item))
      && (![OLED_MONITORES_DIR, path.join(ROOT, "data", "mercadolivre-oled-monitores")].includes(dir) || isApprovedOledMonitor(item)))
    .slice(0, MAX)
    .map((item) => ({
      title: item.title,
      fullTitle: item.title,
      price: formatBrlPrice(item.price_brl),
      url: item.url,
      firstSeen: item.first_seen,
      checkedAt: item.details_checked_at ?? item.validation?.checked_at ?? null,
      observationLabel: dir === OLX_DIR ? notebookAvailability(item).label
        : formatObservationLabel(item.first_seen, item.details_checked_at ?? item.validation?.checked_at),
      ...(dir === OLX_DIR ? {priceLabels: notebookPriceLabels(item.opportunity ?? {}, item.price_brl)} : {}),
      machine: summarizeMachine(item.title, {
        ...item,
        ...(() => {
          const specs = extractMercadoLivreNotebookSpecs(item.specs);
          return {
            cpu: specs.cpuModel,
            ram_gb: specs.ram,
            storage_gb: specs.storage,
            gpu: specs.gpu,
          };
        })(),
      }),
    }));
  if (!items.length) return null;
  return {
    file,
    runLabel: snapshot.generated_at ? formatDateTimeBrt(new Date(snapshot.generated_at)) : null,
    date: snapshot.generated_at?.slice(0, 10),
    newCount: items.length,
    priceCount: 0,
    newItems: items,
    priceItems: [],
    partial: Boolean(snapshot.run?.partial),
    current: true,
  };
}

function formatDateTimeBrt(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "—";
  return `${new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date)} BRT`;
}

function formatObservationLabel(firstSeen, checkedAt) {
  const date = firstSeen?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const since = date ? `Encontrado em ${date[3]}/${date[2]}/${date[1]}. ` : '';
  const checked = checkedAt && Number.isFinite(Date.parse(checkedAt))
    ? `Última conferência: ${formatDateTimeBrt(new Date(checkedAt))}.` : 'Conferência do anúncio sem data registrada.';
  return since + checked;
}

// ── HTML ─────────────────────────────────────────────────────────────────────

function e(s) {
  return (s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
export function classifyNotificationError(error) {
  const raw = String(error ?? "").trim();
  const compact = raw.replace(/\s+/g, " ").trim();
  if (!compact) {
    return { code: "pending", label: "aguardando entrega", detail: "Aguardando entrega" };
  }
  if (/535(?:[- ]5\.7\.8)?|username and password not accepted|invalid login/i.test(compact)) {
    return { code: "smtp-auth", label: "credencial SMTP rejeitada", detail: "O servidor SMTP rejeitou a autenticação." };
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ECONNRESET|fetch failed|network|dns/i.test(compact)) {
    return { code: "network", label: "falha de rede/DNS", detail: "Não foi possível alcançar o serviço de notificação." };
  }
  return { code: "delivery", label: "falha de entrega", detail: compact.slice(0, 240) };
}

export function groupPendingNotifications(items = []) {
  const groups = new Map();
  for (const item of items) {
    const classification = classifyNotificationError(item.last_error);
    const key = `${item.channel ?? "?"}\u0000${item.status ?? "?"}\u0000${classification.code}`;
    const group = groups.get(key) ?? {
      ...item,
      count: 0,
      attempts: 0,
      error_code: classification.code,
      error_label: classification.label,
      error_detail: classification.detail,
      raw_detail: item.last_error ?? "",
    };
    group.count += 1;
    group.attempts = Math.max(Number(group.attempts ?? 0), Number(item.attempts ?? 0));
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) =>
    right.count - left.count || String(left.channel).localeCompare(String(right.channel)),
  );
}

function buildHtml({ rounds, health, priceInsights, japaneseJeans, zegna, zegnaUpdated, ricardoAlmeida, ricardoAlmeidaUpdated, jacobCohen, jacobCohenUpdated, brunelloCucinelli, brunelloCucinelliUpdated, olx, enjoeiNb, mercadoLivre, mercadoLivreWatchlists, enjoei, dock, fitbit, lifefactory, telaBook3, melanger, buds4Pro, onePlusBuds, pixelWatch4, pixelWatch5, oura, oledMonitores, olxUpdated, enjoeiNbUpdated, enjoeiTenisUpdated, dockUpdated, fitbitUpdated, lifefactoryUpdated, telaBook3Updated, melangerUpdated, buds4ProUpdated, onePlusBudsUpdated, pixelWatch4Updated, pixelWatch5Updated, ouraUpdated, oledMonitoresUpdated }) {
  // Ordenação em dois níveis: primeiro as fontes COM achados recentes (cards com
  // conteúdo), depois as vazias ("Nenhum run com novidades") — sempre no fundo,
  // mesmo que tenham rodado há pouco. Dentro de cada grupo, mais recente primeiro.
  // Tanto os chips quanto os cards seguem esta ordem.
  const sources = [
    ...japaneseJeans,
    { chip: "Mercado Livre", title: "Mercado Livre Notebooks", sub: "R$ 2.000 - R$ 8.000 · RAM ≥ 32 GB", data: mercadoLivre.reports, dpath: "data/mercadolivre-notebooks", upd: mercadoLivre.updated },
    ...mercadoLivreWatchlists.map((source) => ({
      chip: source.chip,
      title: source.title,
      sub: source.sub,
      data: source.reports,
      dpath: source.dpath,
      upd: source.updated,
    })),
    { chip: "OLX",              title: "OLX Notebooks",     sub: "R$ 2.000 – R$ 8.000 · RAM ≥ 32 GB",                          data: olx,         dpath: "data/olx",              upd: olxUpdated },
    { chip: "Enjoei Notebooks", title: "Enjoei Notebooks",  sub: "R$ 1.500 – R$ 8.000 · RAM ≥ 32 GB",                          data: enjoeiNb,    dpath: "data/enjoei-notebooks", upd: enjoeiNbUpdated },
    { chip: "Enjoei Tênis",     title: "Enjoei Tênis barefoot 42", sub: "Fiber e FOT · Walka, Lito, Noga, Voet e Bruk · até R$ 500", data: enjoei, dpath: "data/enjoei", upd: enjoeiTenisUpdated },
    { chip: "Enjoei Zegna", title: "Enjoei Calças Zegna 40", sub: "masculino · tamanho 40 · menos de R$ 250", data: zegna, dpath: "data/enjoei-zegna", upd: zegnaUpdated },
    { chip: "Enjoei Ricardo Almeida", title: "Enjoei Jeans Ricardo Almeida 40", sub: "jeans masculino · tamanho 40 · menos de R$ 250", data: ricardoAlmeida, dpath: "data/enjoei-ricardo-almeida", upd: ricardoAlmeidaUpdated },
    { chip: "Enjoei Jacob Cohën", title: "Enjoei Jeans Jacob Cohën 40", sub: "jeans masculino · tamanho 40 · menos de R$ 250", data: jacobCohen, dpath: "data/enjoei-jacob-cohen", upd: jacobCohenUpdated },
    { chip: "Enjoei Brunello Cucinelli", title: "Enjoei Jeans Brunello Cucinelli 40", sub: "jeans masculino · tamanho 40 · até R$ 400", data: brunelloCucinelli, dpath: "data/enjoei-brunello-cucinelli", upd: brunelloCucinelliUpdated },
    { chip: "Dockstations · pausado", title: "Dockstations — busca pausada", sub: "Histórico preservado · OLX, Enjoei e Mercado Livre", data: dock, dpath: "data/dockstations", upd: dockUpdated },
    { chip: "Fitbit Air · pausado",       title: "Fitbit Air — busca pausada",        sub: "Histórico preservado · OLX + Enjoei · R$ 300 – R$ 600",               data: fitbit,      dpath: "data/fitbit",           upd: fitbitUpdated },
    { chip: "Lifefactory",      title: "Lifefactory",       sub: "OLX + Enjoei · 500ml–1L · R$ 25 – R$ 75",      data: lifefactory, dpath: "data/lifefactory",      upd: lifefactoryUpdated },
    { chip: "Tela Book3",       title: "Tela Galaxy Book3", sub: "BA96-08462A · OLX + Enjoei · até R$ 1.000",    data: telaBook3,   dpath: "data/tela-galaxybook3", upd: telaBook3Updated },
    { chip: "Melanger",         title: "Melanger",          sub: "110V · OLX + Enjoei · R$ 1.000 – R$ 5.000",    data: melanger,    dpath: "data/melanger",         upd: melangerUpdated },
    { chip: "Buds4 Pro · pausado", title: "Galaxy Buds4 Pro — busca pausada", sub: "Histórico preservado · OLX, Enjoei e Mercado Livre", data: buds4Pro, dpath: "data/galaxy-buds4-pro", upd: buds4ProUpdated },
    { chip: "OnePlus Buds Pro 3", title: "OnePlus Buds Pro 3", sub: "OLX + Enjoei · R$ 300 – R$ 800",           data: onePlusBuds, dpath: "data/oneplus-buds-pro-3", upd: onePlusBudsUpdated },
    { chip: "Google Pixel Watch 4 · pausado", title: "Google Pixel Watch 4 — busca pausada", sub: "Histórico preservado · OLX + Enjoei · 45 mm · Wi‑Fi até R$ 2.000 · LTE até R$ 2.500", data: pixelWatch4, dpath: "data/google-pixel-watch-4", upd: pixelWatch4Updated },
    { chip: "Google Pixel Watch 5", title: "Google Pixel Watch 5", sub: "OLX + Enjoei · 45 mm · R$ 1.000 – R$ 2.200 · Wi‑Fi e LTE", data: pixelWatch5, dpath: "data/google-pixel-watch-5", upd: pixelWatch5Updated },
    { chip: "Oura Ring 5 · pausado",      title: "Oura Ring 5 — busca pausada",       sub: "Histórico preservado · OLX + Enjoei · tam 9-11 · R$ 1.800 – R$ 2.700",data: oura,           dpath: "data/oura-ring5",         upd: ouraUpdated },
    { chip: "Monitores OLED",   title: "Monitores OLED",    sub: "OLX c/ entrega + Enjoei · R$ 1.500 – R$ 3.000", data: oledMonitores,  dpath: "data/oled-monitores",     upd: oledMonitoresUpdated },
  ];

  // Ordenação e data do card vêm do ÚLTIMO ACHADO (report com novidade), não da
  // última coleta. data[0] é o achado mais recente (gather ordena desc). Fontes
  // sem achado vão para o fim, com a última coleta apenas como desempate.
  const DAY = 24 * 60 * 60 * 1000;
  for (const s of sources) {
    const top = s.data[0];
    const findTs = top ? (runTimestampFromFile(top.file)?.getTime() ?? null) : null;
    s.sortTs = findTs ?? s.upd.ts ?? null;
    s.stampFresh = s.sortTs != null && (Date.now() - s.sortTs) < DAY;
    s.hasFind = Boolean(s.data.recentItems?.length);
    s.stampLabel = s.hasFind ? (top.runLabel ?? top.date) : s.upd.label;
  }
  sources.sort((a, b) => {
    if (a.hasFind !== b.hasFind) return (b.hasFind ? 1 : 0) - (a.hasFind ? 1 : 0);  // com achados primeiro
    return (b.sortTs ?? -Infinity) - (a.sortTs ?? -Infinity);                       // depois pelo último achado
  });

  // Topo: apenas dois chips por plataforma (OLX, Enjoei), cada um agregando a
  // coleta mais recente entre todas as buscas daquela plataforma. As watchlists
  // combinadas (Dockstations, Fitbit, etc.) ficam de fora — ver platformsOf(). O
  // timestamp de cada busca específica vai dentro do próprio card (renderSection).
  const highlightItems = [];
  const seenHighlights = new Set();
  for (const source of sources) {
    if (!source.stampFresh) continue;
    for (const item of source.data.recentItems ?? []) {
      const key = `${item.isPrice ? "price" : "new"}:${item.url ?? item.title}`;
      if (seenHighlights.has(key)) continue;
      seenHighlights.add(key);
      const from = parseBrlPrice(item.priceFrom);
      const to = parseBrlPrice(item.priceTo);
      highlightItems.push({ ...item, priceDrop: item.isPrice && Number.isFinite(from) && Number.isFinite(to) && to < from, source: source.title });
    }
  }
  highlightItems.sort((left, right) => Number(right.priceDrop) - Number(left.priceDrop) || Number(right.isPrice) - Number(left.isPrice));
  const highlights = highlightItems.slice(0, HIGHLIGHT_MAX);
  const highlightsHtml = highlights.length
    ? `<section class="highlights"><div class="section-title"><div><h2>Destaques de hoje</h2><p>Novos anúncios e mudanças de preço das últimas 24 horas.</p></div><b>${highlights.length} achado${highlights.length > 1 ? "s" : ""}</b></div><ul>${highlights.map(renderHighlight).join("\n")}</ul></section>`
    : `<section class="highlights empty-highlights"><div class="section-title"><div><h2>Destaques de hoje</h2><p>Nenhum anúncio novo ou mudança de preço nas últimas 24 horas.</p></div></div></section>`;

  const platformChip = (label, platform) => {
    const members = sources.filter((s) => platformsOf(s.dpath).includes(platform) && s.upd.ts != null);
    if (!members.length) return `<span class="u"><b>${e(label)}</b> <time>—</time></span>`;
    const latest = members.reduce((a, b) => (b.upd.ts > a.upd.ts ? b : a));
    return `<span class="u${latest.upd.fresh ? " fresh" : ""}"><b>${e(label)}</b> <time>${e(latest.upd.label)}</time></span>`;
  };
  const chipsHtml = [
    platformChip("OLX", "olx"),
    platformChip("Enjoei", "enjoei"),
    platformChip("Mercado Livre", "mercadolivre"),
  ].join("\n");
  const activeSources = sources.filter((source) => source.hasFind);
  const emptySources = sources.filter((source) => !source.hasFind);
  const cardsHtml = activeSources
    .map((s) => renderSection(s.title, s.sub, s.data, s.dpath, { label: s.stampLabel, fresh: s.stampFresh }))
    .join("\n");
  const emptyCardsHtml = emptySources.length
    ? `<details class="empty-sources"><summary>Sem novidades recentes · ${emptySources.length} monitores</summary><div class="empty-grid">${emptySources.map((s) => renderSection(s.title, s.sub, s.data, s.dpath, { label: s.stampLabel, fresh: s.stampFresh })).join("\n")}</div></details>`
    : "";
  const healthHtml = health.sources.map((source) => {
    const updatedDate = source.updated_at ? new Date(source.updated_at) : null;
    const updated = updatedDate && !Number.isNaN(updatedDate.getTime()) ? formatDateTimeBrt(updatedDate) : "—";
    const history = source.history?.sample
      ? `<small>${source.history.sample} rodadas · ${source.history.complete ?? 0} completas · ${source.history.partial} parciais · ${source.history.deferred ?? 0} adiadas · ${source.history.blocked ?? 0} bloqueadas · ${source.history.failed} falhas</small>`
      : "";
    const datetime = updatedDate && !Number.isNaN(updatedDate.getTime()) ? ` datetime="${e(updatedDate.toISOString())}"` : "";
    const labels={success:'Completa',partial:'Parcial; resultados preservados',deferred:'Consultas adiadas; resultados preservados',blocked:'Bloqueio ou login exigido',failed:'Falha técnica'};
    const operational=labels[source.operational_status]?`<small>Última rodada: ${e(labels[source.operational_status])}</small>`:'';
    return `<div class="health ${e(source.state)}"><b>${e(source.label)}</b><span>${e(source.message)}</span>${operational}${history}<time${datetime}>${e(updated)}</time></div>`;
  }).join("\n");
  const healthCounts = health.sources.reduce((counts, source) => {
    counts[source.state] = (counts[source.state] ?? 0) + 1;
    return counts;
  }, {});
  const healthyCount = healthCounts.healthy ?? 0;
  const traffic=health.olx_traffic;
  const trafficDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const trafficUsage=traffic?.days?.[trafficDay]??{search:0,detail:0,watchlists:{}};
  const trafficHtml=traffic?`<section><h2>Orçamento da OLX</h2><ul>
    <li>Hoje: ${trafficUsage.search}/${traffic.limits.daily.search} buscas e ${trafficUsage.detail}/${traffic.limits.daily.detail} fichas</li>
    <li>Por rodada: até ${traffic.limits.round.search} buscas e ${traffic.limits.round.detail} fichas, somando todas as buscas da OLX</li>
    ${traffic.access_interval_ms!=null?`<li>Intervalo mínimo compartilhado: ${Number(traffic.access_interval_ms)/1000} segundos entre buscas e fichas</li>`:''}
    ${Object.entries(trafficUsage.watchlists).map(([name,usage])=>`<li>${e(name)}<span>${usage.search} buscas · ${usage.detail} fichas</span></li>`).join('')}
    </ul><p class="hint">Contagem iniciada em ${e(formatDateTimeBrt(new Date(traffic.tracking_started_at)))}. Tentativas também contam. Cache não consome acessos.</p></section>`:'';
  const attentionCount = health.sources.length - healthyCount;
  const healthSummary = `${healthyCount} ${healthyCount === 1 ? "saudável" : "saudáveis"} · ${attentionCount} em atenção`;
  const roundSummaryHtml = rounds.length ? `<details class="health-panel"><summary><span><b>Últimas rodadas</b><small>Execução, cobertura e entrega</small></span></summary><div class="health-grid">${rounds.map(round => {
    const sources = round.sources ?? [];
    const revisionNotice = round.revised_at ? '<p class="hint">Resumo revisto com os dados salvos; o WhatsApp anterior não foi reenviado.</p>' : '';
    const limited = sources.filter(source => source.summary?.coverage?.status !== 'complete' || source.summary?.execution !== 'success').length;
    const deliveryLabel = { sent: 'enviado', skipped: 'não enviado', pending: 'pendente', failed: 'falhou' }[round.delivery?.whatsapp] ?? 'não confirmado';
    return `<section><h2>${round.environment === 'ci' ? 'Enjoei no GitHub' : 'Coleta local'} · ${e(formatDateTimeBrt(new Date(round.completed_at)))}</h2>${revisionNotice}<p>${e(roundSummaryLine(round))} · ${limited} fonte(s) com limitações · WhatsApp: ${deliveryLabel}</p><ul>${sources.map(source => `<li>${e(collectionSummaryLine(source))}</li>`).join('')}</ul></section>`;
  }).join('')}</div></details>` : '';
  const collectionAlerts = collectionHealthAlerts(health);
  const collectionAlertHtml = collectionAlerts.length ? `<section class="collection-alert" role="status"><b>Coletas precisam de atenção</b><ul>${collectionAlerts.map(alert => `<li>${e(alert.message)}</li>`).join('')}</ul><p>A ausência de novidades depende da cobertura de cada fonte.</p></section>` : '';
  const healthPanelHtml = `${collectionAlertHtml}<details class="health-panel ${attentionCount ? "attention" : "ok"}"${collectionAlerts.some(alert => alert.automatic) ? ' open' : ''}><summary><span><b>Saúde da coleta</b><small>${e(healthSummary)}</small></span><strong>${attentionCount ? "Atenção" : "Operacional"}</strong></summary><div class="health-grid">${healthHtml}</div></details>`;
  const pendingNotifications = health.sources.find((source) => source.id === "notifications")?.outbox ?? [];
  const notificationGroups = groupPendingNotifications(pendingNotifications);
  const notificationsHtml = notificationGroups.length
    ? notificationGroups.map((item) => `<li><b>${e(item.channel)}</b> · ${item.count}× · ${e(item.error_label)} · ${e(item.status)}<br><span>${e(item.error_detail)}</span>${item.raw_detail ? `<details><summary>Detalhe técnico</summary><span>${e(item.raw_detail)}</span></details>` : ""}</li>`).join("\n")
    : "<li class=\"empty\">Nenhuma entrega pendente.</li>";
  const insightsHtml = priceInsights.length
    ? priceInsights.map((item) => `<li><a href="${e(item.url)}" target="_blank" rel="noopener noreferrer">${e(item.title)}</a><span>${e(item.source)} · atual <b>${formatBrlPrice(item.current)}</b> · mínimo <b>${formatBrlPrice(item.minimum)}</b> · ${item.observations} observação(ões)</span></li>`).join("\n")
    : "<li class=\"empty\">Ainda não há histórico suficiente para comparar preços.</li>";

  const triggerCommands = buildLocalTriggerCommands();
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Monitor</title>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{background:#0d1117;color:#e6edf3;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;padding:28px 24px;max-width:1680px;margin:0 auto}
.collection-alert{border:1px solid #9e6a03;background:#29210e;border-radius:8px;padding:12px 16px;margin-bottom:14px;color:#e3b341}.collection-alert ul{padding-left:18px;margin:6px 0}.collection-alert p{font-size:.8rem;color:#c9d1d9}
h1{font-size:1.3rem;color:#f0f6fc;margin-bottom:5px}
.meta{color:#8b949e;font-size:.8rem;margin-bottom:8px}
.updates{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:.8rem;margin-bottom:26px}
.updates .u{color:#8b949e;background:#161b22;border:1px solid #30363d;border-radius:6px;padding:3px 9px}
.updates .u b{color:#c9d1d9;font-weight:600}
.updates .u time{color:#58a6ff;font-variant-numeric:tabular-nums}
.updates .u.fresh{color:#3fb950;background:#0f2417;border-color:#238636}
.updates .u.fresh b{color:#56d364}
.updates .u.fresh time{color:#56d364}
.updates .u.fresh::before{content:"●";color:#3fb950;font-size:8px;margin-right:6px;vertical-align:middle}
.highlights{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:14px 16px;margin:0 0 14px}.empty-highlights{color:#8b949e}.section-title{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:8px}.section-title h2{font-size:.95rem;color:#f0f6fc}.section-title p{font-size:.75rem;color:#8b949e}.section-title>b{font-size:.72rem;color:#58a6ff;white-space:nowrap}.highlights ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:7px 18px;list-style:none}.highlight-item{display:flex;align-items:flex-start;gap:8px;min-width:0;padding-top:7px;border-top:1px solid #21262d;font-size:.78rem}.highlight-kind{font-size:.64rem;font-weight:700;border-radius:10px;padding:2px 7px;flex-shrink:0}.highlight-kind.new{color:#3fb950;background:#0f2417;border:1px solid #238636}.highlight-kind.price{color:#e3b341;background:#3d2b00;border:1px solid #9e6a03}.highlight-title{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.highlight-title a{color:#c9d1d9;text-decoration:none;font-weight:600}.highlight-title a:hover{color:#58a6ff}.highlight-title small{display:block;color:#8b949e;font-size:.68rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.highlights .ip,.highlights .price-change{margin-left:auto;flex-shrink:0}
.health-panel{margin:0 0 18px;border:1px solid #30363d;border-radius:8px;background:#161b22}.health-panel>summary{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 14px;cursor:pointer;list-style:none}.health-panel>summary::-webkit-details-marker{display:none}.health-panel>summary::before{content:"›";color:#8b949e;font-size:1.1rem;transition:transform .15s ease}.health-panel[open]>summary::before{transform:rotate(90deg)}.health-panel>summary>span{display:flex;align-items:baseline;gap:10px;min-width:0}.health-panel>summary b{color:#f0f6fc;font-size:.82rem}.health-panel>summary small{color:#8b949e;font-size:.72rem}.health-panel>summary strong{color:#e3b341;font-size:.72rem}.health-panel:not(:has(.health.stale,.health.blocked,.health.failed,.health.missing,.health.degraded,.health.partial))>summary strong{color:#3fb950}.health-panel .health-grid{padding:0 14px 14px}
.health-panel.ok>summary strong{color:#3fb950}.health-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(205px,1fr));gap:7px;margin:0 0 18px}
.health{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;align-items:baseline;padding:8px 10px;border:1px solid #30363d;border-radius:7px;background:#161b22;font-size:.72rem}
.health b{color:#c9d1d9}.health span{color:#8b949e}.health small{grid-column:1/-1;color:#8b949e}.health time{grid-column:1/-1;color:#8b949e;font-variant-numeric:tabular-nums}
.health::before{content:"●";font-size:9px}.health.healthy::before{color:#3fb950}.health.partial::before,.health.degraded::before{color:#e3b341}.health.stale::before{color:#f85149}.health.blocked::before,.health.failed::before,.health.missing::before{color:#ff7b72}
.ops{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin:0 0 18px}.ops section{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:12px}.ops h2{font-size:.82rem;margin-bottom:8px}.ops ul{list-style:none;display:grid;gap:7px}.ops li{font-size:.73rem;border-top:1px solid #21262d;padding-top:7px}.ops li:first-child{border-top:0;padding-top:0}.ops li a{color:#c9d1d9;text-decoration:none;font-weight:600}.ops li a:hover{color:#58a6ff}.ops li span{display:block;color:#8b949e;margin-top:2px}.ops .hint{font-size:.7rem;color:#8b949e;margin-top:10px}
.meta a{color:#58a6ff;text-decoration:none}
.meta a:hover{text-decoration:underline}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:18px;align-items:start}
.empty-sources{margin:18px 0;border:1px solid #30363d;border-radius:8px;background:#161b22}.empty-sources>summary{padding:10px 14px;color:#8b949e;font-size:.78rem;cursor:pointer;list-style:none}.empty-sources>summary::-webkit-details-marker{display:none}.empty-sources>summary::before{content:"›";display:inline-block;margin-right:7px;font-size:1rem;transition:transform .15s ease}.empty-sources[open]>summary::before{transform:rotate(90deg)}.empty-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:18px;padding:0 14px 14px}.empty-grid .sec{opacity:.86}
.sec{background:#161b22;border:1px solid #30363d;border-radius:8px;overflow:hidden}
.sh{padding:14px 16px 10px;border-bottom:1px solid #21262d}
.sh .shr{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.sh h2{font-size:.9rem;font-weight:600;color:#f0f6fc}
.sh small{font-size:.72rem;color:#8b949e}
.sd{font-size:.72rem;color:#8b949e;font-variant-numeric:tabular-nums;white-space:nowrap}
.sd.fresh{color:#3fb950}
.sb{padding:12px 14px}
.known-offers,.current-pending,.history-changes{margin-bottom:12px;border:1px solid #30363d;border-radius:6px;padding:8px 10px}
.known-offers>summary,.current-pending>summary,.history-changes>summary{cursor:pointer;color:#8b949e;font-size:.78rem}
.known-offers[open]>summary,.current-pending[open]>summary,.history-changes[open]>summary{margin-bottom:8px}
.empty{color:#8b949e;font-size:.8rem;padding:4px 0}
.card{border:1px solid #21262d;border-radius:6px;margin-bottom:10px;overflow:hidden}
.card:last-child{margin-bottom:0}
.ch{display:flex;justify-content:space-between;align-items:center;padding:7px 10px;background:#0d1117;gap:8px}
.cd{font-size:.73rem;color:#8b949e;white-space:nowrap}
.rl{color:#58a6ff;text-decoration:none;font-size:.7rem;margin-left:7px}
.rl:hover{text-decoration:underline}
.badges{display:flex;gap:5px;flex-shrink:0}
.badge{font-size:.68rem;font-weight:700;padding:2px 8px;border-radius:10px;white-space:nowrap}
.bn{background:#1a4a2e;color:#3fb950;border:1px solid #238636}
.bp{background:#3d2b00;color:#e3b341;border:1px solid #9e6a03}
.bw{background:#3d2b00;color:#e3b341;border:1px solid #9e6a03}
.ci{padding:5px 10px 8px}
.item{padding:7px 0;border-bottom:1px solid #21262d;font-size:.78rem}
.item:last-child{border-bottom:none}
.legacy-item{display:flex;align-items:center;gap:8px}
.machine-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:5px}
.machine-title{color:#c9d1d9;font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.machine-title a{color:#c9d1d9;text-decoration:none}
.machine-title a:hover{color:#58a6ff;text-decoration:underline}
.specs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px 10px;color:#8b949e}
.spec{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.spec b{color:#c9d1d9;font-weight:600}
.ops details{margin-top:4px;color:#8b949e}.ops details summary{cursor:pointer;font-size:.68rem}.ops details span{white-space:pre-wrap;overflow-wrap:anywhere}
.it{color:#c9d1d9;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.it a{color:#c9d1d9;text-decoration:none}
.it a:hover{color:#58a6ff;text-decoration:underline}
.ip{color:#58a6ff;font-weight:700;white-space:nowrap;font-size:.78rem}
.pf{color:#8b949e;text-decoration:line-through;font-size:.75rem}
.pt{color:#e3b341;font-weight:700;font-size:.75rem}
.price-change{display:inline-flex;flex-direction:column;align-items:flex-end;gap:1px}
.delta{display:inline-flex;align-items:center;gap:3px;font-size:.68rem;font-weight:700;line-height:1.1;padding:2px 6px;border-radius:10px;white-space:nowrap}
.delta.up{color:#d29922;background:#2d2106;border:1px solid #9e6a03}
.delta.down{color:#56d364;background:#0f2417;border:1px solid #238636}
.triggers{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}
.trig{font:inherit;font-size:.78rem;font-weight:600;color:#c9d1d9;background:#161b22;border:1px solid #30363d;border-radius:6px;padding:6px 12px;cursor:pointer;display:inline-flex;flex-direction:column;align-items:flex-start;gap:1px;text-decoration:none;line-height:1.25}
.trig:hover{border-color:#58a6ff;color:#58a6ff}
.trig:focus-visible,.rl:focus-visible,.meta a:focus-visible,.it a:focus-visible,.machine-title a:focus-visible{outline:2px solid #58a6ff;outline-offset:2px}
.trig .tip{display:block;font-size:.68rem;font-weight:400;color:#8b949e;white-space:nowrap}
.trig-copied{color:#3fb950!important;border-color:#238636!important}
@media (max-width:700px){body{padding:18px 12px;font-size:13px}.grid,.ops{grid-template-columns:minmax(0,1fr);gap:12px}.trig{width:100%;align-items:flex-start}.sh .shr{align-items:flex-start;flex-wrap:wrap}.cd{white-space:normal}.health-grid{grid-template-columns:minmax(0,1fr)}}
</style>
</head>
<body>
<h1>Monitor</h1>
<p class="meta">Última atualização por fonte (BRT) &nbsp;·&nbsp; <a href="https://github.com/${REPO}" target="_blank" rel="noopener noreferrer">ver repositório ↗</a></p>
<div class="triggers">
  <a class="trig" href="https://github.com/${REPO}/actions/workflows/monitor.yml" target="_blank" rel="noopener noreferrer" title="Abre a página do workflow no GitHub Actions — clique em &quot;Run workflow&quot; para disparar a coleta Enjoei (nuvem)">
    ▶ Disparar Enjoei <span class="tip">(GitHub Actions)</span>
  </a>
  <button type="button" class="trig" data-command="${e(triggerCommands.olx)}" onclick="copyTrigger(this, this.dataset.command)" title="Copia um comando PowerShell para rodar o OLX localmente (não roda em CI)">
    ▶ Disparar OLX <span class="tip">(copia comando local)</span>
  </button>
  <button type="button" class="trig" data-command="${e(triggerCommands.mercadoLivre)}" onclick="copyTrigger(this, this.dataset.command)" title="Copia um comando PowerShell para rodar o Mercado Livre localmente (usa perfil autenticado do navegador)">
    ▶ Disparar Mercado Livre <span class="tip">(copia comando local)</span>
  </button>
</div>
<script>
function copyTrigger(btn, cmd) {
  const original = btn.innerHTML;
  const done = () => {
    btn.classList.add('trig-copied');
    btn.innerHTML = '✓ Comando copiado';
    setTimeout(() => { btn.classList.remove('trig-copied'); btn.innerHTML = original; }, 2200);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(cmd).then(done).catch(() => window.prompt('Copie o comando:', cmd));
  } else {
    window.prompt('Copie o comando:', cmd);
  }
}
</script>
${highlightsHtml}
<div class="updates">
${chipsHtml}
</div>
${roundSummaryHtml}
${healthPanelHtml}
<div class="ops">
  ${trafficHtml}
  <section><h2>Preços acompanhados</h2><ul>${insightsHtml}</ul></section>
  <section><h2>Notificações</h2><ul>${notificationsHtml}</ul><button type="button" class="trig" data-command="${e(triggerCommands.notificacoes)}" onclick="copyTrigger(this, this.dataset.command)">Gerenciar pendências <span class="tip">(copia comando)</span></button><p class="hint">Use <code>--retry ID</code> ou <code>--discard ID</code> depois de listar a fila.</p></section>
</div>
<div class="grid">
${cardsHtml}
</div>
${emptyCardsHtml}
</body>
</html>`;
}

// Quais plataformas cada busca representa nos chips agregados do topo.
//
// As buscas combinadas (dockstations/fitbit/lifefactory/tela/melanger/buds/oura/
// oled) NAO alimentam chip nenhum. Elas cobrem OLX+Enjoei quando rodam localmente,
// mas no CI rodam so o Enjoei (SKIP_OLX=1) — e, ao contarem como "olx", faziam o
// chip do OLX exibir o horario de uma rodada que so tinha coletado Enjoei. Foi
// assim que o painel anunciou "OLX 25/07 08:01" enquanto a coleta real do OLX
// estava parada desde 20/07. Cada plataforma ja tem uma busca dedicada que roda na
// mesma passada das combinadas (data/olx no local, data/enjoei* no CI), entao
// restringir os chips a elas mantem o horario honesto sem perder informacao.
function platformsOf(dpath) {
  if (dpath === "data/olx") return ["olx"];
  if (dpath === "data/enjoei" || dpath.startsWith("data/enjoei-")) return ["enjoei"];
  if (dpath.startsWith("data/mercadolivre-")) return ["mercadolivre"];
  return [];
}

function renderHighlight(item) {
  const titleHtml = item.url
    ? `<a href="${e(item.url)}" target="_blank" rel="noopener noreferrer">${e(item.title)}</a>`
    : e(item.title);
  const kind = item.isPrice ? "Preço" : "Novo";
  const value = item.isPrice && item.priceFrom && item.priceTo
    ? priceChangeHtml(item)
    : item.price ? `<span class="ip">${e(item.price)}</span>` : "";
  const labels = item.priceLabels?.length ? `<small>${e(item.priceLabels.join(' · '))}</small>` : '';
  const observation = item.observationLabel ? `<small>${e(item.observationLabel)}</small>` : '';
  return `<li class="highlight-item"><span class="highlight-kind ${item.isPrice ? "price" : "new"}">${kind}</span><span class="highlight-title">${titleHtml}<small>${e(item.source)} · ${e(item.runLabel ?? "hoje")}</small>${labels}${observation}</span>${value}</li>`;
}

function renderFamilyExperiment(history) {
  const mean = (samples, key) => samples.length
    ? (samples.reduce((total, sample) => total + sample[key], 0) / samples.length).toLocaleString('pt-BR', {maximumFractionDigits: 1})
    : '—';
  const groups = OLX_FAMILY_EXPERIMENT.map(spec => {
    const terms = [spec.family, spec.id];
    const comparable = terms.map(term => (history[term] ?? []).filter(sample => sample.cpu_queries > 0));
    const ready = comparable.every(samples => samples.length >= 2);
    const rows = terms.map((term, index) => {
      const samples = comparable[index];
      const label = OLX_FAMILY_SEARCHES.find(search => search.id === term).query;
      const partial = samples.filter(sample => sample.partial_listings).length;
      return `<p class="hint"><b>${e(label)}</b> · ${samples.length} rodada(s) com busca por CPU · ${partial} com listagem parcial · médias por rodada: ${mean(samples, 'additional_candidates')} candidatos exclusivos, ${mean(samples, 'additional_validated')} validados entre eles, ${mean(samples, 'reads')} fichas lidas dos candidatos da consulta.</p>`;
    });
    return rows.join('') + `<p class="hint">${ready ? 'Amostra mínima atingida para esta família.' : 'Comparação preliminar. São necessárias duas rodadas de cada versão.'}</p>`;
  });
  return `<details class="history-changes"><summary>Histórico do teste de buscas por família</summary><p class="hint">As variantes com CPU saíram do rodízio. As buscas amplas de Helios Neo 16 e ROG Strix G16 são semanais. Exclusivos são candidatos até R$ 8.000 que as consultas por CPU da rodada não retornaram.</p>${groups.join('')}</details>`;
}

function renderSection(title, sub, reports, dpath, stampInfo) {
  const showSpecs = dpath === "data/olx" || dpath === "data/enjoei-notebooks" || dpath === "data/mercadolivre-notebooks";
  const cutoff = Date.now() - 24*3600_000;
  const fresh = reports.filter(report => (runTimestampFromFile(report.file)?.getTime() ?? 0) >= cutoff);
  const historical = reports.filter(report => !fresh.includes(report));
  const body = fresh.length === 0
    ? `<p class="empty">Nenhum anúncio novo ou mudança de preço nas últimas 24 horas.</p>`
    : fresh.map((r) => renderCard(r, dpath, showSpecs)).join("\n");
  const historyHtml = historical.length ? `<details class="history-changes"><summary>Histórico de novidades · ${historical.length} rodada(s)</summary>${historical.map(report => renderCard(report, dpath, showSpecs)).join('\n')}</details>` : '';
  const known = reports.currentReport;
  const recentUrls = new Set((reports.recentItems ?? []).map(item => item.url));
  const knownItems = (known?.newItems ?? []).filter(item => !recentUrls.has(item.url));
  const knownHtml = knownItems.length ? `<details class="known-offers"><summary>Ofertas já conhecidas · ${knownItems.length}</summary>
    <p class="empty">Sem nova descoberta. As datas abaixo são da evidência do anúncio.</p>
    <div class="ci">${knownItems.map(item => renderRow(item, false, showSpecs)).join('\n')}</div></details>` : '';
  const pendingHtml = reports.pendingReport
    ? `<details class="current-pending"><summary>Pendências atuais · ${reports.pendingReport.pendingCount}</summary>${renderCard(reports.pendingReport, dpath, showSpecs)}</details>` : '';
  const trackingHtml = reports.trackedPrices?.length ? `<details class="known-offers"><summary>Acompanhando preço pela listagem</summary>
    <div class="ci">${reports.trackedPrices.map(item => renderRow(item, false, false)).join('\n')}</div></details>` : '';
  // Data/hora do último achado desta busca, dentro do card (verde se < 24h).
  const stamp = stampInfo && stampInfo.label
    ? `<time class="sd${stampInfo.fresh ? " fresh" : ""}"${Number.isFinite(stampInfo.ts) ? ` datetime="${e(new Date(stampInfo.ts).toISOString())}"` : ""}>${e(stampInfo.label)}</time>`
    : "";
  return `<div class="sec">
  <div class="sh"><div class="shr"><h2>${e(title)}</h2>${stamp}</div><small>${e(sub)}${reports.length ? ` &nbsp;·&nbsp; últimos ${reports.length} com novidades` : ''}</small></div>
  <div class="sb">${reports.priceCoverage ? olxPriceCoverageLines(reports.priceCoverage).map(line => `<p class="hint">${e(line)}</p>`).join('') : ''}${reports.familyExperiment ? renderFamilyExperiment(reports.familyExperiment) : ''}${body}${knownHtml}${trackingHtml}${pendingHtml}${historyHtml}</div>
</div>`;
}

function renderCard(r, dpath, showSpecs) {
  const url = `${BLOB}/${dpath}/${r.file}`;
  const bn = r.newCount > 0
    ? `<span class="badge bn">${r.current ? "" : "+"}${r.newCount} ${r.current ? "ativo" : "novo"}${r.newCount > 1 ? "s" : ""}</span>`
    : "";
  const bp = r.priceCount > 0 ? `<span class="badge bp">${r.priceCount} preço${r.priceCount > 1 ? "s" : ""}</span>` : "";
  const bw = r.partial ? `<span class="badge bw" title="A coleta terminou, mas parte dos termos ou itens não pôde ser confirmada.">cobertura parcial</span>` : "";
  const bPending = r.pendingCount > 0 ? `<span class="badge bw">${r.pendingCount} pendente(s)</span>` : '';
  const rows = [
    ...r.newItems.map((i) => renderRow(i, false, showSpecs)),
    ...r.priceItems.map((i) => renderRow(i, true, showSpecs)),
  ].join("\n");
  const pendingRows = (r.pendingItems ?? []).filter(i => i.reviewState !== 'refresh_required').map(i => renderRow(i, false, showSpecs)).join('\n');
  const refreshRows = (r.pendingItems ?? []).filter(i => i.reviewState === 'refresh_required').map(i => renderRow(i, false, showSpecs)).join('\n');
  const runDate = runTimestampFromFile(r.file);
  const datetime = runDate ? ` datetime="${e(runDate.toISOString())}"` : "";
  return `<div class="card">
  <div class="ch">
    <time class="cd"${datetime}>${e(r.stateLabel ? `${r.stateLabel} · ${r.runLabel ?? r.date ?? '—'}` : r.runLabel ?? r.date ?? "—")}<a class="rl" href="${e(url)}" target="_blank" rel="noopener noreferrer">ver completo ↗</a></time>
    <div class="badges">${bw}${bn}${bp}${bPending}</div>
  </div>
  ${rows ? `<div class="ci">${rows}</div>` : ""}
  ${pendingRows ? `<details><summary>Pendentes de conferência — sem alerta de oferta válida</summary><div class="ci">${pendingRows}</div></details>` : ''}
  ${refreshRows ? `<details open><summary>Aguardando atualização — preço e disponibilidade não reconfirmados</summary><div class="ci">${refreshRows}</div></details>` : ''}
</div>`;
}

// Diferenca de preco (perspectiva de comprador): subiu = "+ R$ X" vermelho
// (ruim), desceu = "- R$ X" verde (bom). Retorna "" se nao der pra comparar
// ou se o valor nao mudou.
function priceDelta(priceFrom, priceTo) {
  const from = parseBrlPrice(priceFrom);
  const to = parseBrlPrice(priceTo);
  if (from == null || to == null || from === to) return "";
  const up = to > from;
  const abs = Math.abs(to - from);
  return `<span class="delta ${up ? "up" : "down"}" title="${up ? "subiu" : "caiu"}">${up ? "↑ subiu" : "↓ caiu"} ${formatBrlPrice(abs)}</span>`;
}

// Bloco de preco para uma mudanca: linha "de → para" com a diferenca embaixo.
function priceChangeHtml(item) {
  return `<span class="price-change"><span><span class="pf">${e(item.priceFrom)}</span> → <span class="pt">${e(item.priceTo)}</span></span>${priceDelta(item.priceFrom, item.priceTo)}</span>`;
}

function renderRow(item, isPrice, showSpecs) {
  const note = `${item.validationReason ? `<p class="empty">${e(item.validationReason)}</p>` : ''}${item.observationLabel ? `<p class="empty">${e(item.observationLabel)}</p>` : ''}${item.priceLabels?.length ? `<p class="hint">${e(item.priceLabels.join(' · '))}</p>` : ''}`;
  if (showSpecs && item.machine) return renderMachineRow(item, isPrice) + note;
  const titleHtml = item.url
    ? `<a href="${e(item.url)}" target="_blank" rel="noopener noreferrer">${e(item.title)}</a>`
    : e(item.title);
  if (isPrice && item.priceFrom && item.priceTo) {
    return `<div class="item legacy-item"><span class="it">${titleHtml}</span>${priceChangeHtml(item)}</div>`;
  }
  return `<div class="item legacy-item"><span class="it">${titleHtml}</span>${item.price ? `<span class="ip">${e(item.price)}</span>` : ""}</div>${note}`;
}

function renderMachineRow(item, isPrice) {
  const m = item.machine;
  const title = [m.brand, m.model].filter((x) => x && x !== "n/d").join(" ") || m.model || "n/d";
  const titleHtml = item.url
    ? `<a href="${e(item.url)}" target="_blank" rel="noopener noreferrer">${e(title)}</a>`
    : e(title);
  const gpu = m.gpu ?? "integrada/n/d";
  const priceHtml = isPrice && item.priceFrom && item.priceTo
    ? priceChangeHtml(item)
    : item.price ? `<span class="ip">${e(item.price)}</span>` : "";
  return `<div class="item">
  <div class="machine-head"><span class="machine-title">${titleHtml}</span>${priceHtml}</div>
  <div class="specs">
    <span class="spec">CPU <b>${e(m.cpu)}</b></span>
    <span class="spec">RAM <b>${e(m.ram)}</b></span>
    <span class="spec">SSD <b>${e(m.ssd)}</b></span>
  <span class="spec">GPU <b>${e(gpu)}</b></span>
  </div>
</div>`;
}
