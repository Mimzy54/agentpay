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
