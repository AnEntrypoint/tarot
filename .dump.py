
import json, sys
run = json.load(open(sys.argv[1]))
want = set(sys.argv[2:])
for r in run['results']:
    if want and r.get('id') not in want: continue
    print('='*72)
    print(r.get('id'), '|', r.get('chars'), 'chars |', r.get('tokens'), 'tok | json', r.get('jsonValid'), '|', r.get('topLevelKeys'))
    print('-'*72)
    print(r.get('reply'))
