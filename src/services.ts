// What the built-in services need beyond an address: how a key is sent, how the right record is picked, and what isn't an error.
// It follows backend/adapters.py, which is what a benchmark really calls. A test keeps the list of services in step.

import type { Provider } from './backend/contract.ts'

interface Known {
  /** The name its key goes by in .env.example, when that isn't the service's own name. */
  variable?: string
  /** For a key that is sent in a way of its own. */
  keys?: { name: string; sent: string }[]
  /** Not a plain web request. */
  library?: string
  /** What the answer comes as, when it isn't one JSON object. */
  format?: string
  /** How to find the right record before reading any field. */
  pick?: string
  /** How inputs change before they go into the address. */
  inputs?: string
  notes?: string[]
}
const NEWS = 'Use the first article. An empty list is no match, and so is a title of "[Removed]".'
export const SERVICES: Record<string, Known> = {
  ecb: { format: 'CSV', pick: 'Use the row where TIME_PERIOD is {date}, CURRENCY is USD and CURRENCY_DENOM is EUR. No such row is no match, which is normal on weekends and holidays.', notes: ['It can take over 20 seconds, so keep the long timeout.'] },
  frankfurter: { format: 'JSON list', pick: 'Use the entry where date is {date}, base is EUR and quote is USD. No such entry is no match.' },
  coinbase: { inputs: 'Send the asset in capitals, such as BTC.' },
  kraken: { inputs: 'Send the asset in capitals. Bitcoin is XBT here, not BTC.', pick: 'Use the first value inside result, because its name differs from the pair that was asked for. A non-empty error list is no match.' },
  bitstamp: { inputs: 'Send the asset in small letters, such as btc.' },
  'open-meteo': {}, weatherapi: { variable: 'WEATHERAPI_KEY' }, openweather: {}, crossref: {}, openalex: {},
  'hacker-news': { pick: 'The answer has to have type "story" and the id that was asked for, and not be deleted or dead. Anything else, or null, is no match.' },
  'hn-algolia': { pick: 'The answer has to have type "story" and the id that was asked for. Anything else is no match.' },
  'dictionary-dev': { format: 'JSON list', pick: 'Use the first entry. Its word has to be {word}, otherwise it is no match.' },
  'free-dictionary': { pick: 'Its word has to be {word}, otherwise it is no match.' },
  newsapi: { variable: 'NEWSAPI_KEY', pick: `The articles are in the list called articles. ${NEWS}`, notes: ['A code of "rateLimited" means the allowance is used up, whatever the status is.'] },
  gnews: { pick: `The articles are in the list called articles. ${NEWS}` },
  'the-news-api': { variable: 'THE_NEWS_API_KEY', pick: `The articles are in the list called data. ${NEWS}`, notes: ['Status 402, or an error code of "usage_limit_reached", means the allowance is used up.'] },
  'alpha-vantage': { pick: 'Open "Time Series (Daily)" and use the entry whose name is {date}. No such entry is no match.', notes: ['It answers with status 200 when something is wrong. "Note", or "Information" about a rate limit, means the allowance is used up. Any other "Information" means the request was refused. "Error Message" is no match.', 'The field names have a number and a dot in them, such as "4. close".'] },
  'twelve-data': { keys: [{ name: 'TWELVE_DATA_API_KEY', sent: 'in the Authorization header, as the word apikey, a space, then the key' }], pick: 'Use the entry in values whose datetime starts with {date}. No such entry is no match.', notes: ['It answers with status 200 when something is wrong. A code of 429 means the allowance is used up, and a status of "error" is no match.', 'Numbers arrive as text, so convert them.'] },
  alpaca: { keys: [{ name: 'APCA_API_KEY_ID', sent: 'in the APCA-API-KEY-ID header' }, { name: 'APCA_API_SECRET_KEY', sent: 'in the APCA-API-SECRET-KEY header' }], pick: 'Use the entry in bars whose t starts with {date}. No such entry is no match.', notes: ['The feed parameter decides what an account may see. The free plan allows iex, and sip only for data older than 15 minutes.', 'If next_page_token is set, the answer is incomplete. Ask for the next page, or for a shorter range.'] },
  'yahoo-finance': { library: 'the yfinance package for Python, version 1.9.0', pick: 'Ask for history from {date} to the day after, with an interval of 1d, auto_adjust off and actions off. Use the row for {date}. No row is no match.', notes: ['yfinance is unofficial. Check Yahoo’s terms before using it for anything beyond development.', 'It can’t be called as a plain web address.'] },
  'google-finance': { keys: [{ name: 'SERPAPI_API_KEY', sent: 'as the api_key parameter' }], inputs: 'Send the ticker and its exchange, such as AAPL:NASDAQ or IBM:NYSE.', pick: 'Use the point in graph whose date is {date} and whose currency is USD. Never use a neighboring day. No such point is no match.', notes: ['This is SerpApi reading Google Finance, not a Google service. It only covers the past month.'] },
}

const plain = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'SERVICE'
/** Where a program finds the key. Keys themselves are never in anything this site writes out. */
export function keysOf(p: Pick<Provider, 'id' | 'name' | 'auth' | 'authName' | 'own'>): { name: string; sent: string }[] {
  if (p.auth === 'none') return []
  return SERVICES[p.id]?.keys ?? [{ name: SERVICES[p.id]?.variable ?? `${plain(p.own ? p.name : p.id)}_API_KEY`, sent: p.auth === 'bearer' ? 'as a bearer token in the Authorization header' : p.auth === 'header' ? `in the ${p.authName} header` : `as the ${p.authName} parameter` }]
}
