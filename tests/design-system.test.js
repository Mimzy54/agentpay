'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','docs','index.html'),'utf8');
test('design tokens: navy scale, purple action, gold separate from amber warning',()=>{
 for(const t of ['--navy-950','--navy-900','--violet-deep','--gold:#d4af37','--gold-bright','--amber:#ffd97a','--sp-4','--radius-lg','--shadow-card','--font-sans']) assert.ok(html.includes(t),t);
 assert.match(html,/Gold: sparing premium highlight only/);
});
test('financial figures use tabular numbers',()=>{
 assert.ok((html.match(/font-variant-numeric:tabular-nums/g)||[]).length>=6);
});
test('navigation uses inline SVG icons, no unicode glyph icons',()=>{
 assert.ok((html.match(/<svg /g)||[]).length>=10);
 for(const g of ['▦','✦','⬡','⚖','☰']) assert.ok(!html.includes(g),g);
 for(const label of ['Dashboard','Assistant','Marketplace','Spending Rules','History']) assert.ok(html.includes(label),label);
});
test('inline styles moved into the design system',()=>{
 assert.ok((html.match(/style=/g)||[]).length<=1,'only the functional allowance-bar width may remain inline');
 for(const c of ['.mt-14','.between','.kv-wide','.pill-mini','.grid-wide']) assert.ok(html.includes(c),c);
});
test('reduced motion is respected',()=>{assert.match(html,/prefers-reduced-motion:reduce/);});
test('identity: flat surfaces, gold as jewellery, collapsible sidebar, mode words',()=>{
 assert.ok(!html.includes('gradient('),'no gradients anywhere in the identity');
 assert.match(html,/gold is jewellery, not paint/i);
 assert.match(html,/--surface-1:/); assert.match(html,/--interactive:/); assert.match(html,/--champagne:/);
 assert.match(html,/id="collapseBtn"[^>]*aria-expanded="true"/);
 assert.match(html,/body\.sidebar-collapsed aside\{width:82px/);
 assert.match(html,/agentpaySidebarCollapsed/);
 for(const c of ['.state-empty','.state-loading','.state-error','.state-success','.search-field','.wallet-card']) assert.ok(html.includes(c),c);
 assert.match(html,/#netPill\{display:inline-flex\}/,'testnet chip stays visible on mobile');
 assert.match(html,/LIVE MODE — check only in this build/,'live confirmation warns in words, not colour alone');
 assert.match(html,/\.modebar\.demo\{[^}]*border-left:5px solid var\(--amber-deep\)/);
 assert.match(html,/body\[data-mode="live"\] \.mode-name::before\{background:var\(--green\)\}/);
});
