"""Package the signed 0.9.8 shell with the Coach 0.9.9 study payload. Run from repo root, then zipalign and sign."""
import hashlib,zipfile,sys,struct,pathlib
src,dst=sys.argv[1:]
assert hashlib.sha256(pathlib.Path(src).read_bytes()).hexdigest()=='cf0d5722c8f01f111679c05346bfd2654c33d016c498a33cdda9a89b710576fc'
with zipfile.ZipFile(src) as old,zipfile.ZipFile(dst,'w') as out:
 for info in old.infolist():
  name=info.filename
  if name.startswith('META-INF/') and name.endswith(('.RSA','.SF','.MF','.EC')):continue
  data=old.read(info)
  if name=='AndroidManifest.xml':
   for a,b in [(struct.pack('<I',9008),struct.pack('<I',9009)),('0.9.8'.encode('utf-16le'),'0.9.9'.encode('utf-16le'))]:
    assert data.count(a)==1
    data=data.replace(a,b)
  if name in ('assets/server.zip','assets/server.stamp','assets/host-bridge.js'):
   data=pathlib.Path('android/app/src/main',name).read_bytes()
  info.extra=b''
  out.writestr(info,data)
