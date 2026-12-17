"""Package the signed 0.9.6 shell with the Coach 0.9.7 study payload. Run from repo root, then zipalign and sign."""
import hashlib,zipfile,sys,struct,pathlib
src,dst=sys.argv[1:]
assert hashlib.sha256(pathlib.Path(src).read_bytes()).hexdigest()=='77049ba02872746d2cb433c6ce0eb051e29a1059b0e54825fe04ed1e234609d3'
with zipfile.ZipFile(src) as old,zipfile.ZipFile(dst,'w') as out:
 for info in old.infolist():
  name=info.filename
  if name.startswith('META-INF/') and name.endswith(('.RSA','.SF','.MF','.EC')):continue
  data=old.read(info)
  if name=='AndroidManifest.xml':
   for a,b in [(struct.pack('<I',9006),struct.pack('<I',9007)),('0.9.6'.encode('utf-16le'),'0.9.7'.encode('utf-16le'))]:
    assert data.count(a)==1
    data=data.replace(a,b)
  if name in ('assets/server.zip','assets/server.stamp','assets/host-bridge.js'):
   data=pathlib.Path('android/app/src/main',name).read_bytes()
  info.extra=b''
  out.writestr(info,data)
