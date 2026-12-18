import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWhatsAppMessage } from '../scripts/run-monitors-and-notify.mjs';

const NOW = new Date('2026-12-15T19:02:00.000Z');
const DETAILS = 'Detalhes completos: https://almeida3339.github.io/olx-daily/';

function coverage(overrides = {}) {
  return {
    status: 'complete', scheduled: 1, completed: 1, incomplete: 0, deferred: 0,
    pending_candidates: 0, pending_descriptions: 0, pending_details: 0, ...overrides,
  };
}

function source(label, summary, counts = {}) {
  return {
    label,
    newCount: counts.newCount ?? summary?.findings?.new_items?.length ?? 0,
    priceCount: counts.priceCount ?? summary?.findings?.price_changes?.length ?? 0,
    summary,
  };
}

test('rodada sem achados, com adiamentos e pendências, vira uma linha e o link', () => {
  const round = {
    execution: 'success',
    sources: [
      source('OLX Notebooks', { execution: 'success', coverage: coverage({ status: 'partial', scheduled: 7, completed: 7, pending_candidates: 37, pending_descriptions: 36 }) }),
      source('Lifefactory', { execution: 'success', coverage: coverage({ deferred: 1 }) }),
      source('Tela Book3', { execution: 'success', coverage: coverage({ deferred: 1 }) }),
      source('OnePlus Buds Pro 3', { execution: 'success', coverage: coverage({ scheduled: 3, completed: 3, deferred: 3 }) }),
      source('Google Pixel Watch 5', { execution: 'success', coverage: coverage({ deferred: 1 }) }),
      source('Monitores OLED', { execution: 'success', coverage: coverage({ pending_candidates: 1, deferred: 10 }) }),
    ],
  };
  const message = buildWhatsAppMessage(round.sources, [], round, NOW);
  assert.equal(message, [
    '📦 OLX 15/12 16:02 — nada novo.',
    DETAILS,
  ].join('\n'));
});

test('achados ficam agrupados por fonte, com preço antigo e link, sem contadores', () => {
  const round = {
    execution: 'success',
    sources: [
      source('OLX Notebooks', {
        execution: 'success',
        coverage: coverage({ status: 'partial', scheduled: 7, completed: 7, pending_candidates: 37 }),
        findings: {
          new_items: [{
            title: 'Notebook Helios Neo 16', price_brl: 6500,
            price_labels: ['Atende aos filtros'],
            url: 'https://sp.olx.com.br/notebook-helios',
          }],
          price_changes: [{
            title: 'Predator Helios', price_brl: 8199, previous_price_brl: 8299,
            url: 'https://rj.olx.com.br/predator',
          }],
        },
      }),
      source('Lifefactory', {
        execution: 'success',
        coverage: coverage({ deferred: 1 }),
        findings: { new_items: [], price_changes: [] },
      }),
      source('Tela Book3', {
        execution: 'success',
        coverage: coverage(),
        findings: {
          new_items: [{ title: 'Tela Galaxy Book3', price_brl: 400, url: 'https://www.olx.com.br/tela-book3' }],
          price_changes: [],
        },
      }),
    ],
  };
  round.sources[1].newCount = 0;
  round.sources[1].priceCount = 0;
  const message = buildWhatsAppMessage(round.sources, [], round, NOW);
  assert.equal(message, [
    '📦 OLX 15/12 16:02',
    'OLX Notebooks',
    'Notebook Helios Neo 16 — R$ 6.500,00 — https://sp.olx.com.br/notebook-helios',
    'Predator Helios — R$ 8.299,00 → R$ 8.199,00 — https://rj.olx.com.br/predator',
    '',
    'Tela Book3',
    'Tela Galaxy Book3 — R$ 400,00 — https://www.olx.com.br/tela-book3',
    DETAILS,
  ].join('\n'));
  assert.doesNotMatch(message, /consultas|candidatos|fichas|adiad|limitaç|Atende aos filtros|novo\(s\)/);
});

