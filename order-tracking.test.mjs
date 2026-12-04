import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from './order-board-live-prepared.mjs';

test('private shipping form redirects, sends one owner-only test email, and reports the result', async (t) => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY,session_id TEXT,payment_id TEXT,paid_at INTEGER,status TEXT,updated_at INTEGER);
  CREATE TABLE order_details (session_id TEXT,customer_email TEXT,shipping_address TEXT,items TEXT,total TEXT);
  CREATE TABLE archived_test_orders (order_id INTEGER);
  INSERT INTO orders VALUES (1,'cs_test_testorder1','pi_test1',1780000000,'shipped',1780000000),
    (2,'cs_live_liveorder2','pi_live2',1780000000,'shipped',1780000000),
    (3,'cs_test_testorder3','pi_test3',1780000000,'packed',1780000000),
    (4,'cs_test_testorder4','pi_test4',1780000000,'shipped',1780000000);
  INSERT INTO order_details VALUES ('cs_test_testorder1','synthetic-customer@example.com','','',''),
    ('cs_live_liveorder2','not-an-authorized-test-recipient@example.com','','','');`);
  db.exec(readFileSync(new URL('./order-tracking.sql',import.meta.url),'utf8'));
  const env = {
    TRACKING_EMAIL_ENABLED:'1',STRIPE_MODE:'test',ACCESS_AUD:'sandbox',ACCESS_TEAM_DOMAIN:'https://test-team.cloudflareaccess.com',OWNER_EMAIL:'owner@example.com',
    RESEND_API_KEY:'fake-for-test',
    DB:{prepare(sql){
      const dbStatement=db.prepare(sql);
      function bind(...args){ return {
        first:async()=>dbStatement.get(...args),
        all:async()=>({results:dbStatement.all(...args)}),
        run:async()=>({meta:{changes:dbStatement.run(...args).changes}}),
      };}
      return {...bind(),bind};
    }},
  };
  const algorithm={name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'};
  const key=await crypto.subtle.generateKey(algorithm,true,['sign','verify']);
  const jwk={...await crypto.subtle.exportKey('jwk',key.publicKey),kid:'local-test-key',alg:'RS256'};
  const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  async function signed(overrides={}){
    const value=b64({alg:'RS256',kid:jwk.kid})+'.'+b64({
      iss:env.ACCESS_TEAM_DOMAIN,aud:[env.ACCESS_AUD],email:env.OWNER_EMAIL,
      exp:Math.floor(Date.now()/1000)+600,...overrides,
    });
    const signature=await crypto.subtle.sign(algorithm,key.privateKey,new TextEncoder().encode(value));
    return value+'.'+Buffer.from(signature).toString('base64url');
  }
  const token=await signed();
  const authenticated=(request, candidate=token)=>{
    const headers=new Headers(request.headers);
    headers.set('Cf-Access-Jwt-Assertion',candidate);
    return new Request(request,{headers});
  };
  const origin='https://orders.example.com';
  const link='https://www.postnord.se/spara-brev-paket/?id=TEST123';
  const submit=(id,url=link,from=origin)=>new Request(origin+'/sparningsmejl',{
    method:'POST',headers:{Origin:from},body:new URLSearchParams({id:String(id),lank:url}),
  });
  const calls=[];
  let failNext=false;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (url===env.ACCESS_TEAM_DOMAIN+'/cdn-cgi/access/certs') return Response.json({keys:[jwk]});
    calls.push({url,options});
    if (failNext) { failNext=false; return new Response('Provider unavailable',{status:503}); }
    return Response.json({id:'simulated-provider-accepted'});
  });
  const locate=async (req, conf=env) => (await worker.fetch(authenticated(req),conf)).headers.get('location');
  assert.match(await (await worker.fetch(authenticated(new Request(origin)),env)).text(), /Skicka spårningstest till mig/);
  assert.equal((await worker.fetch(submit(1),env)).status,403);
  assert.equal((await worker.fetch(authenticated(submit(1,link,'https://different.example')),env)).status,403);
  assert.equal((await worker.fetch(authenticated(submit(1)),{...env,TRACKING_EMAIL_ENABLED:'0'})).status,503);
  for (const claims of [{email:'other@example.com'},{aud:['wrong-app']},{iss:'https://other.cloudflareaccess.com'},{exp:1},{nbf:Math.floor(Date.now()/1000)+3600}]) {
    assert.equal((await worker.fetch(authenticated(submit(1),await signed(claims)),env)).status,403);
  }
  const [head,payload,sig]=token.split('.');
  const damaged=(sig[0]==='A'?'B':'A')+sig.slice(1);
  assert.equal((await worker.fetch(authenticated(submit(1),[head,payload,damaged].join('.')),env)).status,403);
  assert.equal(await locate(submit(1,'https://postnord.se.evil.example/test')),'/?sparning=ogiltig');
  assert.equal(await locate(submit(2)),'/?sparning=ej-skickad');
  assert.equal(await locate(submit(3)),'/?sparning=ej-skickad');
  assert.equal(calls.length,0);
  assert.equal(await locate(submit(1)),'/?sparning=skickat');
  assert.equal(await locate(submit(1)),'/?sparning=redan-skickat');
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.resend.com/emails');
  const sent=JSON.parse(calls[0].options.body);
  assert.deepEqual(sent.to,['owner@example.com']);
  assert.match(sent.subject,/^TEST:/);
  assert.ok(sent.text.includes(link));
  assert.match(await (await worker.fetch(authenticated(new Request(origin)),env)).text(), /Spårningsmejl lämnat till e-posttjänsten/);
  failNext=true;
  assert.equal(await locate(submit(4)),'/?sparning=mejlfel');
  assert.equal(await locate(submit(4,'https://dhl.com/test')),'/?sparning=kontroll');
  assert.equal(await locate(submit(4)),'/?sparning=skickat');
  assert.equal(calls.length,3);
  assert.equal(calls[1].options.headers['Idempotency-Key'],calls[2].options.headers['Idempotency-Key']);
  assert.equal(calls[1].options.body,calls[2].options.body);
});
