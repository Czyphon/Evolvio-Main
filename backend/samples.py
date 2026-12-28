"""Ordinary public inputs, so someone without a file of their own can still run a fair test."""
from datetime import date, timedelta

WORDS = """
    planet orchard river candle bridge winter garden pocket mirror thunder lantern harvest island whisper marble compass
    velvet anchor meadow puzzle ribbon shadow timber voyage walnut basket copper dragon ember feather glacier hammer
    insect jungle kettle ladder magnet needle ocean pepper quarry rocket saddle tunnel umbrella valley window yellow
    zebra acorn blanket cactus desert engine forest guitar honey igloo jacket kitchen lemon mountain notebook oyster
    pencil quilt rabbit silver teapot uncle violin whale yogurt zipper almond bottle carpet dinner elbow finger goblet
    helmet iron juice kitten lizard muffin napkin onion pillow queen raisin spider tomato urban vapor wagon yarn
    apple brave cloud
""".split()
CITIES = """
    41.88,-87.63 51.5,-0.12 40.71,-74.01 34.05,-118.24 29.76,-95.37 33.45,-112.07 39.95,-75.17 32.78,-96.8 30.27,-97.74
    37.77,-122.42 47.61,-122.33 39.74,-104.99 42.36,-71.06 36.16,-86.78 45.52,-122.68 25.76,-80.19 33.75,-84.39
    44.98,-93.27 43.65,-79.38 45.5,-73.57 49.28,-123.12 19.43,-99.13 23.11,-82.37 4.71,-74.07 -12.05,-77.04 -33.45,-70.67
    -34.6,-58.38 -23.55,-46.63 -22.91,-43.17 48.86,2.35 52.52,13.41 40.42,-3.7 41.39,2.17 41.9,12.5 45.46,9.19 48.21,16.37
    47.5,19.04 50.08,14.44 52.23,21.01 59.33,18.07 59.91,10.75 55.68,12.57 60.17,24.94 53.35,-6.26 38.72,-9.14 52.37,4.9
    50.85,4.35 47.37,8.54 37.98,23.73 41.01,28.98 50.45,30.52 30.04,31.24 33.57,-7.59 6.52,3.38 5.6,-0.19 -1.29,36.82
    9.03,38.74 -26.2,28.05 -33.92,18.42 25.2,55.27 24.71,46.68 31.77,35.21 33.89,35.5 35.69,51.39 24.86,67.01 28.61,77.21
    19.08,72.88 12.97,77.59 22.57,88.36 23.81,90.41 6.93,79.86 27.72,85.32 13.76,100.5 21.03,105.85 10.82,106.63 3.14,101.69
    1.35,103.82 -6.21,106.85 14.6,120.98 22.32,114.17 23.13,113.26 31.23,121.47 39.9,116.41 37.57,126.98 35.68,139.65
    34.69,135.5 43.06,141.35 25.03,121.57 -31.95,115.86 -34.93,138.6 -37.81,144.96 -33.87,151.21 -27.47,153.03 -36.85,174.76
    -41.29,174.78 21.31,-157.86 61.22,-149.9 64.15,-21.94 18.47,-69.9 9.93,-84.08 8.98,-79.52 14.63,-90.51
""".split()
ASSETS = """
    BTC ETH XRP SOL ADA DOGE LTC BCH LINK DOT AVAX UNI AAVE XLM ALGO ATOM NEAR FIL CRV SUSHI COMP GRT MANA SAND AXS CHZ
    BAT ZRX SNX YFI LDO APE SHIB PEPE ARB OP IMX INJ SUI HBAR ICP FET
""".split()
TICKERS = """
    AAPL MSFT AMZN NVDA GOOGL META TSLA AVGO COST ADBE CSCO PEP NFLX AMD INTC QCOM TXN AMGN INTU HON AMAT BKNG SBUX GILD
    MDLZ ADP ADI REGN VRTX LRCX MU PANW KLAC SNPS CDNS MAR CSX ORLY CTAS PYPL ROP NXPI MNST PCAR ROST PAYX ODFL FAST KDP
    EXC XEL EA CTSH BKR FANG DLTR WBD IDXX DXCM TTWO VRSK CPRT EBAY MRVL FTNT CRWD DDOG ZS TEAM WDAY MDB ABNB LULU KHC
    CMCSA TMUS AEP CHTR MCHP BIIB
""".split()
TOPICS = [line.strip() for line in """
    climate; robotics; space; inflation; elections; football; tennis; batteries; solar power; housing; tourism; airlines;
    railways; shipping; coffee; wheat; wildfires; earthquakes; hurricanes; drought; vaccines; nutrition; sleep; cancer research;
    genetics; quantum computing; semiconductors; smartphones; video games; streaming; cinema; music; museums; architecture;
    fashion; electric cars; bicycles; public transport; education; universities; pensions; insurance; banking; interest rates;
    stock market; startups; trade; tariffs; copper; gold; oil; natural gas; nuclear power; wind power; hydrogen; recycling;
    oceans; forests; wildlife; archaeology; history; astronomy; mathematics; chemistry; privacy; cybersecurity; broadband;
    satellites; drones; agriculture; fisheries; water supply; hospitals; mental health; olympics; basketball; baseball; cricket;
    cycling; marathon
""".replace("\n", " ").split(";") if line.strip()]
STORIES = """
    1 2 3 4 5 6 7 8 9 10 11 12 13 14 16 18 19 20 21 24 25 26 27 32 37 38 39 40 42 43 45 46 47 49 50 51 53 54 55 56
    57 58 59 61 62 63 65 66 72 74 75 77 78 81 83 84 85 86 89 90 91 92 93 94 95 96 97 98 99 100 101 102 103 104 105
    106 107 108 109 110 111 112 113 114 115 116 117 118 119 120 121 122 123 124 126 128 129 131 134 8863
""".split()
# Widely cited journal articles, from Crossref.
PAPERS = """
    10.1191/1478088706qp063oa 10.1006/meth.2001.1262 10.1186/s13059-014-0550-8 10.18637/jss.v067.i01
    10.1107/s0108767307043930 10.1038/nature14539 10.1037/0021-9010.88.5.879 10.1038/nmeth.2019 10.1038/nmeth.2089
    10.1126/science.1102896 10.1063/1.3382344 10.1371/journal.pmed.1000097 10.1016/j.cell.2011.02.013
    10.3758/bf03193146 10.1038/nmeth.1923 10.1136/bmj.327.7414.557 10.3322/caac.21492 10.1109/tip.2003.819861
    10.1073/pnas.0506580102 10.1016/j.jbi.2008.08.010 10.1101/gr.1239303 10.1002/jcc.22885 10.1109/4235.996017
    10.1002/jcc.20084 10.1107/s2053229614024218 10.7326/m18-0850 10.1038/s41592-019-0686-2
    10.1046/j.1525-1497.2001.016009606.x 10.1109/mcse.2007.55 10.1038/75556 10.1038/nmat1849
    10.1109/tpami.2016.2577031 10.1007/s11747-014-0403-8 10.1016/s0140-6736(20)30183-5 10.1002/jcc.21334
    10.1177/1049732305276687 10.1038/nmeth.3869 10.1037/0003-066x.55.1.68 10.1089/omi.2011.0118 10.2307/30036540
    10.3758/brm.41.4.1149 10.1080/1364557032000119616 10.1145/3065386 10.14806/ej.17.1.200 10.1002/sim.1186
    10.1107/s0021889808042726 10.1086/519795 10.1038/nprot.2008.211 10.1007/s11263-015-0816-y 10.1038/nmeth.f.303
    10.1038/gim.2015.30 10.1001/archinte.166.10.1092 10.1039/b508541a 10.1002/jcc.20495
    10.1016/s0092-8674(04)00045-5 10.1136/bmj.l4898 10.1107/s0907444910007493 10.3758/brm.40.3.879
    10.1107/s0907444904019158 10.1007/s00214-007-0310-x 10.1136/bmj.d5928 10.1097/01.sla.0000133083.54934.ae
    10.1001/jama.2013.281053 10.1613/jair.953 10.1107/s2053273314026370 10.1016/j.jcm.2016.02.012 10.1002/jcc.21759
    10.1002/qj.3803 10.1016/j.softx.2015.06.001 10.1207/s15327965pli1104_01 10.1038/s41586-020-2649-2
    10.1101/gr.107524.110 10.1107/s0021889811038970 10.1016/j.ejca.2008.10.026 10.1038/nature14236
    10.1089/cmb.2012.0021 10.1186/1471-2105-9-559 10.1001/jama.2016.0287 10.1108/ebr-11-2018-0203
    10.18637/jss.v048.i02 10.1002/jcc.21256 10.1107/s0907444909052925 10.1186/s13643-016-0384-4
    10.1038/nprot.2008.73 10.1016/j.jneumeth.2003.10.009 10.1038/35002501 10.1016/s0092-8674(00)81683-9
    10.7326/0003-4819-151-4-200908180-00135 10.1016/j.cell.2006.07.024 10.1109/tit.2006.871582
    10.1016/j.jbi.2019.103208 10.1001/jama.285.19.2486 10.1111/j.1532-5415.2005.53221.x 10.18637/jss.v082.i13
    10.1103/revmodphys.81.109 10.3322/caac.20107 10.1016/s0140-6736(07)61602-x
    10.7326/0003-4819-150-9-200905050-00006 10.1038/nmeth.3317 10.2307/4134367
""".split()


