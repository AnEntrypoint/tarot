
import json
r = json.load(open('/workspace/tarot/reference/three-cards.json'))
print('cards:', len(r['cards']), '| rules:', len(r.get('correlation_rules') or []), '| disagreements:', len(r.get('disagreements') or []), '| unsourced:', len(r.get('unsourced_or_disputed') or []))
for c in r['cards']:
    print(' ', c['name'], '| title:', c.get('gd_title'), '| attr:', c.get('gd_attribution'), '| seph/path:', repr(c.get('sephirah_or_path')))
print('--- rules ---')
for i, x in enumerate(r.get('correlation_rules') or [], 1):
    print(i, x.get('rule'), '|', x.get('confidence'))
print('--- disagreements ---')
for x in r.get('disagreements') or []:
    print('*', x.get('topic'))
print('--- unsourced ---')
for x in r.get('unsourced_or_disputed') or []:
    print('*', x[:100])
