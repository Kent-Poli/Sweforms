import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHmac} from "node:crypto";
import {Script} from "node:vm";
import worker from "./worker.mjs";
import {PAGE} from "./page.mjs";
import {readFileSync} from "node:fs";
const sql=new DatabaseSync(":memory:"); sql.exec(readFileSync(new URL("./schema.sql",import.meta.url),"utf8"));
const db={prepare(q){return {bind(...args){const s=sql.prepare(q);return {first:async()=>s.get(...args),all:async()=>({results:s.all(...args)}),run:async()=>s.run(...args)};}}}};
const origin="https://test.example.test",password="this-is-a-test-fixture-password";
const env={DIGITAL_TEST_ENABLED:"true",DIGITAL_PREVIEW_ORIGIN:origin,DIGITAL_PREVIEW_PASSWORD:password,DIGITAL_STRIPE_KEY:"rk_"+"test_fixture",DIGITAL_WEBHOOK_SECRET:"fixture-not-a-secret",DIGITAL_DB:db,DIGITAL_FILES:{head:async k=>k==="private/v1.zip"?{}:null,get:async k=>k==="private/v1.zip"?{body:"test archive",size:12}:null}};
const auth="Basic "+btoa("preview:"+password);
const req=(path,body,options={})=>worker.fetch(new Request(origin+path,{method:body?"POST":"GET",headers:{authorization:auth,origin,"content-type":"application/json",...options.headers},body:body?JSON.stringify(body):undefined}),options.env||env);
const row=()=>sql.prepare("SELECT * FROM digital_orders").get();
let session,submitted,paid=false,refunded=false,webhookReadCount=0;
globalThis.fetch=async (url,options)=>{
 assert.ok(url.startsWith("https://api.stripe.com/v1/"));
 assert.equal(options.headers.authorization,"Bearer "+env.DIGITAL_STRIPE_KEY);
 if(url.endsWith("/prices/price_fixture"))return Response.json({livemode:false,active:true,type:"one_time",currency:"usd",unit_amount:900});
 if(url.endsWith("/checkout/sessions")){
  submitted=new URLSearchParams(options.body);assert.ok(!submitted.has("shipping_address_collection[allowed_countries][0]"));assert.ok(!submitted.has("payment_method_types[0]"));
  session={livemode:false,id:"cs_test_fixture",url:"https://checkout.stripe.com/c/pay/cs_test_fixture",metadata:{store:submitted.get("metadata[store]"),digital_order_id:submitted.get("metadata[digital_order_id]")}};
  return Response.json(session);
 }
 if(url.includes("/checkout/sessions/cs_test_fixture?")){
  webhookReadCount++;
  return Response.json({...session,mode:"payment",status:"complete",payment_status:paid?"paid":"unpaid",currency:"usd",amount_total:900,line_items:{has_more:false,data:[{quantity:1,price:{id:"price_fixture"}}]},payment_intent:{id:"pi_fixture",livemode:false,status:"succeeded",latest_charge:{disputed:false,refunded,amount_refunded:refunded?100:0}}});
 }
 throw Error("Unexpected Stripe call "+url);
};
const event=async(type,obj,mode=false,bad=false) => {
 const ts=String(Math.floor(Date.now()/1000)), raw=JSON.stringify({type,livemode:mode,data:{object:obj}});
 const sig=createHmac("sha256",env.DIGITAL_WEBHOOK_SECRET).update(ts+"."+raw).digest("hex");
 return worker.fetch(new Request(origin+"/digital/webhook",{method:"POST",headers:{"stripe-signature":"t="+ts+",v1="+(bad?"0".repeat(64):sig)},body:raw}),env);
};
new Script(PAGE.match(/<script>([\s\S]+)<\/script>/)[1]);
assert.equal((await req("/digital/")).status,200);
assert.equal((await req("/digital/",null,{headers:{authorization:""}})).status,401);
assert.equal((await req("/digital/",null,{env:{...env,DIGITAL_STRIPE_KEY:"rk_"+"live_fixture"}})).status,503);
assert.equal((await req("/digital/checkout",{id:"fixture",consent:true,consentVersion:"digital-v1-en"},{headers:{origin:"https://evil.example"}})).status,404);
sql.prepare("INSERT INTO digital_products VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("fixture","Test template","Private test","ZIP","Personal use","ZIP reader","", "usd",900,"price_fixture","private/v1.zip","fixture.zip","draft","2026-01-01");
assert.deepEqual((await (await req("/digital/catalogue")).json()).products,[]);
assert.equal((await req("/digital/checkout",{id:"fixture",consent:true,consentVersion:"digital-v1-en"})).status,404);
sql.exec("UPDATE digital_products SET status='active'");
let cat=await (await req("/digital/catalogue")).json();assert.equal(cat.products.length,1);assert.ok(!("file_key" in cat.products[0]));
assert.equal((await req("/digital/checkout",{id:"fixture",consent:false,consentVersion:"digital-v1-en"})).status,400);
const checkout=await req("/digital/checkout",{id:"fixture",consent:true,consentVersion:"digital-v1-en"});assert.equal(checkout.status,200);const receipt=await checkout.json();
assert.ok(receipt.url.startsWith("https://checkout.stripe.com"));assert.notEqual(row().token_hash,receipt.token);assert.equal(row().state,"pending");
const cred={orderId:receipt.orderId,token:receipt.token};
assert.equal((await req("/digital/download",cred)).status,409);
assert.equal((await req("/digital/download",{...cred,token:"0".repeat(64)})).status,404);
assert.equal((await event("checkout.session.completed",session,false,true)).status,400);
assert.equal((await event("checkout.session.completed",session,true)).status,400);
assert.equal(webhookReadCount,0);
assert.equal((await event("checkout.session.completed",session)).status,200);assert.equal(row().state,"pending");
paid=true;refunded=true;assert.equal((await event("checkout.session.async_payment_succeeded",session)).status,409);assert.equal(row().state,"pending");
refunded=false;assert.equal((await event("checkout.session.async_payment_succeeded",session)).status,200);assert.equal(row().state,"paid");const firstPaid=row().paid_at;
assert.equal((await event("checkout.session.completed",session)).status,200);assert.equal(row().paid_at,firstPaid);
assert.equal(await (await req("/digital/download",cred)).text(),"test archive");
sql.exec("UPDATE digital_products SET status='archived'");
assert.deepEqual((await (await req("/digital/catalogue")).json()).products,[]);
assert.equal(await (await req("/digital/download",cred)).text(),"test archive");
assert.equal((await event("charge.refunded",{payment_intent:"pi_fixture"})).status,200);assert.equal(row().state,"revoked");
assert.equal((await req("/digital/download",cred)).status,409);
assert.equal((await event("checkout.session.completed",session)).status,200);assert.equal(row().state,"revoked");
console.log("PASS: preview auth, live key blocked, cross-origin blocked, draft hidden, consent, Stripe fixed pricing, private token, invalid signatures/live events, unpaid and refunded session denied, idempotent fulfillment, archive preserves access, refund revokes access, frontend script parses");
