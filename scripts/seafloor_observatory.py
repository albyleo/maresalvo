"""EMODnet Mediterranean seafloor litter. One point per SurveyCode."""
import csv
import io
import math
from collections import Counter, defaultdict
from datetime import date
from zipfile import ZipFile


# Italian labels for the MEDITS handbook (v9, p. 100) and MSFD TSG-ML
# master list. Group by explicit item codes, never by a text search for "net".
GROUPS = {
    'Reti da pesca': {'L1f': 'Reti da pesca', 'G51': 'Reti da pesca'},
    'Lenze': {'L1g': 'Lenze da pesca', 'G55': 'Lenze aggrovigliate', 'G59': 'Lenze e monofili'},
    'Altri attrezzi da pesca': {'L1h': 'Nasse, galleggianti e altri attrezzi', 'L3f': 'Attrezzi da pesca metallici',
                                'G61': 'Altri attrezzi da pesca', 'G132': 'Bobine da pesca', 'G182': 'Piombi, ami ed esche'},
    'Acquacoltura': {'G45': 'Reti per mitili e ostriche'},
    'Bottiglie': {'L1b': 'Bottiglie di plastica', 'G6': 'Bottiglie di plastica',
                  'L4a': 'Bottiglie di vetro', 'G200': 'Bottiglie di vetro, anche in frammenti'},
    'Sacchetti': {'L1a': 'Sacchetti di plastica', 'G2': 'Sacchetti di plastica'},
    'Altra plastica': {
        'L1': 'Plastica', 'L1c': 'Involucri alimentari', 'L1d': 'Teli di plastica', 'L1e': 'Oggetti di plastica rigida',
        'L1i': 'Corde sintetiche e reggette', 'L1j': 'Altri oggetti di plastica', 'G10': 'Contenitori alimentari',
        'G18': 'Cassette e cestini', 'G20': 'Tappi e coperchi', 'G27': 'Mozziconi e filtri', 'G39': 'Guanti',
        'G48': 'Corde sintetiche', 'G66': 'Reggette', 'G67': 'Teli e imballaggi', 'G79': 'Frammenti di plastica da 2,5 a 50 cm',
        'G93': 'Fascette', 'G124': 'Altri oggetti di plastica e polistirolo'},
    'Gomma': {'L2': 'Gomma', 'L2a': 'Pneumatici', 'L2b': 'Altri oggetti in gomma', 'G125': 'Palloncini e aste',
              'G127': 'Stivali in gomma', 'G128': 'Pneumatici e cinghie', 'G134': 'Altri pezzi di gomma'},
    'Metalli': {
        'L3': 'Metallo', 'L3a': 'Lattine per bevande', 'L3b': 'Scatolette e involucri alimentari',
        'L3c': 'Contenitori metallici medi', 'L3d': 'Oggetti metallici grandi', 'L3e': 'Cavi', 'L3g': 'Residui bellici',
        'G175': 'Lattine per bevande', 'G176': 'Scatolette alimentari', 'G178': 'Tappi, coperchi e linguette',
        'G185': 'Contenitori metallici medi', 'G187': 'Fusti', 'G194': 'Cavi', 'G196': 'Oggetti metallici grandi',
        'G197': 'Altri metalli'},
    'Vetro e ceramica': {'L4': 'Vetro, ceramica o cemento', 'L4b': 'Frammenti di vetro', 'L4c': 'Vasi di ceramica',
                         'L4d': 'Grandi oggetti di vetro o ceramica', 'G201': 'Vasetti o frammenti',
                         'G208': 'Frammenti di vetro o ceramica oltre 2,5 cm'},
    'Tessuti e fibre': {'L5': 'Tessuti e fibre naturali', 'L5a': 'Abiti e calzature', 'L5b': 'Tappeti e materassi',
                        'L5c': 'Corde naturali', 'G136': 'Calzature', 'G137': 'Indumenti e stracci',
                        'G141': 'Tappeti e arredi', 'G142': 'Corde, spaghi e reti tessili', 'G145': 'Altri tessuti'},
    'Carta e legno': {'L6': 'Legno lavorato', 'L7': 'Carta e cartone', 'G146': 'Carta e cartone',
                      'G148': 'Cartone', 'G158': 'Altra carta', 'G170': 'Legno lavorato', 'G173': 'Altro legno'},
    'Igiene personale': {'L5d': 'Articoli sanitari', 'G96': 'Assorbenti', 'G98': 'Pannolini', 'G133': 'Preservativi e confezioni'},
    'Altro': {'L8': 'Altri oggetti', 'L9': 'Tipologia non specificata'},
}
LABELS = {code: (group, label) for group, items in GROUPS.items() for code, label in items.items()}
COUNTRIES = {'AL': 'Albania', 'CY': 'Cipro', 'FR': 'Francia', 'GR': 'Grecia', 'HR': 'Croazia',
             'IT': 'Italia', 'ME': 'Montenegro', 'SI': 'Slovenia'}


