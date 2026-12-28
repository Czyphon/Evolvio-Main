BEGIN IMMEDIATE;

CREATE TABLE IF NOT EXISTS api_catalog (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  workload TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('public', 'free_key', 'fixture_only')),
  endpoint TEXT,
  sample_url TEXT,
  authentication TEXT NOT NULL,
  documentation_url TEXT NOT NULL,
  usage_url TEXT NOT NULL,
  notes TEXT NOT NULL,
  CHECK ((endpoint IS NULL) = (access = 'fixture_only')),
  CHECK (sample_url IS NULL OR access = 'public')
) STRICT;

INSERT INTO api_catalog (
  id, name, workload, access, endpoint, sample_url, authentication, documentation_url, usage_url, notes
) VALUES
  (
    'yahoo-finance', 'Yahoo Finance via yfinance', 'equity_daily_bars', 'public',
    'yfinance://Ticker/{symbol}/history?date={date}&interval=1d', NULL,
    'No API key. Unofficial Python client for authorized development use.',
    'https://ranaroussi.github.io/yfinance/',
    'https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html',
    'Unadjusted OHLCV via yfinance at 1m, 2m, 5m, 15m, 30m, 60m, 90m, 1h, 1d, 5d, 1wk, 1mo and 3mo. Use a pipeline for multiple symbols or dates. Matched benchmarks use daily bars. Review Yahoo terms and obtain required permissions.'
  ),
  (
    'google-finance', 'Google Finance via SerpApi', 'equity_daily_bars', 'free_key',
    'https://serpapi.com/search.json?engine=google_finance&q={symbol}&window=1M&hl=en', NULL,
    'SerpApi key via Python client',
    'https://serpapi.com/google-finance-api',
    'https://serpapi.com/pricing',
    'Development adapter for a recent daily USD chart price and available volume. Use NASDAQ tickers or specify the exchange, for example IBM:NYSE. Free plan includes 250 monthly searches. Confirm usage rights.'
  ),
  (
    'twelve-data', 'Twelve Data', 'equity_daily_bars', 'free_key',
    'https://api.twelvedata.com/time_series', NULL,
    'Twelve Data API key',
    'https://twelvedata.com/docs/market-data/time-series',
    'https://twelvedata.com/pricing',
    'Basic includes 8 credits per minute and 800 per day for internal non-display use. Check exchange and plan rights before retaining or displaying data.'
  ),
  (
    'alpha-vantage', 'Alpha Vantage', 'equity_daily_bars', 'free_key',
    'https://www.alphavantage.co/query?function=TIME_SERIES_DAILY', NULL,
    'API key in the apikey query parameter',
    'https://www.alphavantage.co/documentation/#daily',
    'https://www.alphavantage.co/terms_of_service/',
    'The standard free tier allows 25 requests per day. Compact raw daily bars give the latest 100 observations. Check commercial rights before any pilot.'
  ),
  (
    'alpaca', 'Alpaca Market Data', 'equity_daily_bars', 'free_key',
    'https://data.alpaca.markets/v2/stocks/{symbol}/bars', NULL,
    'APCA-API-KEY-ID and APCA-API-SECRET-KEY headers',
    'https://docs.alpaca.markets/us/reference/stockbarsingle-1',
    'https://docs.alpaca.markets/us/docs/about-market-data-api',
    'US equity bars from 1–59 minutes, 1–23 hours, daily, weekly and 1, 2, 3, 4, 6 or 12 months. Trials and pipelines use IEX. For SIP on Basic, end the requested window at least 15 minutes ago. Record the feed and verify market data rights.'
  ),
  (
    'ecb', 'European Central Bank', 'fx_daily_reference_rate', 'public',
    'https://data-api.ecb.europa.eu/service/data/EXR',
    'https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?startPeriod=2024-01-02&endPeriod=2024-01-02&format=csvdata',
    'No API key',
    'https://data.ecb.europa.eu/help/api/data',
    'https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html',
    'Daily reference rates. The sample is USD per EUR from the ECB EXR series. Cite the ECB as the source.'
  ),
  (
    'frankfurter', 'Frankfurter', 'fx_daily_reference_rate', 'public',
    'https://api.frankfurter.dev/v2/providers/ecb/rates',
    'https://api.frankfurter.dev/v2/providers/ecb/rates?base=EUR&quotes=USD&date=2024-01-02',
    'No API key',
    'https://frankfurter.dev/providers/ecb/',
    'https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html',
    'The endpoint is scoped to ECB data. It can be compared with the ECB endpoint for delivery and parity using the same underlying rate.'
  ),
  (
    'sec-edgar', 'SEC EDGAR', 'company_facts', 'public',
    'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json', NULL,
    'No API key. Send an identifying User-Agent with a monitored contact address.',
    'https://www.sec.gov/search-filings/edgar-application-programming-interfaces',
    'https://www.sec.gov/about/developer-resources',
    'Financial-statement facts by ten-digit CIK. Apply SEC fair-access limits across workers and pin the filing, unit and reporting period for comparisons.'
  ),
  ('coinbase', 'Coinbase', 'crypto_usd', 'public', 'https://api.coinbase.com/v2/prices/{asset}-USD/spot', NULL, 'No API key', 'https://docs.cdp.coinbase.com/coinbase-app/track-apis/prices', 'https://docs.cdp.coinbase.com/coinbase-app/track-apis/prices', 'Indicative spot quotes. Compare freshness with exchange trades, allowing for spreads.'),
  ('kraken', 'Kraken', 'crypto_usd', 'public', 'https://api.kraken.com/0/public/Ticker?pair={asset}USD', NULL, 'No API key', 'https://docs.kraken.com/api/docs/rest-api/get-ticker-information/', 'https://docs.kraken.com/api/docs/rest-api/get-ticker-information/', 'Last trade and bid/ask on Kraken. Venue-specific prices can differ.'),
  ('bitstamp', 'Bitstamp', 'crypto_usd', 'public', 'https://www.bitstamp.net/api/v2/ticker/{asset}usd/', NULL, 'No API key', 'https://www.bitstamp.net/api/', 'https://www.bitstamp.net/api/', 'Last trade on a supported USD market. Confirm each symbol is listed.'),
  ('coingecko', 'CoinGecko', 'crypto_usd', 'free_key', 'https://api.coingecko.com/api/v3/simple/price', NULL, 'Demo API key', 'https://www.coingecko.com/en/api/pricing', 'https://www.coingecko.com/en/api/pricing', 'Aggregated prices by coin ID. Check attribution and refresh cadence.'),
  ('fred', 'FRED', 'economic_series', 'free_key', 'https://api.stlouisfed.org/fred/series/observations', NULL, 'FRED key', 'https://fred.stlouisfed.org/docs/api/fred/', 'https://fred.stlouisfed.org/docs/api/fred/', 'Macroeconomic series with vintage dates. Check each underlying source license.'),
  ('treasury', 'US Treasury Fiscal Data', 'economic_series', 'public', 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny', NULL, 'No API key', 'https://fiscaldata.treasury.gov/api-documentation/', 'https://fiscaldata.treasury.gov/api-documentation/', 'Daily debt totals and historical public finance series.'),
  ('bls', 'US Bureau of Labor Statistics', 'economic_series', 'public', 'https://api.bls.gov/publicAPI/v1/timeseries/data/{series}', NULL, 'No API key', 'https://www.bls.gov/developers/', 'https://www.bls.gov/developers/', 'Inflation and labor time series. Use published series IDs and check revisions.'),
  ('bank-canada', 'Bank of Canada Valet', 'economic_series', 'public', 'https://www.bankofcanada.ca/valet/observations/{series}/json', NULL, 'No API key', 'https://www.bankofcanada.ca/valet/docs', 'https://www.bankofcanada.ca/valet/docs', 'Canadian rates and indicators by series. Verify quote direction and publication day.'),
  ('exchange-rate', 'ExchangeRate-API Open', 'fx_latest', 'public', 'https://open.er-api.com/v6/latest/{base}', NULL, 'No API key', 'https://www.exchangerate-api.com/docs/free', 'https://www.exchangerate-api.com/docs/free', 'Daily currency snapshot. Cache until the next update and provide attribution.'),
  ('world-bank', 'World Bank', 'country_profile', 'public', 'https://api.worldbank.org/v2/country/{code}?format=json', NULL, 'No API key', 'https://datahelpdesk.worldbank.org/knowledgebase/articles/898590-country-api-queries', 'https://datahelpdesk.worldbank.org/knowledgebase/articles/898590-country-api-queries', 'Country codes, capital and income grouping. Exclude aggregate regions.'),
  ('rest-countries', 'REST Countries', 'country_profile', 'public', 'https://restcountries.com/v3.1/alpha/{code}', NULL, 'No API key', 'https://restcountries.com/', 'https://restcountries.com/', 'Country names and translations. Verify API version and permitted use before integration.'),
  ('open-meteo', 'Open-Meteo', 'current_weather', 'public', 'https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m', NULL, 'No API key', 'https://open-meteo.com/en/docs', 'https://open-meteo.com/en/docs', 'Model temperature at a coordinate. Free access for non-commercial use. Check attribution.'),
  ('weatherapi', 'WeatherAPI', 'current_weather', 'free_key', 'https://api.weatherapi.com/v1/current.json?q={lat},{lon}', NULL, 'WeatherAPI key', 'https://www.weatherapi.com/pricing.aspx', 'https://www.weatherapi.com/pricing.aspx', 'Current conditions by location. Align observation times across feeds.'),
  ('openweather', 'OpenWeather', 'current_weather', 'free_key', 'https://api.openweathermap.org/data/2.5/weather?lat={lat}&lon={lon}&units=metric', NULL, 'OpenWeather key', 'https://openweathermap.org/price', 'https://openweathermap.org/price', 'Current weather by coordinates. Use metric units to compare Celsius values.'),
  ('nws', 'National Weather Service', 'us_forecast', 'public', 'https://api.weather.gov/points/{lat},{lon}', NULL, 'No API key', 'https://www.weather.gov/documentation/services-web-api', 'https://www.weather.gov/documentation/services-web-api', 'US forecast grid discovery and alerts. Identify your application with a contact address.'),
  ('usgs', 'USGS Earthquakes', 'seismic_events', 'public', 'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson', NULL, 'No API key', 'https://earthquake.usgs.gov/fdsnws/event/1/', 'https://earthquake.usgs.gov/fdsnws/event/1/', 'Event catalog filtered by time, magnitude and bounding box.'),
  ('geonames', 'GeoNames', 'geocoding', 'free_key', 'https://secure.geonames.org/searchJSON', NULL, 'Registered username', 'https://www.geonames.org/export/web-services.html', 'https://www.geonames.org/export/web-services.html', 'Place names and administrative areas. Observe attribution and credit limits.'),
  ('meteo-geo', 'Open-Meteo Geocoding', 'geocoding', 'public', 'https://geocoding-api.open-meteo.com/v1/search?name={name}', NULL, 'No API key', 'https://open-meteo.com/en/docs/geocoding-api', 'https://open-meteo.com/en/docs/geocoding-api', 'Resolve a city to coordinates before requesting a forecast. Uses GeoNames.'),
  ('zippopotam', 'Zippopotam.us', 'postal_codes', 'public', 'https://api.zippopotam.us/{country}/{postal}', NULL, 'No API key', 'https://api.zippopotam.us/', 'https://api.zippopotam.us/', 'Postal area centroids and place names. Coverage varies by country.'),
  ('nasa', 'NASA APOD', 'astronomy', 'free_key', 'https://api.nasa.gov/planetary/apod', NULL, 'NASA API key', 'https://api.nasa.gov/', 'https://api.nasa.gov/', 'Daily astronomy image metadata. Check individual media rights.'),
  ('national-parks', 'National Park Service', 'parks', 'free_key', 'https://developer.nps.gov/api/v1/parks', NULL, 'NPS API key', 'https://www.nps.gov/subjects/developer/index.htm', 'https://www.nps.gov/subjects/developer/index.htm', 'Park locations and visitor information by park code.'),
  ('gbif', 'GBIF', 'biodiversity', 'public', 'https://api.gbif.org/v1/species/search', NULL, 'No API key', 'https://techdocs.gbif.org/en/openapi/', 'https://techdocs.gbif.org/en/openapi/', 'Species names and taxonomic identifiers. Check dataset licenses.'),
  ('crossref', 'Crossref', 'paper_metadata', 'public', 'https://api.crossref.org/works/{doi}', NULL, 'No API key', 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/', 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/', 'Publisher-deposited titles for Crossref DOIs. Some records lack a title.'),
  ('openalex', 'OpenAlex', 'paper_metadata', 'free_key', 'https://api.openalex.org/works/https://doi.org/{doi}', NULL, 'OpenAlex key', 'https://docs.openalex.org/how-to-use-the-api/rate-limits-and-authentication', 'https://docs.openalex.org/how-to-use-the-api/rate-limits-and-authentication', 'Scholarly work titles and citations. Check credits for your account.'),
  ('open-library', 'Open Library', 'book_metadata', 'public', 'https://openlibrary.org/isbn/{isbn}.json', NULL, 'No API key', 'https://openlibrary.org/developers/api', 'https://openlibrary.org/developers/api', 'Edition metadata by ISBN. Use low request rates and identify your application.'),
  ('google-books', 'Google Books', 'book_metadata', 'free_key', 'https://www.googleapis.com/books/v1/volumes?q=isbn:{isbn}', NULL, 'Google API key', 'https://developers.google.com/books/docs/v1/using', 'https://developers.google.com/books/docs/v1/using', 'Volume search and previews. Verify the edition and display requirements.'),
  ('loc', 'Library of Congress', 'collections', 'public', 'https://www.loc.gov/search/?fo=json', NULL, 'No API key', 'https://www.loc.gov/apis/', 'https://www.loc.gov/apis/', 'Search digitized US collections. Check item rights before reuse.'),
  ('artic', 'Art Institute of Chicago', 'collections', 'public', 'https://api.artic.edu/api/v1/artworks/search', NULL, 'No API key', 'https://api.artic.edu/docs/', 'https://api.artic.edu/docs/', 'Search artwork records. Filter public domain images separately.'),
  ('met', 'The Met Collection', 'collections', 'public', 'https://collectionapi.metmuseum.org/public/collection/v1/search', NULL, 'No API key', 'https://metmuseum.github.io/', 'https://metmuseum.github.io/', 'Find object identifiers then fetch metadata. Media licenses differ by object.'),
  ('github', 'GitHub REST', 'developer_tools', 'public', 'https://api.github.com/repos/{owner}/{repo}', NULL, 'No API key', 'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api', 'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api', 'Public repository metadata. Anonymous requests share an IP quota.'),
  ('pypi', 'PyPI', 'package_metadata', 'public', 'https://pypi.org/pypi/{package}/json', NULL, 'No API key', 'https://docs.pypi.org/api/json/', 'https://docs.pypi.org/api/json/', 'Python release metadata and distributions. Pin a version for repeatable comparisons.'),
  ('crates', 'crates.io', 'package_metadata', 'public', 'https://crates.io/api/v1/crates/{crate}', NULL, 'No API key', 'https://crates.io/data-access', 'https://crates.io/data-access', 'Rust package versions. Follow the identifiable client and rate policies.'),
  ('stack-exchange', 'Stack Exchange', 'developer_tools', 'public', 'https://api.stackexchange.com/2.3/questions?site=stackoverflow', NULL, 'No API key', 'https://api.stackexchange.com/docs', 'https://api.stackexchange.com/docs', 'Tagged technical questions. Respect backoff and attribution.'),
  ('open-food', 'Open Food Facts', 'food_nutrition', 'public', 'https://world.openfoodfacts.org/api/v2/product/{barcode}.json', NULL, 'No API key', 'https://openfoodfacts.github.io/openfoodfacts-server/api/', 'https://openfoodfacts.github.io/openfoodfacts-server/api/', 'Crowdsourced products by barcode. Check completeness and database license.'),
  ('fooddata', 'USDA FoodData Central', 'food_nutrition', 'free_key', 'https://api.nal.usda.gov/fdc/v1/foods/search', NULL, 'USDA API key', 'https://fdc.nal.usda.gov/api-guide/', 'https://fdc.nal.usda.gov/api-guide/', 'Standardized nutrient records and branded foods. Match portion units.'),
  ('mbta', 'MBTA V3', 'transit', 'public', 'https://api-v3.mbta.com/predictions', NULL, 'No API key', 'https://api-v3.mbta.com/docs/swagger/index.html', 'https://api-v3.mbta.com/docs/swagger/index.html', 'Boston transit predictions. Unregistered requests have tighter limits.'),
  ('tfl', 'Transport for London', 'transit', 'free_key', 'https://api.tfl.gov.uk/Line/Mode/tube/Status', NULL, 'TfL application key', 'https://api.tfl.gov.uk/', 'https://api.tfl.gov.uk/', 'London line status and service disruptions. Check attribution and quota.'),
  ('newsapi', 'NewsAPI', 'news', 'free_key', 'https://newsapi.org/v2/everything', NULL, 'X-Api-Key header', 'https://newsapi.org/docs/endpoints/everything', 'https://newsapi.org/pricing', 'Headline search. Developer access is restricted to development, with a 24-hour delay and 100 requests per day.'),
  ('gnews', 'GNews', 'news', 'free_key', 'https://gnews.io/api/v4/search', NULL, 'X-Api-Key header', 'https://gnews.io/docs/search-endpoint', 'https://gnews.io/pricing', 'Multilingual headline search. Free for non-commercial projects with a 12-hour delay and 100 requests per day.'),
  ('the-news-api', 'The News API', 'news', 'free_key', 'https://api.thenewsapi.com/v1/news/all', NULL, 'api_token query parameter', 'https://www.thenewsapi.com/documentation', 'https://www.thenewsapi.com/pricing', 'Filter stories by keyword and language. The free plan allows 25 requests daily. Source identifiers are domains.'),
  ('guardian', 'The Guardian Open Platform', 'news', 'free_key', 'https://content.guardianapis.com/search', NULL, 'Guardian API key', 'https://open-platform.theguardian.com/documentation/search', 'https://open-platform.theguardian.com/access/', 'Single-publisher journalism and section search. Free developer access is for non-commercial use. Check content and retention rules.'),
  ('newsdata', 'NewsData.io', 'news', 'free_key', 'https://newsdata.io/api/1/latest', NULL, 'NewsData.io API key', 'https://newsdata.io/documentation', 'https://newsdata.io/pricing', 'Search recent coverage across languages. Free plan has delayed articles and a daily credit allowance.'),
  ('hacker-news', 'Hacker News', 'tech_news', 'public', 'https://hacker-news.firebaseio.com/v0/item/{story}.json', 'https://hacker-news.firebaseio.com/v0/item/8863.json', 'No API key', 'https://github.com/HackerNews/API', 'https://github.com/HackerNews/API', 'Original Hacker News story metadata by numeric ID. Compare title and submitter with the search index.'),
  ('hn-algolia', 'Hacker News via Algolia', 'tech_news', 'public', 'https://hn.algolia.com/api/v1/items/{story}', 'https://hn.algolia.com/api/v1/items/8863', 'No API key', 'https://hn.algolia.com/api', 'https://hn.algolia.com/api', 'Indexed stories from Hacker News. Updates can lag the original and large threads can exceed the response limit.'),
  ('dictionary-dev', 'DictionaryAPI.dev', 'english_definitions', 'public', 'https://api.dictionaryapi.dev/api/v2/entries/en/{word}', 'https://api.dictionaryapi.dev/api/v2/entries/en/planet', 'No API key', 'https://dictionaryapi.dev/', 'https://creativecommons.org/licenses/by-sa/3.0/', 'English definitions and parts of speech. Attribute the Wiktionary source and preserve its license when sharing.'),
  ('free-dictionary', 'FreeDictionaryAPI.com', 'english_definitions', 'public', 'https://freedictionaryapi.com/api/v1/entries/en/{word}', 'https://freedictionaryapi.com/api/v1/entries/en/planet', 'No API key', 'https://freedictionaryapi.com/', 'https://freedictionaryapi.com/', 'Structured Wiktionary senses. Credit FreeDictionaryAPI.com and the original Wiktionary page under CC BY-SA 4.0.'),
  ('datamuse', 'Datamuse', 'word_associations', 'public', 'https://api.datamuse.com/words?ml={word}', NULL, 'No key until February 1, 2027', 'https://www.datamuse.com/api/', 'https://www.datamuse.com/api/', 'Related terms, rhymes and spelling suggestions. Free access requires a registered key starting February 2027.'),
  ('tvmaze', 'TVmaze', 'tv_metadata', 'public', 'https://api.tvmaze.com/search/shows?q={title}', NULL, 'No API key', 'https://www.tvmaze.com/api', 'https://www.tvmaze.com/api', 'TV series summaries, genres and episode metadata. Observe attribution and share-alike terms.'),
  ('tmdb', 'The Movie Database', 'tv_metadata', 'free_key', 'https://api.themoviedb.org/3/search/tv?query={title}', NULL, 'TMDB API credential', 'https://developer.themoviedb.org/reference/search-tv', 'https://developer.themoviedb.org/docs/faq', 'Localized TV titles and overviews. Free developer use requires attribution and a non-commercial project.'),
  ('wikipedia', 'Wikipedia', 'knowledge_search', 'public', 'https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srsearch={topic}', NULL, 'Identify the client in User-Agent', 'https://www.mediawiki.org/wiki/API:Search', 'https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines', 'Encyclopedia page titles and snippets. Keep source links and check the content license.'),
  ('wikidata', 'Wikidata', 'knowledge_search', 'public', 'https://www.wikidata.org/w/api.php?action=wbsearchentities&language=en&format=json&search={topic}', NULL, 'Identify the client in User-Agent', 'https://www.wikidata.org/wiki/Wikidata:Data_access', 'https://www.wikidata.org/wiki/Wikidata:Data_access', 'Structured labels and descriptions for resolving ambiguous entities. Use a stable entity identifier for joins.'),
  ('uk-police', 'UK Police Data', 'public_safety', 'public', 'https://data.police.uk/api/forces', NULL, 'No API key', 'https://data.police.uk/docs/', 'https://data.police.uk/docs/', 'Police force directory and geographic public data.'),
  ('nager', 'Nager.Date', 'holidays', 'public', 'https://date.nager.at/api/v3/PublicHolidays/{year}/{country}', NULL, 'No API key', 'https://date.nager.at/Api', 'https://date.nager.at/Api', 'National holiday calendars. Exchange closures require a separate trading calendar.')
ON CONFLICT(id) DO UPDATE SET
  name = excluded.name,
  workload = excluded.workload,
  access = excluded.access,
  endpoint = excluded.endpoint,
  sample_url = excluded.sample_url,
  authentication = excluded.authentication,
  documentation_url = excluded.documentation_url,
  usage_url = excluded.usage_url,
  notes = excluded.notes;

COMMIT;