test('relatório antigo ainda vira título, preço e link', () => {
  const tela = {
    label: 'Tela Book3',
    newCount: 1,
    priceCount: 1,
    newSec: '## Novos produtos',
    priceSec: '## Mudanças de preço',
    report: [
      '# Tela',
      '## Novos produtos',
      '- R$ 400,00 — Tela Galaxy Book3 (book3) —  — https://www.olx.com.br/tela-book3',
      '',
      '## Mudanças de preço',
      '- R$ 500,00 → R$ 450,00 — Tela usada (book3) — São Paulo — https://www.enjoei.com.br/p/tela',
      '',
      '## Já vistos e ativos',
      '- R$ 10,00 — Não alertar — https://www.olx.com.br/visto',
    ].join('\n'),
  };
  const message = buildWhatsAppMessage([tela], [], { execution: 'success', sources: [] }, NOW);
  assert.match(message, /Tela Book3\nTela Galaxy Book3 \(book3\) — R\$ 400,00 — https:\/\/www\.olx\.com\.br\/tela-book3/);
  assert.match(message, /Tela usada \(book3\) — R\$ 500,00 → R\$ 450,00 — https:\/\/www\.enjoei\.com\.br\/p\/tela/);
  assert.doesNotMatch(message, /Não alertar|São Paulo/);
});

test('falha ou coleta pela metade acrescenta uma linha de aviso, sem o log da busca', () => {
  const quiet = {
    execution: 'success',
    sources: [source('OLX Notebooks', { execution: 'success', coverage: coverage({ scheduled: 7, completed: 7, pending_candidates: 4 }) })],
  };
  const failed = buildWhatsAppMessage(quiet.sources, ['OLX: page.goto net::ERR_ABORTED Call log: navigating'], { ...quiet, execution: 'failed' }, NOW);
  assert.equal(failed, [
    '📦 OLX 15/12 16:02 — nada novo.',
    'Aviso: coleta incompleta nesta rodada.',
    DETAILS,
  ].join('\n'));
  assert.doesNotMatch(failed, /page\.goto|Call log|Erros:/);

  const partial = {
    execution: 'success',
    sources: [source('Monitores OLED', { execution: 'success', coverage: coverage({ scheduled: 8, completed: 2, incomplete: 6 }) })],
  };
  const incomplete = buildWhatsAppMessage(partial.sources, [], partial, NOW);
  assert.match(incomplete, /nada novo\.\nAviso: coleta incompleta nesta rodada\./);
  assert.doesNotMatch(incomplete, /2\/8|consultas/);

  const blocked = buildWhatsAppMessage(
    [source('OLX Notebooks', {
      execution: 'blocked',
      coverage: coverage(),
      findings: { new_items: [{ title: 'Notebook salvo', price_brl: 7000, url: 'https://sp.olx.com.br/salvo' }], price_changes: [] },
    })],
    [],
    { execution: 'success', sources: [source('OLX Notebooks', { execution: 'blocked', coverage: coverage() })] },
    NOW,
  );
  assert.match(blocked, /^📦 OLX 15\/12 16:02\nAviso: coleta incompleta nesta rodada\.\nOLX Notebooks\nNotebook salvo — R\$ 7\.000,00 — https:\/\/sp\.olx\.com\.br\/salvo/);
});

test('o limite de tamanho preserva o link do painel e não corta a URL de um anúncio', () => {
  const items = Array.from({ length: 30 }, (_, index) => ({
    title: `Notebook muito longo número ${index} `.repeat(4),
    price_brl: 5000 + index,
    url: `https://sp.olx.com.br/informatica/notebooks/anuncio-${index}-${'x'.repeat(80)}`,
  }));
  const notebooks = source('OLX Notebooks', {
    execution: 'success',
    coverage: coverage({ scheduled: 7, completed: 7 }),
    findings: { new_items: items, price_changes: [] },
  });
  const buds = source('OnePlus Buds Pro 3', {
    execution: 'success',
    coverage: coverage(),
    findings: {
      new_items: [{ title: 'Buds que não cabem', price_brl: 10, url: `https://www.olx.com.br/${'y'.repeat(1400)}` }],
      price_changes: [],
    },
  });
  const message = buildWhatsAppMessage([notebooks, buds], [], { execution: 'success', sources: [notebooks, buds] }, NOW);
  assert.ok(message.length <= 1500, `mensagem com ${message.length} caracteres`);
  assert.ok(message.endsWith(DETAILS));
  assert.match(message, /há mais achados no painel\./);
  assert.doesNotMatch(message, /OnePlus Buds Pro 3/);
  for (const line of message.split('\n')) {
    for (const url of line.match(/https?:\/\/\S+/g) ?? []) assert.doesNotMatch(url, /…/);
  }
  assert.match(message, /Notebook muito longo número 0/);
  assert.doesNotMatch(message, /consultas completas|candidatos pendentes/);
});
