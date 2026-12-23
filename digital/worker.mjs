// Isolated digital shop preview. No live payments, customer emails, or physical inventory.
import { PAGE } from "./page.mjs";
const enc = new TextEncoder();
const consentVersion = "digital-v1-en";
const json = (body,status=200) => response(JSON.stringify(body),status,{"content-type":"application/json"});
function response(body,status=200,extra={}) {
  return new Response(body,{status,headers:{
    "cache-control":"no-store", "x-content-type-options":"nosniff", "referrer-policy":"no-referrer",
    "x-robots-tag":"noindex, nofollow","content-security-policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...extra
  }});
}
const hex = b => [...new Uint8Array(b)].map(n=>n.toString(16).padStart(2,"0")).join("");
const hash = async s => hex(await crypto.subtle.digest("SHA-256",enc.encode(s)));
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
function same(a,b) { if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;
  let v=0; for(let i=0;i<a.length;i++) v|=a.charCodeAt(i)^b.charCodeAt(i); return v===0; }
function ready(env) { return env.DIGITAL_TEST_ENABLED==="true" && /^https:\/\/[^/]+$/.test(env.DIGITAL_PREVIEW_ORIGIN||"")
  && env.DIGITAL_PREVIEW_PASSWORD?.length>=20 && /^(?:sk|rk)_test_/.test(env.DIGITAL_STRIPE_KEY||"")
  && env.DIGITAL_WEBHOOK_SECRET && env.DIGITAL_DB && env.DIGITAL_FILES; }
