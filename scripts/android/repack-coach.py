"""Package the signed 0.9.7 shell with the Coach 0.9.8 study payload. Run from repo root, then zipalign and sign."""
import hashlib,zipfile,sys,struct,pathlib
src,dst=sys.argv[1:]
assert hashlib.sha256(pathlib.Path(src).read_bytes()).hexdigest()=='789e50b14a4fc269e7781564337166a6e1b8e3d718e36e14fe8b949bf55f9545'
with zipfile.ZipFile(src) as old,zipfile.ZipFile(dst,'w') as out:
 for info in old.infolist():
  name=info.filename
  if name.startswith('META-INF/') and name.endswith(('.RSA','.SF','.MF','.EC')):continue
  data=old.read(info)
  if name=='AndroidManifest.xml':
   for a,b in [(struct.pack('<I',9007),struct.pack('<I',9008)),('0.9.7'.encode('utf-16le'),'0.9.8'.encode('utf-16le'))]:
    assert data.count(a)==1
    data=data.replace(a,b)
  if name in ('assets/server.zip','assets/server.stamp','assets/host-bridge.js'):
   data=pathlib.Path('android/app/src/main',name).read_bytes()
  info.extra=b''
  out.writestr(info,data)
