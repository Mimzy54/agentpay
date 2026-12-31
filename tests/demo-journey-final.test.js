const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','docs','index.html'),'utf8');
test('judge journey: ask, approve+receipt, blocked, history proof in order',()=>{
  const ids=['journeyStepAsk','journeyStepApprove','journeyStepBlocked','journeyStepProof'];
  const pos=ids.map(id=>html.indexOf('id="'+id+'"'));
  assert.ok(pos.every(x=>x>-1)); assert.deepEqual([...pos].sort((a,b)=>a-b),pos);
  assert.match(html,/Guided demo · under three minutes/);
  assert.match(html,/no wallet needed/);
  assert.match(html,/id="journeyApproveBtn">Review &amp; approve demo payment/);
  assert.match(html,/id="journeyReceiptBtn">Decision Receipt/);
  assert.match(html,/" of 4 done"/);
});
test('approve step uses real recommendation and ticks only on backend pass',()=>{
  assert.match(html,/\$\("journeyApproveBtn"\)\.addEventListener/);
  assert.match(html,/requestPayment\(rec\.provider/);
  assert.match(html,/if \(state\.mode === "demo"\) completeJourneyStep\("approve"/);
  assert.match(html,/Approved is not settled: no Stellar transaction was created/);
});
test('demo vs live and demo transaction clarity',()=>{
  assert.match(html,/Approving a demo payment creates <b>no Stellar transaction<\/b>/);
  assert.match(html,/Historical testnet proof in History is separate, earlier evidence/);
  assert.match(html,/LIVE MODE/);
  assert.ok(!html.includes('real transactions, no real money'));
});
test('receipt one tap from approval result modal',()=>{
  assert.match(html,/id="modalReceiptBtn" type="button">View Decision Receipt/);
  assert.match(html,/\$\("decisionReceipt"\)\.scrollIntoView/);
});
