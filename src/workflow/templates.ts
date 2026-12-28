// Places to start. Every number here is an assumption that can be changed on the canvas.

import type { Component, Connection, Workflow } from './contract.ts'

const wire = (text: string): Connection => { const [, from, port, to] = /^(.+)\.(\w+)>(.+)$/.exec(text)!; return { from, port: port as Connection['port'], to } }
const source = (id: string, name: string, provider: string, gives: string[], more: Partial<Extract<Component, { type: 'source' }>> = {}): Component => ({ id, name, type: 'source', provider, gives, perItem: 1, unitMicros: 0, passRate: 1, ...more })
const base = (name: string, components: Component[], wires: string[], note: string): Workflow => ({ schemaVersion: 2, name, per: 'run', components, connections: wires.map(wire), evidence: null, note })

/** Two sources that each give both fields, wired to ask one for each. */
const reuse = (name: string, items: number, [a, b]: [[string, string], [string, string]], [first, second]: [string, string], work: string, note: string, micros = 0) => {
  const paid = micros > 0
  return base(name, [
    { id: 'input', name: 'Inputs', type: 'input', items },
    source(a[0], a[1], a[0], [first], { unitMicros: micros }), source(b[0], b[1], b[0], [first, second], { unitMicros: paid ? 800 : 0 }),
    { id: 'derive', name: work, type: 'transform', takes: [first], gives: [second], unitMicros: paid ? 10 : 0 },
    { id: 'first', name: first, type: 'output', takes: [first] }, { id: 'second', name: second, type: 'output', takes: [second] },
  ], [`input.items>${a[0]}`, `input.items>${b[0]}`, `${a[0]}.data>first`, `${b[0]}.data>second`], note)
}

export const BLANK: Workflow = base('Untitled workflow', [{ id: 'input', name: 'Inputs', type: 'input', items: 1000 }, { id: 'output', name: 'Result', type: 'output', takes: [] }], [], '')

export const TEMPLATES: { id: string; about: string; workflow: Workflow }[] = [
  { id: 'fx', about: 'One rate, two places to get it', workflow: base('Exchange rate with a backup', [
    { id: 'input', name: 'Publication dates', type: 'input', items: 20 },
    source('ecb', 'European Central Bank', 'ecb', ['EUR/USD rate'], { passRate: 0.92 }), source('frankfurter', 'Frankfurter', 'frankfurter', ['EUR/USD rate'], { passRate: 0.92 }),
    { id: 'check', name: 'Check the rate', type: 'check', rule: 'Right date, and dollars for one euro.' },
    { id: 'output', name: 'Daily rate', type: 'output', takes: ['EUR/USD rate'] },
  ], ['input.items>ecb', 'ecb.data>check', 'check.pass>output', 'check.fail>frankfurter', 'frankfurter.data>output'], 'Both services publish the same central bank rate. The second helps when delivery fails, not when the bank publishes nothing.') },
  { id: 'equity', about: 'Three datasets from one or more requests', workflow: base('Stock prices at three intervals', [
    { id: 'input', name: 'Symbols', type: 'input', items: 10 },
    source('five-api', 'Alpaca, 5 min', 'alpaca', ['5 min bars'], { perItem: 4, unitMicros: 2000 }), source('thirty-api', 'Alpaca, 30 min', 'alpaca', ['30 min bars'], { unitMicros: 2000 }), source('daily-api', 'Alpha Vantage, daily', 'alpha-vantage', ['Daily bars'], { unitMicros: 2000 }),
    { id: 'rollup', name: 'Roll up bars', type: 'transform', takes: ['5 min bars'], gives: ['30 min bars', 'Daily bars'], unitMicros: 1000 },
    { id: 'five', name: '5 min dataset', type: 'output', takes: ['5 min bars'] }, { id: 'thirty', name: '30 min dataset', type: 'output', takes: ['30 min bars'] }, { id: 'daily', name: 'Daily dataset', type: 'output', takes: ['Daily bars'] },
  ], ['input.items>five-api', 'input.items>thirty-api', 'input.items>daily-api', 'five-api.data>five', 'thirty-api.data>thirty', 'daily-api.data>daily'], '20 full trading sessions for each symbol, 500 bars to a page. Check the feed, time zone and permissions before relying on rolled-up bars.') },
  { id: 'split-prices', about: 'Split traffic across two routes with independent backups', workflow: base('Four-source stock prices', [
    { id: 'input', name: 'Symbol and date', type: 'input', items: 1000 },
    { id: 'traffic', name: 'Split traffic', type: 'split', share: 0.8 },
    source('yahoo', 'Yahoo Finance', 'yahoo-finance', ['Close'], { passRate: 0.94 }),
    source('alpaca', 'Alpaca', 'alpaca', ['Close'], { passRate: 0.98, unitMicros: 300 }),
    { id: 'check-a', name: 'Check Yahoo', type: 'check', rule: 'Closing price is available.' },
    { id: 'check-b', name: 'Check Alpaca', type: 'check', rule: 'Closing price is available.' },
    source('twelve', 'Twelve Data', 'twelve-data', ['Close'], { passRate: 0.97, unitMicros: 500 }),
    source('alpha', 'Alpha Vantage', 'alpha-vantage', ['Close'], { passRate: 0.96, unitMicros: 800 }),
    { id: 'output', name: 'Daily closes', type: 'output', takes: ['Close'] },
  ], ['input.items>traffic', 'traffic.a>yahoo', 'traffic.b>alpaca', 'yahoo.data>check-a', 'alpaca.data>check-b',
    'check-a.pass>output', 'check-b.pass>output', 'check-a.fail>twelve', 'twelve.data>output', 'check-b.fail>alpha', 'alpha.data>output'],
  'Prices and success rates are illustrative. Try a Yahoo outage, then change the traffic split to see how often the backups run.') },
  { id: 'news', about: 'Headline and publisher', workflow: reuse('News headlines', 20, [['gnews', 'GNews'], ['the-news-api', 'The News API']], ['Headline', 'Publisher'], 'Read the publisher', 'Separate searches may return different stories. Check delays and usage rights on free plans.') },
  { id: 'definitions', about: 'Meaning and word class', workflow: reuse('Word definitions', 20, [['dictionary-dev', 'DictionaryAPI.dev'], ['free-dictionary', 'FreeDictionaryAPI.com']], ['Definition', 'Part of speech'], 'Read the word class', 'Match the part of speech to the chosen meaning. Credit Wiktionary and the dictionary service.') },
  { id: 'weather', about: 'Celsius and Fahrenheit', workflow: reuse('Temperatures', 1000, [['open-meteo', 'Open-Meteo'], ['weatherapi', 'WeatherAPI']], ['Celsius', 'Fahrenheit'], 'Convert to Fahrenheit', 'Use the same place, time and forecast model for both.', 500) },
  { id: 'papers', about: 'Title and authors', workflow: reuse('Research papers', 1000, [['crossref', 'Crossref'], ['openalex', 'OpenAlex']], ['Title', 'Authors'], 'Read the authors', 'A missing author list still needs a separate lookup.', 500) },
  { id: 'books', about: 'Edition and publisher', workflow: reuse('Book details', 1000, [['open-library', 'Open Library'], ['google-books', 'Google Books']], ['Edition', 'Publisher'], 'Read the publisher', 'Match the ISBN and edition before reusing details.', 500) },
]

export { FORMATS } from '../../dummy/engine/workflow.ts'