def _easter(year):
    a, b, c = year % 19, year // 100, year % 100
    d = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    e = (32 + 2 * (b % 4) + 2 * (c // 4) - d - c % 4) % 7
    f = d + e - 7 * ((a + 11 * d + 22 * e) // 451) + 114
    return date(year, f // 31, f % 31 + 1)


def rate_dates(count, today):
    """The newest days the central bank published a rate, skipping weekends and the bank's own holidays."""
    days, day = [], today - timedelta(days=1)
    while len(days) < count:
        easter = _easter(day.year)
        closed = {(1, 1), (5, 1), (12, 25), (12, 26)} | {((easter + timedelta(days=n)).month, (easter + timedelta(days=n)).day) for n in (-2, 1)}
        if day.weekday() < 5 and (day.month, day.day) not in closed:
            days.append(day.isoformat())
        day -= timedelta(days=1)
    return days


def trading_day(today):
    """A recent full session. Thursdays only miss a few holidays, and those step back a day."""
    day = today - timedelta(days=today.weekday() + 4)
    thanksgiving = day.month == 11 and 22 <= day.day <= 28
    if thanksgiving or (day.month, day.day) in ((1, 1), (6, 19), (7, 4), (12, 25)):
        day -= timedelta(days=1)
    return day.isoformat()


def inputs(group, today=None):
    """Every sample input for a kind of data, in a stable order. Each one is (id, input)."""
    today = today or date.today()
    if group == "fx_daily_reference_rate":
        return [(day, dict(date=day)) for day in rate_dates(120, today)]
    if group == "current_weather":
        return [(place, dict(zip(("lat", "lon"), place.split(",")))) for place in CITIES]
    if group == "equity_daily_bars":
        day = trading_day(today)
        return [(ticker, dict(symbol=ticker, date=day)) for ticker in TICKERS]
    key, values = {"crypto_usd": ("asset", ASSETS), "paper_metadata": ("doi", PAPERS), "tech_news": ("story", STORIES),
                   "news": ("topic", TOPICS), "english_definitions": ("word", WORDS)}[group]
    return [(value, {key: value}) for value in values]