async function authenticated(req,env) {
  try {
    const header=req.headers.get("authorization")||"";
    if(!header.startsWith("Basic ")) return false;
    return same(await hash(atob(header.slice(6))),await hash("preview:"+env.DIGITAL_PREVIEW_PASSWORD));
  } catch {return false;}
}
const unauthorized = () => response("Private test preview",401,{"www-authenticate":'Basic realm="SweForms Digital preview"'});
async function stripe(env,path,opts={}) {
  const r=await fetch("https://api.stripe.com/v1/"+path,{...opts,headers:{
    authorization:"Bearer "+env.DIGITAL_STRIPE_KEY,"stripe-version":"2026-12-16.endive",...opts.headers}});
  if(!r.ok) throw new Error("Stripe request failed");
  const obj=await r.json(); if(obj.livemode!==false) throw new Error("Not a Stripe test object"); return obj;
}
async function body(req) {
  if(!(req.headers.get("content-type")||"").startsWith("application/json")) throw Error("Bad request");
  const raw=await req.text(); if(raw.length>4096) throw Error("Bad request"); return JSON.parse(raw);
}
async function catalogue(env) {
  const {results}=await env.DIGITAL_DB.prepare("SELECT id,title,summary,format,licence,compatibility,preview_note,currency,amount,release_date FROM digital_products WHERE status='active' AND release_date<=? ORDER BY release_date DESC,id ASC").bind(new Date().toISOString().slice(0,10)).all();
  return json({test:true,products:results});
}
async function checkout(req,env) {
  const input=await body(req);
  if(!/^[a-z0-9-]{1,64}$/.test(input.id||"") || input.consent!==true || input.consentVersion!==consentVersion) return json({error:"Review the delivery terms before continuing."},400);
  const p=await env.DIGITAL_DB.prepare("SELECT * FROM digital_products WHERE id=? AND status='active' AND release_date<=?").bind(input.id,new Date().toISOString().slice(0,10)).first();
  if(!p) return json({error:"Product unavailable."},404);
  if(!/^price_[A-Za-z0-9]+$/.test(p.stripe_price_id)||!p.file_key||!p.filename||!Number.isInteger(p.amount)||p.amount<1) return json({error:"Product not configured."},503);
  if(!await env.DIGITAL_FILES.head(p.file_key)) return json({error:"Download unavailable."},503);
  const price=await stripe(env,"prices/"+encodeURIComponent(p.stripe_price_id));
  if(!price.active||price.type!=="one_time"||price.currency!==p.currency||price.unit_amount!==p.amount) return json({error:"Price unavailable."},503);
  const id=crypto.randomUUID(), token=random(), now=Math.floor(Date.now()/1000);
  await env.DIGITAL_DB.prepare("INSERT INTO digital_orders(id,token_hash,product_id,stripe_price_id,currency,amount,file_key,filename,consent_version,consent_at,state,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?)")
   .bind(id,await hash(token),p.id,p.stripe_price_id,p.currency,p.amount,p.file_key,p.filename,consentVersion,now,now).run();
  const form=new URLSearchParams({
    mode:"payment","line_items[0][price]":p.stripe_price_id,"line_items[0][quantity]":"1",
    "metadata[digital_order_id]":id,"metadata[store]":"sweforms-digital-preview",
    "billing_address_collection":"required","adaptive_pricing[enabled]":"false",
    "integration_identifier":"sweforms-digital-"+Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>String.fromCharCode(97+n%26)).join(""),
    "payment_intent_data[metadata][digital_order_id]":id,"payment_intent_data[metadata][store]":"sweforms-digital-preview",
    "success_url":env.DIGITAL_PREVIEW_ORIGIN+"/digital/#order="+id+"&token="+token,
    "cancel_url":env.DIGITAL_PREVIEW_ORIGIN+"/digital/",
  });
  const session=await stripe(env,"checkout/sessions",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded","idempotency-key":id},body:form.toString()});
  if(!/^cs_test_[A-Za-z0-9]+$/.test(session.id||"")||!session.url||new URL(session.url).origin!=="https://checkout.stripe.com") throw Error("Bad session");
  await env.DIGITAL_DB.prepare("UPDATE digital_orders SET session_id=? WHERE id=? AND state='pending'").bind(session.id,id).run();
  return json({url:session.url,orderId:id,token});
}
async function verified(req,env) {
  const fields=(req.headers.get("stripe-signature")||"").split(",").map(x=>x.split("="));
  const ts=fields.find(([k])=>k==="t")?.[1], signatures=fields.filter(([k,v])=>k==="v1"&&/^[a-f0-9]{64}$/i.test(v)).map(([,v])=>v);
  if(!/^\d+$/.test(ts||"")||Math.abs(Date.now()/1000-Number(ts))>300||!signatures.length)return null;
  const raw=await req.text(); if(raw.length>1000000)return null;
  const key=await crypto.subtle.importKey("raw",enc.encode(env.DIGITAL_WEBHOOK_SECRET),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  for(const s of signatures) {
    const bytes=Uint8Array.from(s.match(/../g).map(h=>parseInt(h,16)));
    if(await crypto.subtle.verify("HMAC",key,bytes,enc.encode(ts+"."+raw))) {
      const evt=JSON.parse(raw); return evt.livemode===false?evt:null;
    }
  } return null;
}
async function webhook(req,env) {
  const event=await verified(req,env); if(!event)return json({error:"Invalid signature or mode"},400);
  const obj=event.data?.object;
  if(["charge.refunded","charge.dispute.created"].includes(event.type)) {
    const pi=obj?.payment_intent;
    if(/^pi_[A-Za-z0-9]+$/.test(pi||"")) {
      await env.DIGITAL_DB.prepare("UPDATE digital_orders SET state='revoked' WHERE payment_intent=? AND state='paid'").bind(pi).run();
      if(obj.metadata?.store==="sweforms-digital-preview"&&/^[a-f0-9-]{36}$/.test(obj.metadata.digital_order_id||"")) await env.DIGITAL_DB.prepare("UPDATE digital_orders SET state='revoked' WHERE id=? AND state='pending'").bind(obj.metadata.digital_order_id).run();
    }
    return json({received:true});
  }
  if(!["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed","checkout.session.expired"].includes(event.type))return json({received:true});
  if(obj?.metadata?.store!=="sweforms-digital-preview") return json({received:true});
  const id=obj.metadata.digital_order_id;
  if(!/^[a-f0-9-]{36}$/.test(id||""))return json({error:"Invalid order"},400);
  const order=await env.DIGITAL_DB.prepare("SELECT * FROM digital_orders WHERE id=?").bind(id).first();
  if(!order||obj.id!==order.session_id)return json({error:"Order not found"},409);
  if(event.type==="checkout.session.expired"||event.type==="checkout.session.async_payment_failed") {
    await env.DIGITAL_DB.prepare("UPDATE digital_orders SET state=? WHERE id=? AND state='pending'").bind(event.type.endsWith("expired")?"expired":"failed",id).run();
    return json({received:true});
  }
  const session=await stripe(env,"checkout/sessions/"+encodeURIComponent(order.session_id)+"?expand%5B%5D=line_items&expand%5B%5D=payment_intent.latest_charge");
  if(session.payment_status!=="paid")return json({received:true});
  const items=session.line_items?.data||[], pi=session.payment_intent;
  if(session.id!==order.session_id||session.mode!=="payment"||session.status!=="complete"||session.metadata?.digital_order_id!==id||
    session.metadata?.store!=="sweforms-digital-preview"||session.currency!==order.currency||session.amount_total!==order.amount||
    items.length!==1||session.line_items.has_more||items[0].quantity!==1||items[0].price?.id!==order.stripe_price_id||
    !pi||pi.livemode!==false||pi.status!=="succeeded"||pi.latest_charge?.refunded||pi.latest_charge?.amount_refunded>0||pi.latest_charge?.disputed) return json({error:"Payment mismatch"},409);
  // One conditional write: delivery is only granted by a verified paid webhook.
  await env.DIGITAL_DB.prepare("UPDATE digital_orders SET state='paid',paid_at=?,payment_intent=? WHERE id=? AND session_id=? AND state='pending'").bind(Math.floor(Date.now()/1000),pi.id,id,session.id).run();
  return json({received:true});
}
async function authorisedOrder(req,env) {
  const input=await body(req);
  if(!/^[a-f0-9-]{36}$/.test(input.orderId||"")||! /^[a-f0-9]{64}$/.test(input.token||""))return null;
  const order=await env.DIGITAL_DB.prepare("SELECT * FROM digital_orders WHERE id=?").bind(input.orderId).first();
  return order&&same(await hash(input.token),order.token_hash)?order:null;
}
async function fileDelivery(req,env) {
  const order=await authorisedOrder(req,env); if(!order)return json({error:"Order not found"},404);
  if(order.state!=="paid")return json({state:order.state,error:"Download is not available."},409);
  const obj=await env.DIGITAL_FILES.get(order.file_key); if(!obj)return json({error:"File temporarily unavailable"},503);
  const name=order.filename.replace(/[^A-Za-z0-9_.-]/g,"_");
  return response(obj.body,200,{"content-type":"application/octet-stream","content-disposition":'attachment; filename="'+name+'"',"content-length":String(obj.size)});
}
export default {async fetch(req,env) {
  try {
    const url=new URL(req.url);
    if(!ready(env)||url.origin!==env.DIGITAL_PREVIEW_ORIGIN)return json({error:"Private test environment not configured"},503);
    if(req.method==="POST"&&url.pathname==="/digital/webhook")return await webhook(req,env);
    if(!await authenticated(req,env))return unauthorized();
    if(req.method==="GET"&&["/digital","/digital/"].includes(url.pathname))return response(PAGE,200,{"content-type":"text/html; charset=utf-8"});
    if(req.method==="GET"&&url.pathname==="/digital/catalogue")return await catalogue(env);
    if(req.method==="POST"&&req.headers.get("origin")===env.DIGITAL_PREVIEW_ORIGIN) {
      if(url.pathname==="/digital/checkout")return await checkout(req,env);
      if(url.pathname==="/digital/order") {const order=await authorisedOrder(req,env);return order?json({state:order.state,filename:order.filename}):json({error:"Order not found"},404);}
      if(url.pathname==="/digital/download")return await fileDelivery(req,env);
    }
    return json({error:"Not found"},404);
  } catch {return json({error:"Temporarily unavailable"},503);}
}};