def nonnegative(value):
    try:
        n = float(value)
    except (ValueError, TypeError):
        return None
    return n if math.isfinite(n) and n >= 0 else None


def measurement(name, value, unit, **details):
    return dict(name=name, value=value, unit=unit, **details)


def observation(rows, url):
    first = rows[0]
    key = first['SurveyCode']
    gear = first['Gear']
    dive = gear == 'DIV'
    counts = Counter()
    weights = []
    seen = set()
    for r in rows:
        if any(r[k] != first[k] for k in ('Date', 'Country', 'Gear', 'Originator', 'ShootLat', 'ShootLong',
                                          'Distance', 'WingSpread', 'Depth', 'LTREF')):
            raise ValueError(f'Inconsistent survey {key}')
        code = r['PARAM']
        size = r['LTSZC']
        if not code or (code, size) in seen:
            raise ValueError(f'Ambiguous litter category in {key}')
        seen.add((code, size))
        value = nonnegative(r['LT_Items'])
        if value is None or not value.is_integer() or r['UnitItem'].lower() != 'items/haul':
            raise ValueError(f'Invalid item count or unit in {key}')
        # L0 is a presence flag for an empty haul, even when LT_Items is 1.
        if (r['LTREF'], code) in {('MEDITS', 'L0'), ('RECO_LT', 'LT-TOT')}:
            if len(rows) != 1 or (code == 'LT-TOT' and value != 0):
                raise ValueError(f'Check total in {key} before adding item counts')
            continue
        if value:
            counts[code] += int(value)
            weights.append(nonnegative(r['LT_Weight']) if r['UnitWgt'] == 'g/haul' else None)

    total = sum(counts.values())
    depth = nonnegative(first['Depth'])
    distance = nonnegative(first['Distance'])
    width = nonnegative(first['WingSpread'])
    unit = 'oggetti / rilievo' if dive else 'oggetti / trainata'
    measures = [measurement('Oggetti censiti', total, unit)]
    density = None
    if gear in ('BOT', 'GOC73') and distance and width:
        density = round(total * 1_000_000 / (distance * width), 2)
        measures.append(measurement('Densità stimata', density, 'oggetti/km²'))
    if weights and None not in weights:
        measures.append(measurement('Peso complessivo', round(sum(weights), 3), 'g'))
    if depth is not None:
        measures.append(measurement('Profondità', depth, 'm'))
    for code, count in counts.most_common():
        group, label = LABELS.get(code, ('Altro', 'Categoria non classificata'))
        measures.append(measurement(label, count, unit, category=group, code=code))
    country = first['Country']
    kind = 'Immersione' if dive else 'Trainata'
    details = [f"Rilievo {key} · {first['LTREF']} · {gear}."]
    if distance:
        details.append(f"Lunghezza del percorso di {distance:g} m.")
    if density is not None:
        details.append(f"Apertura della rete di {width:g} m.")
    props = dict(id=key, title=f"{COUNTRIES.get(country, country)} · {kind.lower()} {first['HaulNo']}",
                 country=country, observedAt=first['Date'], method=f"{kind} · {first['LTREF']}",
                 depth=depth, density=density, measurements=measures, details=' '.join(details),
                 originator=f"EMODnet Chemistry · EDMO {first['Originator']}", sourceUrl=url, provider='EMODnet')
    return dict(type='Feature', id=key, properties=props,
                geometry=dict(type='Point', coordinates=[float(first['ShootLong']), float(first['ShootLat'])]))


def build(rows, url, in_region):
    groups = defaultdict(list)
    latest = {}
    for r in rows:
        if r['DataPolicy'] not in {'CB', 'UN'} or r['CoordRefSys'] != '4326':
            continue
        if not in_region(float(r['ShootLong']), float(r['ShootLat'])):
            continue
        year = date.fromisoformat(r['Date']).year
        source = (r['Country'], r['Originator'], r['Gear'])
        latest[source] = max(latest.get(source, 0), year)
        groups[(source, year, r['SurveyCode'])].append(r)
    features = [observation(group, url) for (source, year, _), group in groups.items() if year == latest[source]]
    ids = {f['id'] for f in features}
    if not features or '' in ids or len(ids) != len(features):
        raise ValueError('Missing or duplicate EMODnet seafloor surveys')
    return sorted(features, key=lambda f: (f['properties']['observedAt'], f['id']), reverse=True)


def read(path, url, in_region):
    with ZipFile(path) as archive:
        name, = [n for n in archive.namelist() if n.endswith('.csv') and not n.startswith('__MACOSX')]
        with archive.open(name) as raw:
            return build(csv.DictReader(io.TextIOWrapper(raw, encoding='utf-8-sig'), delimiter='\t'), url, in_region)
