'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assist, parseBudgetDetailed } = require('../backend/assistant');
const { mapLiveCatalogue } = require('../backend/live');
const PAYTO='GCBQHISUZCWMTBNI2YKP7HT6QFOP37DAKNGJJ5AZFTJLJT7AY55JRTTB';
const CONTRACT='CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';
const desc={hello:'x402 ping', 'dex-depth':'DEX depth','path-quote':'path quote','issuer-risk':'issuer risk','seller-quality':'seller quality'};
const catalogue=mapLiveCatalogue({network:'stellar:pubnet',payTo:PAYTO,asset:{symbol:'USDC',contract:CONTRACT,decimals:7},facilitator:'https://mainnet.rail402.dev',resources:Object.keys(desc).map(slug=>({resource:'https://stellar.agentic-swarm-marketplace.com/'+slug,method:'GET',description:desc[slug],accepts:[{scheme:'exact',network:'stellar:pubnet',asset:CONTRACT,amount:slug==='hello'?'10000':'50000',payTo:PAYTO}]}))},{ok:true,network:'stellar:pubnet',payTo:PAYTO,usdcAssetContract:CONTRACT});
const live=q=>assist({request:q,mode:'live',liveCatalogue:catalogue});
test('micro budgets parse and over-budget live service is not recommended',()=>{
 assert.equal(parseBudgetDetailed('budget $0.001'),0.001);
 const t=live('DEX depth budget $0.001'); assert.equal(t.parsed.budget,0.001); assert.equal(t.recommendation.recommended,null); assert.match(t.reply,/0\.001/);
});
test('each real service and natural synonyms recommend correctly',()=>{
 const cases=[['DEX depth budget $0.01','ASM DEX Depth'],['Show me market data','ASM DEX Depth'],['path quote budget $0.01','ASM Path Quote'],['How much will I receive if I convert XLM?','ASM Path Quote'],['issuer risk budget $0.01','ASM Issuer Risk'],['Is this token safe? budget $0.01','ASM Issuer Risk'],['seller quality budget $0.01','ASM Seller Quality'],['Can I trust this seller?','ASM Seller Quality'],['x402 ping budget $0.01','ASM x402 Ping']];
 for(const [q,name] of cases){const t=live(q);assert.equal(t.recommendation.recommended?.name,name,q);}
});
test('cheapest, compare all and ambiguous are useful, not generic no-match',()=>{
 const cheap=live('What is the cheapest live service?');assert.equal(cheap.status,'catalogue');assert.match(cheap.reply,/ASM x402 Ping at 0\.001/);assert.equal(cheap.recommendation.recommended.name,'ASM x402 Ping');
 const all=live('Compare all live services');assert.equal(all.status,'catalogue');assert.match(all.reply,/complete verified Live catalogue/i);assert.equal(all.recommendation.providers.length,5);
 const amb=live('Help me buy something useful');assert.equal(amb.status,'needs_clarification');assert.match(amb.reply,/Which job/);
});
test('direct price question and follow-ups keep live context',()=>{
 const price=live('How much does issuer risk cost?');assert.equal(price.recommendation.recommended.name,'ASM Issuer Risk');
 const first=live('DEX depth budget $0.01');const ctx={recommendation:first.recommendation,parsed:first.parsed};
 for(const [q,re] of [['Why did you choose that provider?',/ASM DEX Depth/],['What are alternatives?',/alternatives/i],['What is the risk?',/mainnet|disadvantages/i],['How much is it?',/0\.005 USDC/],['What next?',/Freighter|402/],['Compare it with seller quality',/ASM Seller Quality/]]){
  const t=assist({request:q,mode:'live',liveCatalogue:catalogue,context:ctx});assert.equal(t.status,'follow_up',q);assert.match(t.reply,re,q);
 }
});
test('live price score is ratio based, not zero for every 0.005 service',()=>{
 const t=live('DEX depth budget $0.01');assert.equal(t.recommendation.recommended.priceScore,45);assert.ok(t.recommendation.recommended.score>70);
});
