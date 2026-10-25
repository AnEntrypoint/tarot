import json, sys
path = sys.argv[1]
ids = sys.argv[2].split(',') if len(sys.argv) > 2 else None
width = int(sys.argv[3]) if len(sys.argv) > 3 else 1200
runs = json.load(open(path))['results']
for run in runs:
    if ids and run['id'] not in ids:
        continue
    print('=' * 20, run['id'], run.get('chars'), 'chars', run.get('tokens'), 'tokens', 'json=' + str(run.get('jsonValid')), run.get('error') or '')
    print((run.get('reply') or '')[:width])
    print()