const {test} = require("node:test");
const assert = require("node:assert/strict");
const {EventEmitter} = require("node:events");
const {Readable} = require("node:stream");
const {androidAuth} = require("../electron/android-auth.cjs");
const {createChatGPT,SCOPES} = require("../electron/chatgpt.cjs");

test("Android exchanges one callback and verifies its identity before loading the catalog", async()=>{
 const {generateKeyPair, exportJWK, SignJWT} = await import("jose");
 const key = await generateKeyPair("RS256");
 const publicKey = {...await exportJWK(key.publicKey),kid:"test",alg:"RS256"};
 let login, saved, grants=0;
 const connect=(url,opts,receive)=>{
   assert.equal(opts.rejectUnauthorized,true);
   assert(opts.ca.length>0);
   const req=new EventEmitter();
   req.end=async body=>{
     let payload;
     if(url.pathname.endsWith("/oauth/token")){
       grants++;
       assert.equal(opts.headers["content-length"],Buffer.byteLength(body));
       const fields=new URLSearchParams(body);
       assert.equal(fields.get("code"),"fixture-code");
       assert.equal(fields.get("redirect_uri"),login.get("redirect_uri"));
       const token=await new SignJWT({nonce:login.get("nonce")}).setProtectedHeader({alg:"RS256",kid:"test"}).setIssuer("https://auth.openai.com").setSubject("fixture-user").setAudience("oaiapp_fixture").setExpirationTime("5m").setIssuedAt().sign(key.privateKey);
       payload={scope:SCOPES.join(" "),id_token:token,token_type:"bearer",access_token:"fixture",refresh_token:"fixture-refresh",expires_in:3000};
     } else if(url.pathname.endsWith("jwks.json"))payload={keys:[publicKey]};
     else {assert.equal(url.pathname,"/v1/models");payload={models:[{visibility:"list",slug:"example",display_name:"Example"}]};}
     receive(Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]),{statusCode:200}));
   };
   return req;
 };
 const service=createChatGPT({store:{async read(){return saved},async write(data){saved=data}},openExternal:async target=>{login=new URL(target).searchParams},fetch:(url,options)=>androidAuth(url,options,connect)});
 try{
  await service.login();
  const cb=new URL(login.get("redirect_uri"));
  cb.search=new URLSearchParams({state:login.get("state"),code:"fixture-code",client_id:"oaiapp_fixture"});
  assert.equal((await fetch(cb)).status,200);
  for(let i=0;i<100&&(await service.status()).pending;i++)await new Promise(resolve=>setTimeout(resolve,20));
  const status=await service.status();
  assert.equal(status.error,null);
  assert.equal(status.accounts[0].connected,true);
  assert.equal((await service.models()).models[0].id,"example");
  assert.equal(grants,1);
 }finally{service.close()}
});
test("Reject foreign destinations and do not follow credential redirects",async()=>{
 let calls=0;
 const connect=(url,options,receive)=>{calls++;return Object.assign(new EventEmitter(),{end(){receive(Object.assign(Readable.from([]),{statusCode:307}))}})};
 await assert.rejects(androidAuth("https://other.invalid/",{},connect),/Invalid account/);
 await assert.rejects(androidAuth("https://auth.openai.com/",{},connect),/redirect/);
 assert.equal(calls,1);
});
